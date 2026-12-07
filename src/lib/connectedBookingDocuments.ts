import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type ConnectedDocument = {
  id: string;
  number: string;
  title: 'Booking invoice' | 'Payment receipt' | 'Refund receipt';
  status: 'pending' | 'ready' | 'failed';
  issuedAt: string;
  amountMinor: number;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected document information.');

function documentRow(value: unknown, bookingId: string): ConnectedDocument {
  const row = apiObject(value);
  const snapshot = apiObject(row.snapshot);
  if (typeof row.id !== 'string' || !uuid.test(row.id) || row.bookingId !== bookingId || row.currency !== 'LKR' ||
    row.environment !== 'sandbox' || (row.status !== 'pending' && row.status !== 'ready' && row.status !== 'failed') ||
    typeof snapshot.issuedAt !== 'string' || !Number.isFinite(Date.parse(snapshot.issuedAt))) throw invalid();
  const isInvoice = snapshot.kind === 'invoice' && snapshot.version === 1;
  const isReceipt = snapshot.kind === 'receipt' && (snapshot.version === 1 || snapshot.version === 2);
  if (!isInvoice && !isReceipt) throw invalid();
  const number = (isInvoice ? 'INV-' : 'RCT-') + row.id.toUpperCase();
  const amountMinor = isInvoice ? snapshot.totalMinor : snapshot.amountMinor;
  if (row.number !== number || typeof amountMinor !== 'number' || !Number.isSafeInteger(amountMinor) ||
    amountMinor < 0 || amountMinor > 2_147_483_647) throw invalid();
  return {
    id: row.id, number, status: row.status, amountMinor, issuedAt: snapshot.issuedAt,
    title: isInvoice ? 'Booking invoice' : snapshot.version === 2 ? 'Refund receipt' : 'Payment receipt',
  };
}

export function makeBookingDocuments(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(bookingId: string, cursor: string | undefined, signal: AbortSignal) {
      if (!uuid.test(bookingId) || (cursor !== undefined && !uuid.test(cursor))) throw invalid();
      const row = apiObject(await request('bookings/' + bookingId + '/documents', { query: { cursor }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 ||
        !(row.nextCursor === null || typeof row.nextCursor === 'string' && uuid.test(row.nextCursor) && row.nextCursor !== cursor)) throw invalid();
      const items = row.items.map(item => documentRow(item, bookingId));
      if (new Set(items.map(item => item.id)).size !== items.length ||
        (row.nextCursor !== null && items.at(-1)?.id !== row.nextCursor)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async retry(bookingId: string, id: string, signal: AbortSignal) {
      if (!uuid.test(bookingId) || !uuid.test(id)) throw invalid();
      const result = documentRow(await request('documents/' + id + '/render-retry', { method: 'POST', body: {}, signal }), bookingId);
      if (result.id !== id) throw invalid();
      return result;
    },
    async pdf(id: string, signal: AbortSignal) {
      if (!uuid.test(id)) throw invalid();
      const result = await request('documents/' + id + '/download', { accept: 'pdf', signal });
      if (!(result instanceof Blob) || result.type !== 'application/pdf' || result.size < 8) throw invalid();
      return result;
    },
  };
}
export const connectedDocuments = configuredSessionApi ? makeBookingDocuments(configuredSessionApi.request) : null;
