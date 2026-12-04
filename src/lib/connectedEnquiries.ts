import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type Enquiry = {
  id: string;
  customerId: string;
  providerId: string;
  kind: 'gig' | 'rental';
  targetId: string;
  title: string;
  createdAt: string;
};
export type EnquiryMessage = { id: string; authorId: string; body: string; createdAt: string };

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isSequence = (value: unknown): value is string => typeof value === 'string' &&
  /^[1-9][0-9]{0,18}$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected enquiry response.');
const isBody = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;

function enquiry(value: unknown, memberId: string): Enquiry {
  const row = apiObject(value);
  if (!isId(row.id) || !isId(row.customerId) || !isId(row.providerId) || row.customerId === row.providerId ||
      (row.customerId !== memberId && row.providerId !== memberId) || !isId(row.targetId) ||
      (row.targetKind !== 'gig' && row.targetKind !== 'rental') || typeof row.title !== 'string' ||
      !row.title.trim() || !isDate(row.createdAt)) throw invalid();
  return { id: row.id, customerId: row.customerId, providerId: row.providerId, kind: row.targetKind,
    targetId: row.targetId, title: row.title, createdAt: row.createdAt };
}

function message(value: unknown, thread: Enquiry): EnquiryMessage {
  const row = apiObject(value);
  if (!isSequence(row.id) || (row.authorId !== thread.customerId && row.authorId !== thread.providerId) ||
      !isBody(row.body) || !isDate(row.createdAt)) throw invalid();
  return { id: row.id, authorId: row.authorId, body: row.body, createdAt: row.createdAt };
}

function checkedPage<T extends { id: string }>(items: T[], nextCursor: unknown, cursor: string | undefined, check: (value: unknown) => value is string) {
  if (items.length > 30 || new Set(items.map(row => row.id)).size !== items.length ||
      (nextCursor !== null && (!check(nextCursor) || nextCursor === cursor || nextCursor !== items.at(-1)?.id))) throw invalid();
  return { items, nextCursor };
}

export function makeConnectedEnquiries(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(memberId: string, cursor: string | undefined, signal: AbortSignal) {
      if (!isId(memberId) || (cursor !== undefined && !isId(cursor))) throw invalid();
      const row = apiObject(await request('me/conversations', { query: { cursor }, signal }));
      if (!Array.isArray(row.items)) throw invalid();
      return checkedPage(row.items.map(value => enquiry(value, memberId)), row.nextCursor, cursor, isId);
    },
    async history(thread: Enquiry, cursor: string | undefined, signal: AbortSignal) {
      if (!isId(thread.id) || (cursor !== undefined && !isSequence(cursor))) throw invalid();
      const row = apiObject(await request('inquiries/' + thread.id + '/messages', { query: { cursor }, signal }));
      if (!Array.isArray(row.items)) throw invalid();
      const page = checkedPage(row.items.map(value => message(value, thread)), row.nextCursor, cursor, isSequence);
      if (page.items.some((item, index) => {
        const previous = page.items[index - 1]?.id ?? cursor;
        return previous !== undefined && BigInt(item.id) >= BigInt(previous);
      })) throw invalid();
      return page;
    },
    async open(target: { kind: Enquiry['kind']; targetId: string }, memberId: string, requestKey: string, text: string, signal: AbortSignal) {
      const body = text.trim();
      if (!isId(target.targetId) || !isId(memberId) || !isId(requestKey) || !isBody(body)) throw invalid();
      const value = apiObject(await request('inquiries', { method: 'POST',
        body: { targetKind: target.kind, targetId: target.targetId, requestKey, message: body }, signal }));
      const thread = enquiry(value, memberId);
      const first = message(value.firstMessage, thread);
      if (thread.targetId !== target.targetId || thread.kind !== target.kind || thread.customerId !== memberId ||
          first.body !== body || first.authorId !== memberId) throw invalid();
      return thread;
    },
    async reply(thread: Enquiry, memberId: string, requestKey: string, text: string, signal: AbortSignal) {
      const body = text.trim();
      if (!isId(thread.id) || !isId(requestKey) || !isBody(body) ||
          (memberId !== thread.customerId && memberId !== thread.providerId)) throw invalid();
      const result = message(await request('inquiries/' + thread.id + '/messages', {
        method: 'POST', body: { requestKey, message: body }, signal,
      }), thread);
      if (result.authorId !== memberId || result.body !== body) throw invalid();
      return result;
    },
  };
}

export const connectedEnquiries = configuredSessionApi ? makeConnectedEnquiries(configuredSessionApi.request) : null;
