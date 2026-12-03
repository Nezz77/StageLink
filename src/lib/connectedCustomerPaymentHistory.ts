import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { parseBookingPayment, type BookingPayment } from './connectedBookingPayments.ts';

export type CustomerPaymentHistory = {
  bookingId: string; title: string | null; startsAt: string; completionReportedAt: string | null;
  documentCount: number; orders: Omit<BookingPayment, 'options'>[];
};
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected payment history.');
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

function record(value: unknown): CustomerPaymentHistory {
  const row = apiObject(value);
  if (!isId(row.bookingId) || (row.title !== null && (typeof row.title !== 'string' || !row.title.trim() || row.title.length > 120)) ||
      !stamp(row.startsAt) || (row.completionReportedAt !== null && !stamp(row.completionReportedAt)) ||
      typeof row.documentCount !== 'number' || !Number.isSafeInteger(row.documentCount) || row.documentCount < 0 ||
      !Array.isArray(row.orders) || row.orders.length > 3 || (!row.orders.length && row.documentCount === 0)) throw invalid();
  const bookingId = row.bookingId;
  const orders = row.orders.map(item => parseBookingPayment(item, bookingId));
  if (new Set(orders.map(item => item.purpose)).size !== orders.length || new Set(orders.map(item => item.id)).size !== orders.length) throw invalid();
  return { bookingId, title: row.title, startsAt: row.startsAt, completionReportedAt: row.completionReportedAt, documentCount: row.documentCount, orders };
}

export function makeCustomerPaymentHistory(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return async (cursor: string | undefined, signal: AbortSignal) => {
    if (cursor !== undefined && !isId(cursor)) throw invalid();
    const row = apiObject(await request('me/payment-history', { query: { cursor }, signal }));
    if (!Array.isArray(row.items) || row.items.length > 20 ||
        (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === cursor))) throw invalid();
    const items = row.items.map(record);
    if (new Set(items.map(item => item.bookingId)).size !== items.length ||
        items.some(item => item.bookingId === cursor) ||
        (row.nextCursor !== null && row.nextCursor !== items[items.length - 1]?.bookingId)) throw invalid();
    return { items, nextCursor: row.nextCursor };
  };
}

export const customerPaymentHistory = configuredSessionApi ? makeCustomerPaymentHistory(configuredSessionApi.request) : null;
