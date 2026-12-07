import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { conditions, inspectionId, type Condition } from './connectedRentalInspections.ts';

export const claimStates = {
  awaiting_customer: 'Awaiting customer response', awaiting_admin: 'Awaiting administrator review',
  reserved: 'Decision recorded · Funds reserved', resolved_zero_deposit: 'Resolved · No deposit',
} as const;
export const refundStates = {
  pending: 'Refund pending', uncertain: 'Awaiting reconciliation', failed: 'Refund failed', succeeded: 'Refund confirmed',
} as const;
export type Response = 'accepted' | 'disputed';
export type DepositClaim = {
  id: string; bookingId: string; inspectionId: string; reportRevision: number;
  depositMinor: number; proposedMinor: number; reason: string; createdAt: string;
  status: keyof typeof claimStates; response: Response | null; responseReason: string | null;
  deductionMinor: number | null; refundMinor: number | null; resolutionReason: string | null;
  stripeRefundState: keyof typeof refundStates | null; payHereRefundState: keyof typeof refundStates | null;
};
export type ClaimEvidence = {
  title: string; submittedAt: string; acknowledgedAt: string;
  units: { id: string; serial: string; condition: Condition; notes: string }[];
  accessories: { name: string; present: boolean }[];
  photoIds: string[]; notes: string;
};

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected deposit claim information.');
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit;
const reason = (value: unknown): value is string => text(value, 2000) && value.trim().length >= 10;
const known = <T extends Record<string, string>>(options: T, value: unknown): value is keyof T & string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value);

function claim(value: unknown, participant = false): DepositClaim {
  const row = apiObject(value);
  if (!inspectionId(row.id) || !inspectionId(row.bookingId) || !inspectionId(row.inspectionId) ||
      !amount(row.reportRevision) || row.reportRevision === 0 || !amount(row.depositMinor) ||
      !amount(row.proposedMinor) || row.proposedMinor > row.depositMinor || !reason(row.reason) || !stamp(row.createdAt) ||
      !known(claimStates, row.status) || row.currency !== 'LKR' ||
      (row.response !== null && row.response !== 'accepted' && row.response !== 'disputed') ||
      (row.responseReason !== null && !text(row.responseReason, 2000))) throw invalid();
  const resolved = row.status === 'reserved' || row.status === 'resolved_zero_deposit';
  if (resolved) {
    if (!amount(row.deductionMinor) || !amount(row.refundMinor) || row.refundMinor + row.deductionMinor !== row.depositMinor ||
        row.deductionMinor > row.proposedMinor || !reason(row.resolutionReason) ||
        (row.status === 'resolved_zero_deposit') !== (row.depositMinor === 0)) throw invalid();
  } else if (row.deductionMinor !== null || row.refundMinor !== null || row.resolutionReason !== null) throw invalid();
  if ((row.response === null) !== (row.status === 'awaiting_customer')) throw invalid();
  const stripe = participant ? row.stripeRefundState : null;
  const payhere = participant ? row.payHereRefundState : null;
  if ((stripe !== null && !known(refundStates, stripe)) || (payhere !== null && !known(refundStates, payhere))) throw invalid();
  return {
    id: row.id, bookingId: row.bookingId, inspectionId: row.inspectionId, reportRevision: row.reportRevision,
    depositMinor: row.depositMinor, proposedMinor: row.proposedMinor, reason: row.reason, createdAt: row.createdAt,
    status: row.status, response: row.response, responseReason: row.responseReason,
    deductionMinor: row.deductionMinor as number | null, refundMinor: row.refundMinor as number | null,
    resolutionReason: row.resolutionReason as string | null, stripeRefundState: stripe, payHereRefundState: payhere,
  };
}

export function makeDepositClaims(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async read(bookingId: string, signal: AbortSignal) {
      if (!inspectionId(bookingId)) throw invalid();
      const row = apiObject(await request('bookings/' + bookingId + '/damage-claim', { signal }));
      if (row.claim === null) return null;
      const current = claim(row.claim, true);
      if (current.bookingId !== bookingId) throw invalid();
      return current;
    },
    async propose(bookingId: string, amountMinor: number, explanation: string, signal: AbortSignal) {
      if (!inspectionId(bookingId) || !amount(amountMinor) || !reason(explanation.trim())) throw invalid();
      const result = claim(await request('damage-claims', { method: 'POST',
        body: { bookingId, amountMinor, reason: explanation.trim() }, signal }));
      if (result.bookingId !== bookingId || result.proposedMinor !== amountMinor) throw invalid();
      return result;
    },
    async respond(current: DepositClaim, response: Response, explanation: string, signal: AbortSignal) {
      if (!inspectionId(current.id) || current.status !== 'awaiting_customer' ||
          (response === 'disputed' ? !reason(explanation.trim()) : !text(explanation.trim(), 2000))) throw invalid();
      const result = claim(await request('damage-claims/' + current.id + '/respond', {
        method: 'POST', body: { response, reason: explanation.trim() }, signal,
      }));
      if (result.id !== current.id || result.bookingId !== current.bookingId || result.response !== response) throw invalid();
      return result;
    },
    async queue(cursor: string | undefined, signal: AbortSignal) {
      if (cursor !== undefined && !inspectionId(cursor)) throw invalid();
      const row = apiObject(await request('admin/damage-claims', { query: { cursor }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 ||
          (row.nextCursor !== null && (!inspectionId(row.nextCursor) || row.nextCursor === cursor))) throw invalid();
      const items = row.items.map(value => claim(value));
      if (items.some(item => item.status !== 'awaiting_admin') || new Set(items.map(item => item.id)).size !== items.length ||
          (row.nextCursor !== null && row.nextCursor !== items[items.length - 1]?.id)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async evidence(current: DepositClaim, signal: AbortSignal): Promise<ClaimEvidence> {
      if (!inspectionId(current.id) || current.status !== 'awaiting_admin') throw invalid();
      const row = apiObject(await request('admin/damage-claims/' + current.id + '/evidence', { signal }));
      if (row.claimId !== current.id || row.bookingId !== current.bookingId || row.reportRevision !== current.reportRevision ||
          !text(row.bookingTitle, 120) || !row.bookingTitle.trim() || !stamp(row.submittedAt) || !stamp(row.acknowledgedAt) ||
          !Array.isArray(row.units) || !row.units.length || row.units.length > 100 || !Array.isArray(row.accessories) ||
          row.accessories.length > 40 || !Array.isArray(row.photoIds) || row.photoIds.length > 4 ||
          !row.photoIds.every(inspectionId) || new Set(row.photoIds).size !== row.photoIds.length || !text(row.notes, 2000)) throw invalid();
      const units = row.units.map(value => {
        const unit = apiObject(value);
        if (!inspectionId(unit.unitId) || !text(unit.serial, 100) || !known(conditions, unit.condition) || !text(unit.notes, 500)) throw invalid();
        return { id: unit.unitId, serial: unit.serial, condition: unit.condition, notes: unit.notes };
      });
      if (new Set(units.map(unit => unit.id)).size !== units.length) throw invalid();
      const accessories = row.accessories.map(value => {
        const item = apiObject(value);
        if (!text(item.name, 120) || typeof item.present !== 'boolean') throw invalid();
        return { name: item.name, present: item.present };
      });
      return { title: row.bookingTitle, submittedAt: row.submittedAt, acknowledgedAt: row.acknowledgedAt,
        units, accessories, photoIds: row.photoIds, notes: row.notes };
    },
    async resolve(current: DepositClaim, approveDeduction: boolean, explanation: string, signal: AbortSignal) {
      if (!inspectionId(current.id) || current.status !== 'awaiting_admin' || !reason(explanation.trim())) throw invalid();
      const result = claim(await request('admin/damage-claims/' + current.id + '/resolve', { method: 'POST',
        body: { approveDeduction, reason: explanation.trim() }, signal }));
      if (result.id !== current.id || result.bookingId !== current.bookingId ||
          result.deductionMinor !== (approveDeduction ? current.proposedMinor : 0)) throw invalid();
      return result;
    },
  };
}

export const depositClaims = configuredSessionApi ? makeDepositClaims(configuredSessionApi.request) : null;
