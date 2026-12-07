import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const bookingStatus = {
  held: 'Awaiting provider',
  accepted: 'Provider accepted',
  agreed: 'Quote accepted',
  rejected: 'Provider declined',
  expired: 'Hold expired',
  cancelled: 'Cancelled',
} as const;
export type BookingState = keyof typeof bookingStatus;
export type QuoteDepositPolicy = { mode: 'none' } | { mode: 'fixed'; amountMinor: number } | { mode: 'percentage'; basisPoints: number };
export type BookingSummary = {
  id: string;
  customerId: string;
  providerId: string;
  revision: number;
  kind: 'gig' | 'rental';
  includesEquipment?: boolean;
  title: string;
  state: BookingState;
  startsAt: string;
  endsAt: string;
  holdExpiresAt: string;
  subtotalMinor: number | null;
  quantity: number;
  depositPolicy: QuoteDepositPolicy | null;
};
export type ProviderDecision = 'accepted' | 'rejected';
export type Journey = {
  agreed: boolean;
  advancePaid: boolean;
  cancelledAt: string | null;
  checkedInAt: string | null;
  reportedAt: string | null;
  verifiedAt: string | null;
  overtimePending: boolean;
};

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected booking response.');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

function quoteDepositPolicy(value: unknown): QuoteDepositPolicy | null {
  if (!value || typeof value !== 'object') return null;
  const policy = value as Record<string, unknown>;
  if (policy.currency !== 'LKR') return null;
  if (policy.mode === 'none') return { mode: 'none' };
  if (policy.mode === 'fixed' && typeof policy.amountMinor === 'number' &&
    Number.isInteger(policy.amountMinor) && policy.amountMinor > 0 && policy.amountMinor <= 100_000_000) {
    return { mode: 'fixed', amountMinor: policy.amountMinor };
  }
  if (policy.mode === 'percentage' && policy.basis === 'rental_subtotal' && typeof policy.basisPoints === 'number' &&
    Number.isInteger(policy.basisPoints) && policy.basisPoints > 0 && policy.basisPoints <= 10_000) {
    return { mode: 'percentage', basisPoints: policy.basisPoints };
  }
  return null;
}

function booking(value: unknown): BookingSummary {
  const row = apiObject(value);
  const snapshot = apiObject(row.snapshot);
  const amount = snapshot.subtotalMinor;
  const quantity = snapshot.quantity;
  if (!isId(row.id) || !isId(row.customerId) || !isId(row.providerId) ||
      typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 2_147_483_647 ||
      (row.targetKind !== 'gig' && row.targetKind !== 'rental') ||
      typeof row.state !== 'string' || !Object.prototype.hasOwnProperty.call(bookingStatus, row.state) ||
      !isDate(row.startsAt) || !isDate(row.endsAt) || !isDate(row.holdExpiresAt) ||
      typeof snapshot.title !== 'string' || !snapshot.title.trim() || snapshot.currency !== 'LKR' ||
      (amount !== null && (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0)) ||
      typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) throw invalid();
  return { id: row.id, customerId: row.customerId, providerId: row.providerId, revision: row.revision,
    kind: row.targetKind, title: snapshot.title,
    ...(row.targetKind === 'rental' && typeof snapshot.guestCount !== 'undefined'
      ? { includesEquipment: snapshot.guestCount === null } : {}),
    state: row.state as BookingState, startsAt: row.startsAt, endsAt: row.endsAt,
    holdExpiresAt: row.holdExpiresAt, subtotalMinor: amount, quantity, depositPolicy: quoteDepositPolicy(snapshot.depositPolicy) };
}

export function makeConnectedBookings(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  async function datedPage(path: 'me/bookings' | 'me/calendar', from: string, to: string, cursor: string | undefined, signal: AbortSignal) {
    const row = apiObject(await request(path, { query: { from, to, cursor }, signal }));
    if (!Array.isArray(row.items) || row.items.length > 30 ||
        (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === cursor))) throw invalid();
    const items = row.items.map(booking);
    if (items.some(item => Date.parse(item.startsAt) >= Date.parse(to) || Date.parse(item.endsAt) <= Date.parse(from)) ||
        new Set(items.map(item => item.id)).size !== items.length) throw invalid();
    return { items, nextCursor: row.nextCursor };
  }
  return {
    async detail(id: string, signal: AbortSignal): Promise<BookingSummary> {
      if (!isId(id)) throw invalid();
      const result = booking(await request('bookings/' + id, { signal }));
      if (result.id !== id) throw invalid();
      return result;
    },
    async page(status: BookingState | '', cursor: string | undefined, signal: AbortSignal) {
      const row = apiObject(await request('me/bookings', { query: { status: status || undefined, cursor }, signal }));
      if (!Array.isArray(row.items) || (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === cursor))) throw invalid();
      return { items: row.items.map(booking), nextCursor: row.nextCursor };
    },
    async calendarPage(providerId: string, from: string, to: string, cursor: string | undefined, signal: AbortSignal) {
      const page = await datedPage('me/calendar', from, to, cursor, signal);
      if (page.items.some(item => item.providerId !== providerId || (item.state !== 'agreed' && item.state !== 'accepted'))) throw invalid();
      return page;
    },
    async customerCalendarPage(accountId: string, from: string, to: string, cursor: string | undefined, signal: AbortSignal) {
      const page = await datedPage('me/bookings', from, to, cursor, signal);
      if (page.items.some(item => item.customerId !== accountId && item.providerId !== accountId)) throw invalid();
      return { ...page, items: page.items.filter(item => item.customerId === accountId) };
    },
    async decide(item: BookingSummary, providerId: string, decision: ProviderDecision, note: string, signal: AbortSignal) {
      const reason = note.trim();
      if (!isId(item.id) || !isId(providerId) || item.providerId !== providerId || item.state !== 'held' ||
        (decision !== 'accepted' && decision !== 'rejected') || reason.length > 500) throw invalid();
      const result = booking(await request('bookings/' + item.id + '/provider-decisions', {
        method: 'POST', body: { revision: item.revision, decision, reason }, signal,
      }));
      if (result.id !== item.id || result.providerId !== providerId || result.customerId !== item.customerId ||
        result.kind !== item.kind || result.revision <= item.revision || result.state !== decision) throw invalid();
      return result;
    },
    async journey(id: string, signal: AbortSignal): Promise<Journey> {
      const row = apiObject(await request('bookings/' + id + '/journey', { signal }));
      const checkIn = row.checkIn === null ? null : apiObject(row.checkIn).recordedAt;
      const report = row.completion === null ? null : apiObject(row.completion);
      const reportedAt = report === null ? null : report.reportedAt;
      const verifiedAt = report === null ? null : report.verifiedAt;
      if (row.bookingId !== id || typeof row.agreed !== 'boolean' || typeof row.advancePaid !== 'boolean' ||
          typeof row.overtimePending !== 'boolean' || (row.cancelledAt !== null && !isDate(row.cancelledAt)) ||
          (checkIn !== null && !isDate(checkIn)) || (reportedAt !== null && !isDate(reportedAt)) ||
          (verifiedAt !== null && !isDate(verifiedAt))) throw invalid();
      return { agreed: row.agreed, advancePaid: row.advancePaid, cancelledAt: row.cancelledAt,
        checkedInAt: checkIn, reportedAt, verifiedAt, overtimePending: row.overtimePending };
    },
  };
}
export const connectedBookings = configuredSessionApi ? makeConnectedBookings(configuredSessionApi.request) : null;
