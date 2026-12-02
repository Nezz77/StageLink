import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { readBookingCompletion, type BookingCompletion } from './connectedBookingLifecycle.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected completion review response.');

export type CompletionFilter = 'pending' | 'verified';
export const completionBlock = {
  booking_blocked: 'Verification is paused while the booking is cancelled or under refund or dispute review.',
  participant: 'Another administrator must verify this booking.',
  recent_sign_in_required: 'Sign out and sign back in before verifying a completion.',
} as const;
export type CompletionReview = BookingCompletion & {
  bookingId: string; title: string; targetKind: 'gig' | 'rental'; endsAt: string; checkedInAt: string | null;
  verificationReason: string | null; reviewBlock: keyof typeof completionBlock | null;
};

function readReview(value: unknown, filter: CompletionFilter): CompletionReview {
  const row = apiObject(value);
  if (!isId(row.bookingId) || typeof row.title !== 'string' || !row.title.trim() || row.title.length > 200 ||
      (row.targetKind !== 'gig' && row.targetKind !== 'rental') || !isDate(row.endsAt) ||
      (row.checkedInAt !== null && !isDate(row.checkedInAt)) || (row.verificationReason !== null &&
      (typeof row.verificationReason !== 'string' || row.verificationReason.length > 500)) ||
      (row.reviewBlock !== null && (typeof row.reviewBlock !== 'string' ||
        !Object.prototype.hasOwnProperty.call(completionBlock, row.reviewBlock)))) throw invalid();
  const report = readBookingCompletion(row, row.bookingId);
  if ((filter === 'verified') !== Boolean(report.verifiedAt)) throw invalid();
  return { ...report, bookingId: row.bookingId, title: row.title, targetKind: row.targetKind,
    endsAt: row.endsAt, checkedInAt: row.checkedInAt, verificationReason: row.verificationReason,
    reviewBlock: row.reviewBlock as CompletionReview['reviewBlock'] };
}

export function makeCompletionReviews(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(status: CompletionFilter, cursor: string | undefined, signal: AbortSignal) {
      if ((status !== 'pending' && status !== 'verified') || (cursor !== undefined && !isId(cursor))) throw invalid();
      const row = apiObject(await request('admin/bookings/completion-reports', { query: { status, cursor }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || (row.nextCursor !== null && (!isId(row.nextCursor) || cursor === row.nextCursor))) throw invalid();
      const items = row.items.map(item => readReview(item, status));
      if (new Set(items.map(item => item.bookingId)).size !== items.length ||
          (row.nextCursor !== null && row.nextCursor !== items.at(-1)?.bookingId)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async verify(report: CompletionReview, reason: string, signal: AbortSignal) {
      const note = reason.trim();
      if (!isId(report.bookingId) || report.verifiedAt || report.reviewBlock || !note || note.length > 500) throw invalid();
      const result = readBookingCompletion(await request('admin/bookings/' + report.bookingId + '/completion-verification', {
        method: 'POST', body: { reason: note }, signal,
      }), report.bookingId);
      if (!result.verifiedAt || result.reportedAt !== report.reportedAt || result.balanceMinor !== report.balanceMinor) throw invalid();
      return result;
    },
  };
}

export const completionReviews = configuredSessionApi ? makeCompletionReviews(configuredSessionApi.request) : null;
