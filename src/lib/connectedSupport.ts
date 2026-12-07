import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type SupportStatus = 'open' | 'resolved';
export type SupportCase = {
  id: string; subject: string; body: string; bookingId: string | null; status: SupportStatus;
  revision: number; createdAt: string; assetIds: string[]; staff?: { ownerId: string; assigneeId: string | null };
};
export type SupportEntry = {
  id: string; staff: boolean; body: string; createdAt: string; kind: 'reply' | 'note' | 'status' | 'assignment';
};
export type CaseInput = { subject: string; body: string; bookingId?: string; assetIds: string[] };
type StaffChange = { status: SupportStatus } | { assigneeId: string | null };
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const sequence = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) &&
  BigInt(value) <= 9_223_372_036_854_775_807n;
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const status = (value: unknown): value is SupportStatus => value === 'open' || value === 'resolved';
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;
const attachments = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 5 &&
  value.every(id) && new Set(value.map(entry => entry.toLowerCase())).size === value.length;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected support response.');

function supportCase(value: unknown, staff: boolean): SupportCase {
  const row = apiObject(value);
  if (!id(row.id) || !text(row.subject, 3, 140) || !text(row.body, 20, 2000) ||
      (row.bookingId !== null && !id(row.bookingId)) || !status(row.status) || !date(row.createdAt) ||
      typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 2_147_483_647 ||
      !attachments(row.assetIds)) throw invalid();
  const item: SupportCase = { id: row.id, subject: row.subject, body: row.body, bookingId: row.bookingId, status: row.status,
    revision: row.revision, createdAt: row.createdAt, assetIds: row.assetIds };
  if (staff) {
    if (!id(row.ownerId) || (row.assigneeId !== null && !id(row.assigneeId))) throw invalid();
    item.staff = { ownerId: row.ownerId, assigneeId: row.assigneeId };
  }
  return item;
}

function entry(value: unknown, staff: boolean): SupportEntry {
  const row = apiObject(value);
  const kind = staff ? row.kind : 'reply';
  if (!sequence(row.id) || typeof row.staff !== 'boolean' || !text(row.body, 1, 2000) || !date(row.createdAt) ||
      (kind !== 'reply' && kind !== 'note' && kind !== 'status' && kind !== 'assignment') ||
      (kind !== 'reply' && !row.staff) ||
      (!staff && row.kind !== undefined && row.kind !== 'reply')) throw invalid();
  return { id: row.id, staff: row.staff, body: row.body, createdAt: row.createdAt, kind };
}

function page<T extends { id: string }>(value: unknown, convert: (item: unknown) => T, cursor: string | undefined) {
  const row = apiObject(value);
  if (!Array.isArray(row.items) || row.items.length > 30) throw invalid();
  const items = row.items.map(convert);
  if (new Set(items.map(item => item.id)).size !== items.length ||
      (row.nextCursor !== null && (typeof row.nextCursor !== 'string' || row.nextCursor === cursor || row.nextCursor !== items.at(-1)?.id))) throw invalid();
  return { items, nextCursor: row.nextCursor };
}

export function makeConnectedSupport(request: Request) {
  return {
    async list(staff: boolean, filter: SupportStatus | '', cursor: string | undefined, signal: AbortSignal) {
      if ((cursor !== undefined && !id(cursor)) || (filter !== '' && (!staff || !status(filter)))) throw invalid();
      const result = page(await request(staff ? 'admin/cases' : 'me/cases', { query: { cursor, status: filter || undefined }, signal }),
        value => supportCase(value, staff), cursor);
      if (filter && result.items.some(item => item.status !== filter)) throw invalid();
      return result;
    },
    async detail(caseId: string, signal: AbortSignal, staff = false) {
      if (!id(caseId)) throw invalid();
      const result = supportCase(await request((staff ? 'admin/cases/' : 'cases/') + caseId, { signal }), staff);
      if (result.id !== caseId) throw invalid();
      return result;
    },
    async create(input: CaseInput, requestKey: string, signal: AbortSignal) {
      const { bookingId, assetIds } = input;
      const subject = input.subject.trim(), body = input.body.trim();
      if (!id(requestKey) || !text(subject, 3, 140) || !text(body, 20, 2000) || (bookingId !== undefined && !id(bookingId)) ||
          !attachments(assetIds)) throw invalid();
      const result = supportCase(await request('cases', { method: 'POST', body: { subject, body, bookingId, assetIds, requestKey }, signal }), false);
      if (result.subject !== subject || result.body !== body || result.bookingId !== (bookingId ?? null) ||
          result.assetIds.join() !== assetIds.join()) throw invalid();
      return result;
    },
    async history(caseId: string, staff: boolean, before: string | undefined, signal: AbortSignal) {
      if (!id(caseId) || (before !== undefined && !sequence(before))) throw invalid();
      return page(await request((staff ? 'admin/cases/' : 'cases/') + caseId + (staff ? '/entries' : '/replies'), { query: { before }, signal }),
        value => entry(value, staff), before);
    },
    async send(caseId: string, staff: boolean, kind: 'reply' | 'note', requestKey: string, value: string, signal: AbortSignal) {
      const body = value.trim();
      if (!id(caseId) || !id(requestKey) || !text(body, 1, 2000) || (kind === 'note' && !staff)) throw invalid();
      const result = entry(await request((staff ? 'admin/cases/' : 'cases/') + caseId + (kind === 'reply' ? '/replies' : '/notes'),
        { method: 'POST', body: { requestKey, body }, signal }), staff);
      if (result.kind !== kind || result.staff !== staff || result.body !== body) throw invalid();
      return result;
    },
    async change(item: SupportCase, change: StaffChange, value: string, signal: AbortSignal) {
      const reason = value.trim();
      if (!item.staff || !id(item.id) || item.revision >= 2_147_483_647 || !text(reason, 10, 2000)) throw invalid();
      const path = 'status' in change ? 'status' : 'assignment';
      const result = supportCase(await request('admin/cases/' + item.id + '/' + path, {
        method: 'POST', body: { ...change, expectedRevision: item.revision, reason }, signal,
      }), true);
      if (result.id !== item.id || result.revision < item.revision || result.staff?.ownerId !== item.staff.ownerId ||
          ('status' in change ? result.status !== change.status : result.staff?.assigneeId !== change.assigneeId)) throw invalid();
      return result;
    },
  };
}

export const connectedSupport = configuredSessionApi ? makeConnectedSupport(configuredSessionApi.request) : null;
