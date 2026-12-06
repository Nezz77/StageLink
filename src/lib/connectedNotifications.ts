import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

const kinds = {
  booking_request: 'New booking request',
  provider_decision: 'Booking request updated',
  quotation: 'Quotation updated',
  agreement: 'Booking agreement confirmed',
  payment: 'Payment updated',
  completion: 'Booking completion updated',
  arbitration: 'Dispute decision updated',
  support: 'Support case updated',
} as const;

export type NotificationItem = {
  id: string; kind: string; sourceId: string; createdAt: string; readAt: string | null;
};
export type NotificationPage = { items: NotificationItem[]; unread: number; nextCursor: string | null };
export type NotificationDestination = { area: 'booking' | 'conversation' | 'support'; id: string };

const knownKind = (kind: string): kind is keyof typeof kinds => Object.prototype.hasOwnProperty.call(kinds, kind);
export const notificationTitle = (item: NotificationItem) => knownKind(item.kind) ? kinds[item.kind] : 'StageLink update';
export function notificationDestination(item: NotificationItem): NotificationDestination | null {
  if (!knownKind(item.kind)) return null;
  return { area: item.kind === 'support' ? 'support' : item.kind === 'quotation' ? 'conversation' : 'booking', id: item.sourceId };
}

const sequence = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) &&
  BigInt(value) <= BigInt('9223372036854775807');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const timestamp = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected notification response.');
const older = (candidate: string, previous: string) => BigInt(candidate) < BigInt(previous);

function notification(value: unknown): NotificationItem {
  const row = apiObject(value);
  if (!sequence(row.id) || typeof row.kind !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(row.kind) ||
      typeof row.sourceId !== 'string' || !uuid.test(row.sourceId) || !timestamp(row.createdAt) ||
      (row.readAt !== null && !timestamp(row.readAt))) throw invalid();
  return { id: row.id, kind: row.kind, sourceId: row.sourceId, createdAt: row.createdAt, readAt: row.readAt };
}

export function makeConnectedNotifications(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async page(onlyUnread: boolean, before: string | undefined, signal: AbortSignal): Promise<NotificationPage> {
      if (before !== undefined && !sequence(before)) throw invalid();
      const row = apiObject(await request('me/notifications', { query: { filter: onlyUnread ? 'unread' : 'all', before }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || !count(row.unread)) throw invalid();
      const items = row.items.map(notification);
      if (items.some((item, index) => {
        const previous = index ? items[index - 1].id : before;
        return (previous !== undefined && !older(item.id, previous)) || (onlyUnread && item.readAt !== null);
      }) || items.filter(item => item.readAt === null).length > row.unread ||
        (row.nextCursor !== null && (items.length !== 30 || row.nextCursor !== items[items.length - 1].id))) throw invalid();
      return { items, unread: row.unread, nextCursor: row.nextCursor as string | null };
    },
    async markRead(item: NotificationItem, signal: AbortSignal) {
      if (!sequence(item.id)) throw invalid();
      const saved = notification(await request('me/notifications/' + item.id + '/read', { method: 'PUT', body: {}, signal }));
      if (saved.id !== item.id || saved.sourceId !== item.sourceId || saved.kind !== item.kind || saved.readAt === null) throw invalid();
      return saved;
    },
    async markThrough(throughId: string, signal: AbortSignal) {
      if (!sequence(throughId)) throw invalid();
      const row = apiObject(await request('me/notifications/read', { method: 'PUT', body: { throughId }, signal }));
      if (!count(row.marked) || !count(row.unread)) throw invalid();
      return { marked: row.marked, unread: row.unread };
    },
  };
}

export const connectedNotifications = configuredSessionApi ? makeConnectedNotifications(configuredSessionApi.request) : null;
