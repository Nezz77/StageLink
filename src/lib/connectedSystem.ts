import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, configuredApiOrigin, createApiTransport, type ApiRequest } from './apiTransport.ts';

export type MaintenanceStatus = { maintenance: boolean; message: string | null; revision: number };
export type Announcement = { id: string; title: string; body: string; startsAt: string; endsAt: string | null };
export type AdminAnnouncement = Announcement & { publishedAt: string | null };
export const auditLabels = {
  maintenance: 'Maintenance updated',
  announcement_publish: 'Announcement published',
  announcement_unpublish: 'Announcement withdrawn',
  announcement_cache_invalidate: 'Announcement cache refreshed',
  sessions_revoke: 'Sessions revoked',
} as const;
export type AuditEntry = {
  id: string; actorId: string; targetId: string | null; action: keyof typeof auditLabels; reason: string; createdAt: string;
};
export type SystemAction =
  | { kind: 'maintenance'; revision: number; enabled: boolean; message: string }
  | { kind: 'publish'; announcement: Announcement }
  | { kind: 'unpublish'; id: string }
  | { kind: 'cache' }
  | { kind: 'sessions'; userId: string; sessionId?: string };

type Request = (path: string, options?: ApiRequest) => Promise<unknown>;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected system information.');
const time = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const text = (value: unknown, max: number): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= max;
const sequence = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value);
export const systemId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
export const colomboDateTime = (value: string) => {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return null;
  const converted = new Date(value + ':00+05:30');
  return Number.isFinite(converted.valueOf()) ? converted.toISOString() : null;
};

function status(value: unknown): MaintenanceStatus {
  const { maintenance, message, revision } = apiObject(value);
  if (typeof maintenance !== 'boolean' || (message !== null && (!maintenance || !text(message, 500))) ||
      typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1 || revision > 2_147_483_647) throw invalid();
  return { maintenance, message, revision };
}

function notice(value: unknown): Announcement {
  const { id, title, body, startsAt, endsAt } = apiObject(value);
  if (!systemId(id) || !text(title, 120) || !text(body, 1000) || !time(startsAt) ||
      (endsAt !== null && (!time(endsAt) || Date.parse(endsAt) <= Date.parse(startsAt)))) throw invalid();
  return { id, title, body, startsAt, endsAt };
}

function page<T>(value: unknown, parse: (item: unknown) => T, cursorValid: (cursor: unknown) => cursor is string) {
  const { items, nextCursor } = apiObject(value);
  if (!Array.isArray(items) || items.length > 30 || (nextCursor !== null && !cursorValid(nextCursor))) throw invalid();
  return { items: items.map(parse), nextCursor };
}

export function makePublicSystem(request: Request) {
  return {
    async status(signal: AbortSignal) {
      return status(await request('system/public-status', { signal }));
    },
    async announcements(signal: AbortSignal) {
      const { items } = apiObject(await request('public/announcements', { signal }));
      if (!Array.isArray(items) || items.length > 5) throw invalid();
      return items.map(notice);
    },
    async readiness(signal: AbortSignal) {
      const { status, dependencies, schemaVersion } = apiObject(await request('health/ready', { signal }));
      const { postgres, redis } = apiObject(dependencies);
      if (status !== 'ready' || postgres !== 'up' || redis !== 'up' || !text(schemaVersion, 180)) throw invalid();
      return { schemaVersion };
    },
  };
}

export function makeSystemControls(request: Request) {
  return {
    async announcements(after: string | undefined, signal: AbortSignal) {
      return page(await request('admin/announcements', { query: { after }, signal }), (value): AdminAnnouncement => {
        const { publishedAt } = apiObject(value);
        if (publishedAt !== null && !time(publishedAt)) throw invalid();
        return { ...notice(value), publishedAt };
      }, systemId);
    },
    async audit(before: string | undefined, signal: AbortSignal) {
      return page(await request('admin/audit', { query: { before }, signal }), (value): AuditEntry => {
        const { id, actorId, targetId, action, reason, createdAt } = apiObject(value);
        if (!sequence(id) || !systemId(actorId) || (targetId !== null && !systemId(targetId)) ||
            typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(auditLabels, action) ||
            !text(reason, 500) || !time(createdAt)) throw invalid();
        return { id, actorId, targetId, action: action as keyof typeof auditLabels, reason, createdAt };
      }, sequence);
    },
    async run(action: SystemAction, reason: string, signal: AbortSignal) {
      if (reason.trim().length < 10 || reason.trim().length > 500) throw Error('Enter a reason of 10 to 500 characters.');
      const put = (path: string, body: object) => request('admin/' + path, { method: 'PUT', body: { ...body, reason }, signal });
      const post = (path: string, body: object) => request('admin/' + path, { method: 'POST', body: { ...body, reason }, signal });
      if (action.kind === 'maintenance') {
        const { revision, enabled, message } = action;
        const saved = status(await put('system/maintenance', { revision, enabled, ...(enabled && message ? { message } : {}) }));
        if (saved.maintenance !== enabled || saved.message !== (enabled ? message || null : null) || saved.revision < revision) throw invalid();
        return enabled ? 'Read-only maintenance enabled.' : 'Read-only maintenance ended.';
      }
      if (action.kind === 'cache') {
        const { scope, version } = apiObject(await post('cache/invalidate', { scope: 'public_announcements' }));
        if (scope !== 'public_announcements' || !sequence(version)) throw invalid();
        return 'Public announcement cache refreshed.';
      }
      if (action.kind === 'sessions') {
        const { userId, revoked } = apiObject(await post('sessions/revoke', { userId: action.userId, sessionId: action.sessionId }));
        if (userId !== action.userId || typeof revoked !== 'number' || !Number.isSafeInteger(revoked) || revoked < 0) throw invalid();
        return revoked + (revoked === 1 ? ' session revoked.' : ' sessions revoked.');
      }
      const publish = action.kind === 'publish';
      const expectedId = publish ? action.announcement.id : action.id;
      const { id, published } = apiObject(await put('announcements', publish
        ? { action: 'publish', ...action.announcement } : { action: 'unpublish', id: expectedId }));
      if (id !== expectedId || published !== publish) throw invalid();
      return publish ? 'Announcement published to its schedule.' : 'Announcement withdrawn.';
    },
  };
}

export const publicSystem = configuredApiOrigin ? makePublicSystem(createApiTransport(configuredApiOrigin).request) : null;
export const connectedSystem = configuredSessionApi ? makeSystemControls(configuredSessionApi.request) : null;
