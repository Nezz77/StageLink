import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import type { BookingSummary, QuoteDepositPolicy } from './connectedBookings.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxSequence = '9223372036854775807';
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected conversation information.');
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const int = (value: unknown, max: number, min = 1): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const revision = (value: unknown): value is number => int(value, 2_147_483_647);
const sequence = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value) && (value.length < 19 || value <= maxSequence);
const participant = (booking: BookingSummary, id: unknown): id is string => isId(id) && (id === booking.customerId || id === booking.providerId);

export type QuoteLine = { description: string; quantity: number; unitPriceMinor: number };
type QuoteStatus = 'pending' | 'superseded' | 'accepted' | 'declined' | 'expired' | 'cancelled';
export type Quote = {
  id: string; version: number; authorId: string; totalMinor: number; terms: string; lines: QuoteLine[];
  createdAt: string; status: QuoteStatus;
};
export type ChatMessage = {
  id: string; authorId: string; body: string; createdAt: string;
  attachments: { id: string; filename: string; mime: string; bytes: number }[];
};

export function quoteAmounts(totalMinor: number, policy: QuoteDepositPolicy | null) {
  const deposit = policy?.mode === 'fixed' ? policy.amountMinor
    : policy?.mode === 'percentage' ? Math.floor((totalMinor * policy.basisPoints + 5000) / 10000)
      : policy?.mode === 'none' ? 0 : null;
  return { advance: Math.ceil(totalMinor / 2), deposit };
}

export function parseQuotePrice(value: string) {
  const match = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const amount = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return amount <= 100_000_000 ? amount : null;
}

function line(value: unknown): QuoteLine {
  const row = apiObject(value);
  if (typeof row.description !== 'string' || !row.description.trim() || row.description.length > 160 ||
    !int(row.quantity, 100_000) || !int(row.unitPriceMinor, 100_000_000, 0)) throw invalid();
  return { description: row.description, quantity: row.quantity, unitPriceMinor: row.unitPriceMinor };
}

function quotation(value: unknown, booking: BookingSummary): Quote {
  const row = apiObject(value);
  if (!isId(row.id) || row.bookingId !== booking.id || !participant(booking, row.authorId) || !revision(row.version) ||
    !revision(row.totalMinor) || row.currency !== 'LKR' || !isDate(row.createdAt) ||
    typeof row.terms !== 'string' || !row.terms.trim() || row.terms.length > 4000 ||
    !Array.isArray(row.lines) || row.lines.length < 1 || row.lines.length > 30 ||
    (row.status !== 'pending' && row.status !== 'superseded' && row.status !== 'accepted' && row.status !== 'declined' &&
      row.status !== 'expired' && row.status !== 'cancelled')) throw invalid();
  const lines = row.lines.map(line);
  if (lines.reduce((sum, item) => sum + item.quantity * item.unitPriceMinor, 0) !== row.totalMinor) throw invalid();
  return { id: row.id, version: row.version, authorId: row.authorId, totalMinor: row.totalMinor, terms: row.terms, lines,
    createdAt: row.createdAt, status: row.status };
}

function message(value: unknown, booking: BookingSummary): ChatMessage {
  const row = apiObject(value);
  if (!sequence(row.id) || !participant(booking, row.authorId) || typeof row.body !== 'string' || row.body.length > 4000 ||
    !isDate(row.createdAt) || !Array.isArray(row.attachments) || row.attachments.length > 4 ||
    (!row.body.trim() && row.attachments.length === 0)) throw invalid();
  const attachments = row.attachments.map(input => {
    const file = apiObject(input);
    if (!isId(file.id) || typeof file.filename !== 'string' || !file.filename || file.filename.length > 255 ||
      typeof file.mime !== 'string' || !/^image\/(jpeg|png|webp|gif)$/.test(file.mime) || !int(file.bytes, 20 * 1024 * 1024))
      throw invalid();
    return { id: file.id, filename: file.filename, mime: file.mime, bytes: file.bytes };
  });
  return { id: row.id, authorId: row.authorId, body: row.body, createdAt: row.createdAt, attachments };
}

export function makeBookingConversation(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  function quotePath(booking: BookingSummary) {
    if (!isId(booking.id)) throw invalid();
    return 'bookings/' + booking.id + '/quotations';
  }

  function chatPath(booking: BookingSummary) {
    if (!isId(booking.id)) throw invalid();
    return 'conversations/' + booking.id;
  }

  return {
    async quotes(booking: BookingSummary, beforeVersion: number | undefined, signal: AbortSignal) {
      if (beforeVersion !== undefined && !revision(beforeVersion)) throw invalid();
      const row = apiObject(await request(quotePath(booking), { query: { beforeVersion }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || !revision(row.bookingRevision) ||
        (row.nextVersion !== null && (!revision(row.nextVersion) || beforeVersion === row.nextVersion))) throw invalid();
      const items = row.items.map(value => quotation(value, booking));
      if (new Set(items.map(item => item.version)).size !== items.length ||
        (row.nextVersion !== null && row.nextVersion !== items.at(-1)?.version)) throw invalid();
      return { items, bookingRevision: row.bookingRevision, nextVersion: row.nextVersion };
    },
    async offer(booking: BookingSummary, actorId: string, expectedRevision: number, lines: QuoteLine[], terms: string, signal: AbortSignal) {
      if (!participant(booking, actorId) || !revision(expectedRevision) || !terms.trim() || terms.length > 4000 ||
        lines.length < 1 || lines.length > 30) throw invalid();
      const result = apiObject(await request(quotePath(booking), { method: 'POST', body: {
        revision: expectedRevision, lines: lines.map(line), terms,
      }, signal }));
      const item = quotation(result.quotation, booking);
      if (item.authorId !== actorId || item.status !== 'pending' || !revision(result.bookingRevision) || result.bookingRevision <= expectedRevision)
        throw invalid();
      return { item, bookingRevision: result.bookingRevision };
    },
    async decide(booking: BookingSummary, quote: Quote, actorId: string, expectedRevision: number, decision: 'accepted' | 'declined', signal: AbortSignal) {
      if (!isId(quote.id) || !participant(booking, actorId) || quote.authorId === actorId || quote.status !== 'pending' ||
        !revision(expectedRevision) || (decision !== 'accepted' && decision !== 'declined')) throw invalid();
      const result = apiObject(await request('quotations/' + quote.id + '/decisions', { method: 'POST', body: {
        revision: expectedRevision, decision,
      }, signal }));
      const item = quotation(result.quotation, booking);
      if (item.id !== quote.id || item.status !== decision || !revision(result.bookingRevision) || result.bookingRevision <= expectedRevision)
        throw invalid();
      if (decision === 'accepted') {
        const agreement = apiObject(result.agreement);
        if (!isId(agreement.id) || agreement.bookingId !== booking.id || agreement.quotationId !== quote.id) throw invalid();
      } else if (result.agreement !== null) throw invalid();
      return { item, bookingRevision: result.bookingRevision };
    },
    async messages(booking: BookingSummary, before: string | undefined, signal: AbortSignal) {
      if (before !== undefined && !sequence(before)) throw invalid();
      const row = apiObject(await request(chatPath(booking) + '/messages', { query: { before }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 40 ||
        (row.nextCursor !== null && (!sequence(row.nextCursor) || row.nextCursor === before))) throw invalid();
      const items = row.items.map(value => message(value, booking));
      if (new Set(items.map(item => item.id)).size !== items.length ||
        (row.nextCursor !== null && row.nextCursor !== items.at(-1)?.id)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async send(booking: BookingSummary, actorId: string, requestKey: string, rawBody: string, signal: AbortSignal) {
      const body = rawBody.trim();
      if (!participant(booking, actorId) || !isId(requestKey) || !body || body.length > 4000) throw invalid();
      const result = message(await request(chatPath(booking) + '/messages', { method: 'POST', body: { body, requestKey }, signal }), booking);
      if (result.authorId !== actorId || result.body !== body) throw invalid();
      return result;
    },
  };
}
export const connectedBookingConversation = configuredSessionApi ? makeBookingConversation(configuredSessionApi.request) : null;
