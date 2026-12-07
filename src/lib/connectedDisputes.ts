import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const allocationModes = {
  refund: 'Full refund to customer',
  provider: 'Allocate held funds to provider',
  split: 'Split the held funds',
} as const;
export const executionStates = {
  awaiting_gateway: 'Awaiting payment execution',
  settled: 'Settled',
  review_required: 'Review required',
} as const;
export const refundStates = { uncertain: 'Uncertain', pending: 'Pending', failed: 'Failed', succeeded: 'Refunded' } as const;

export type AllocationMode = keyof typeof allocationModes;
export type DisputeQueue = 'open' | 'closed';
export type AllocationAmounts = { heldMinor: number; refundMinor: number; feeMinor: number; payoutMinor: number };
export type ArbitrationAllocation = AllocationAmounts & {
  id: string; disputeId: string; mode: AllocationMode; reason: string; createdAt: string; execution: keyof typeof executionStates;
};
export type CaseReview = {
  id: string; bookingId: string; openedBy: string; subject: string; body: string; assetIds: string[]; createdAt: string;
  dismissedAt: string | null; dismissalReason: string | null; decision: ArbitrationAllocation | null;
  eligibleHeldMinor: number | null; feeLimitMinor: number | null; destinationRevision: number | null;
};
type RefundItem = { orderId: string; capturedMinor: number; refundMinor: number;
  stripeRefundState: keyof typeof refundStates | null; payHereRefundState: keyof typeof refundStates | null };
export type ArbitrationExecution = ArbitrationAllocation & {
  refundItems: RefundItem[]; payoutId: string | null; stripeFeeState: 'settled' | 'review_required' | null;
};

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected dispute information.');
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const time = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const minor = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
const content = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;
const has = <T extends Record<string, string>>(group: T, value: unknown): value is keyof T & string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(group, value);

export function calculateAllocation(review: CaseReview, mode: AllocationMode, refundInput: string): AllocationAmounts {
  const { eligibleHeldMinor: heldMinor, feeLimitMinor } = review;
  if (!heldMinor || feeLimitMinor === null) throw Error('Eligible held funds are needed to record an allocation.');
  let refundMinor = mode === 'refund' ? heldMinor : 0;
  if (mode === 'split') {
    const amount = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(refundInput.trim());
    refundMinor = amount ? Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0')) : 0;
    if (refundMinor <= 0 || refundMinor >= heldMinor) throw Error('Enter a customer refund greater than zero and less than the held amount.');
  }
  const remaining = heldMinor - refundMinor;
  const feeMinor = Math.min(remaining, feeLimitMinor);
  return { heldMinor, refundMinor, feeMinor, payoutMinor: remaining - feeMinor };
}

function allocation(value: unknown, disputeId: string): ArbitrationAllocation {
  const { id, disputeId: owner, mode, heldMinor, refundMinor, feeMinor, payoutMinor, reason, createdAt, currency, execution } = apiObject(value);
  if (!isId(id) || owner !== disputeId || currency !== 'LKR' || !has(allocationModes, mode) || !has(executionStates, execution) ||
      !minor(heldMinor) || heldMinor === 0 || !minor(refundMinor) || !minor(feeMinor) || !minor(payoutMinor) ||
      heldMinor !== refundMinor + feeMinor + payoutMinor || !content(reason, 10, 2000) || !time(createdAt) ||
      (mode === 'refund' && heldMinor !== refundMinor) || (mode === 'provider' && refundMinor !== 0) ||
      (mode === 'split' && (refundMinor === 0 || refundMinor === heldMinor))) throw invalid();
  return { id, disputeId, mode, heldMinor, refundMinor, feeMinor, payoutMinor, reason, createdAt, execution };
}

function dispute(value: unknown): CaseReview {
  const row = apiObject(value);
  const { id, bookingId, openedBy, subject, body, createdAt, assetIds, dismissedAt, dismissalReason,
    eligibleHeldMinor = null, feeLimitMinor = null, destinationRevision = null } = row;
  if (!isId(id) || !isId(bookingId) || !isId(openedBy) || !content(subject, 3, 140) || !content(body, 20, 2000) || !time(createdAt) ||
      !Array.isArray(assetIds) || assetIds.length > 5 || !assetIds.every(isId) || new Set(assetIds).size !== assetIds.length ||
      (dismissedAt !== null && !time(dismissedAt)) || (dismissalReason !== null && !content(dismissalReason, 10, 2000)) ||
      (dismissedAt === null) !== (dismissalReason === null) ||
      (eligibleHeldMinor !== null && !minor(eligibleHeldMinor)) || (feeLimitMinor !== null && !minor(feeLimitMinor)) ||
      (destinationRevision !== null && (!minor(destinationRevision) || destinationRevision === 0))) throw invalid();
  const decision = row.decision === null ? null : allocation(row.decision, id);
  if (decision && dismissedAt || (decision || dismissedAt) && eligibleHeldMinor !== null) throw invalid();
  return { id, bookingId, openedBy, subject, body, createdAt, assetIds, dismissedAt, dismissalReason,
    eligibleHeldMinor, feeLimitMinor, destinationRevision, decision };
}

export function makeDisputes(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async bookingCase(bookingId: string, accountId: string, signal: AbortSignal) {
      if (!isId(bookingId) || !isId(accountId)) throw invalid();
      const row = apiObject(await request('bookings/' + bookingId + '/disputes', { signal }));
      if (row.dispute === null) return null;
      const current = dispute(row.dispute);
      if (current.bookingId !== bookingId || (current.openedBy !== accountId && current.assetIds.length)) throw invalid();
      return current;
    },
    async open(bookingId: string, accountId: string, draft: { subject: string; body: string; assetIds: string[] }, signal: AbortSignal) {
      const subject = draft.subject.trim();
      const body = draft.body.trim();
      const assetIds = draft.assetIds.map(id => id.toLowerCase());
      if (!isId(bookingId) || !isId(accountId) || !content(subject, 3, 140) || !content(body, 20, 2000) ||
          assetIds.length > 5 || !assetIds.every(isId) || new Set(assetIds).size !== assetIds.length) {
        throw new ApiError(400, 'INVALID_DISPUTE', 'Enter a subject of 3 to 140 characters and a description of 20 to 2,000 characters.');
      }
      const current = dispute(await request('bookings/' + bookingId + '/disputes', { method: 'POST', body: { subject, body, assetIds }, signal }));
      if (current.bookingId !== bookingId || current.openedBy !== accountId || current.subject !== subject || current.body !== body ||
          current.assetIds.length !== assetIds.length || current.assetIds.some((id, index) => id !== assetIds[index])) throw invalid();
      return current;
    },
    async list(state: DisputeQueue, cursor: string | undefined, signal: AbortSignal) {
      const { items, nextCursor } = apiObject(await request('admin/disputes', { query: { state, cursor }, signal }));
      if (!Array.isArray(items) || items.length > 30 || (nextCursor !== null && (!isId(nextCursor) || nextCursor === cursor))) throw invalid();
      const cases = items.map(dispute);
      if (new Set(cases.map(row => row.id)).size !== cases.length || cases.some(row => Boolean(row.decision || row.dismissedAt) !== (state === 'closed')) ||
          (nextCursor !== null && cases[cases.length - 1]?.id !== nextCursor)) throw invalid();
      return { items: cases, nextCursor };
    },
    async detail(id: string, signal: AbortSignal) {
      const result = dispute(await request('admin/disputes/' + id, { signal }));
      if (result.id !== id) throw invalid();
      return result;
    },
    async dismiss(current: CaseReview, reason: string, signal: AbortSignal) {
      const result = dispute(await request('admin/disputes/' + current.id + '/dismissals', { method: 'POST', body: { reason }, signal }));
      if (result.id !== current.id || !result.dismissedAt || result.dismissalReason !== reason || result.decision) throw invalid();
      return result;
    },
    async decide(current: CaseReview, mode: AllocationMode, amounts: AllocationAmounts, reason: string, signal: AbortSignal) {
      const result = allocation(await request('admin/disputes/' + current.id + '/decisions', {
        method: 'POST',
        body: { mode, expectedHeldMinor: amounts.heldMinor, refundMinor: amounts.refundMinor, expectedFeeMinor: amounts.feeMinor,
          destinationRevision: amounts.payoutMinor ? current.destinationRevision : null, evidenceReviewed: true, reason },
        signal,
      }), current.id);
      if (result.mode !== mode || result.reason !== reason || result.execution !== 'awaiting_gateway' ||
          result.refundMinor !== amounts.refundMinor || result.heldMinor !== amounts.heldMinor ||
          result.feeMinor !== amounts.feeMinor || result.payoutMinor !== amounts.payoutMinor) throw invalid();
      return result;
    },
    async execution(saved: ArbitrationAllocation, signal: AbortSignal): Promise<ArbitrationExecution> {
      const row = apiObject(await request('arbitrations/' + saved.id, { signal }));
      const result = allocation(row, saved.disputeId);
      const { refundItems, payoutId, stripeFeeState } = row;
      if (result.id !== saved.id || result.mode !== saved.mode || result.reason !== saved.reason ||
          result.heldMinor !== saved.heldMinor || result.refundMinor !== saved.refundMinor ||
          result.feeMinor !== saved.feeMinor || result.payoutMinor !== saved.payoutMinor ||
          (payoutId !== null && !isId(payoutId)) || !Array.isArray(refundItems) || refundItems.length > 2 ||
          (stripeFeeState !== null && stripeFeeState !== 'settled' && stripeFeeState !== 'review_required')) throw invalid();
      const refunds = refundItems.map(value => {
        const { orderId, capturedMinor, refundMinor, stripeRefundState, payHereRefundState } = apiObject(value);
        if (!isId(orderId) || !minor(capturedMinor) || !minor(refundMinor) || refundMinor > capturedMinor ||
            (stripeRefundState !== null && !has(refundStates, stripeRefundState)) ||
            (payHereRefundState !== null && !has(refundStates, payHereRefundState))) throw invalid();
        return { orderId, capturedMinor, refundMinor, stripeRefundState, payHereRefundState };
      });
      return { ...result, refundItems: refunds, payoutId, stripeFeeState };
    },
  };
}

export const connectedDisputes = configuredSessionApi ? makeDisputes(configuredSessionApi.request) : null;
