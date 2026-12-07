import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { gateways, paymentPurposes, paymentStatuses, type BookingPayment } from './connectedBookingPayments.ts';

const payoutStates = { reserved: 'Reserved', review_required: 'Needs review' } as const;
export const stripeStatuses = { uncertain: 'Awaiting reconciliation', transferred: 'Transferred', review_required: 'Needs review', rejected: 'Rejected' } as const;
export const manualStatuses = { awaiting_review: 'Awaiting independent review', settled: 'Settled', review_required: 'Needs review', reversed: 'Reversed' } as const;
export const refundStatuses = { requested: 'Requested', approved: 'Approved', declined: 'Declined' } as const;
export const providerStates = {
  not_started: 'No checkout attempt', unavailable: 'Provider evidence unavailable', not_found: 'Order not found at the provider',
  pending: 'Awaiting payment', expired: 'Checkout expired', captured: 'Capture confirmed',
  refund_pending: 'Refund pending', refunded: 'Refunded', chargeback: 'Chargeback',
  mismatch: 'Provider details differ', multiple_payments: 'Multiple payments returned',
} as const;
export const assessments = { consistent: 'Records agree', needs_review: 'Needs review', inconclusive: 'Inconclusive' } as const;
export { payoutStates };
export type PayoutRecord = {
  id: string; grossMinor: number; netMinor: number; platformFeeMinor: number; destinationRevision: number;
  status: keyof typeof payoutStates; stripeTransferStatus: keyof typeof stripeStatuses | null;
  manualSandboxPayoutStatus: keyof typeof manualStatuses | null;
};
export type PaymentRecord = Omit<BookingPayment, 'options'>;
export type PaymentBooking = {
  bookingId: string; providerId: string; cancelled: boolean; completionVerified: boolean; held: boolean; holdRevision: number;
  refundStatus: keyof typeof refundStatuses | null; payments: PaymentRecord[];
  payout: PayoutRecord | null; deductionPayout: PayoutRecord | null; arbitrationPayout: PayoutRecord | null;
};
export type PaymentCheck = { gateway: keyof typeof gateways | null; localStatus: PaymentRecord['status']; localCaptureRecorded: boolean;
  providerStatus: keyof typeof providerStates; assessment: keyof typeof assessments; checkedAt: string };
export type RecoveryRecord = { id: string; actorId: string; gateway: keyof typeof gateways; reason: string;
  previousStatus: PaymentRecord['status']; outcome: 'captured' | 'expired'; journalId: string | null; createdAt: string };

export const payoutBlocks = {
  held: 'An active hold blocks payout reservation.',
  completion_unverified: 'Verify booking completion before reserving the payout.',
  destination_unavailable: 'The provider needs an approved identity and payout destination.',
  payment_review: 'The booking or payment evidence requires review.',
  insufficient_balance: 'The available sandbox balance does not cover the payout.',
} as const;
export type PayoutOffer = Pick<PayoutRecord, 'grossMinor' | 'platformFeeMinor' | 'netMinor' | 'destinationRevision'>;
export type PayoutHold = { bookingId: string; revision: number; held: boolean; reason: string; createdAt: string };
export type PayoutPreparation = {
  hold: PayoutHold | null; payout: PayoutRecord | null; offer: PayoutOffer | null; blockedBy: keyof typeof payoutBlocks | null;
};

const bad = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected payment records.');
const isId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const amount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647;
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const known = <T extends Record<string, string>>(options: T, value: unknown): value is keyof T & string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value);

function payout(value: unknown, bookingId: string, providerId: string, source?: 'damageClaimId' | 'arbitrationId'): PayoutRecord | null {
  if (value === null) return null;
  const row = apiObject(value);
  if (!isId(row.id) || row.bookingId !== bookingId || row.providerId !== providerId || row.currency !== 'LKR' ||
      !amount(row.grossMinor) || !amount(row.netMinor) || !amount(row.platformFeeMinor) || row.grossMinor !== row.netMinor + row.platformFeeMinor ||
      !amount(row.destinationRevision) || row.destinationRevision < 1 || !known(payoutStates, row.status) ||
      (row.stripeTransferStatus !== null && !known(stripeStatuses, row.stripeTransferStatus)) ||
      (row.manualSandboxPayoutStatus !== null && !known(manualStatuses, row.manualSandboxPayoutStatus)) ||
      (source && !isId(row[source]))) throw bad();
  return { id: row.id, grossMinor: row.grossMinor, netMinor: row.netMinor, platformFeeMinor: row.platformFeeMinor,
    destinationRevision: row.destinationRevision, status: row.status, stripeTransferStatus: row.stripeTransferStatus,
    manualSandboxPayoutStatus: row.manualSandboxPayoutStatus };
}

function booking(value: unknown, expectedProviderId?: string): PaymentBooking {
  const row = apiObject(value);
  const providerId = expectedProviderId ?? row.providerId;
  if (!isId(row.bookingId) || !isId(providerId) || row.currency !== 'LKR' || typeof row.cancelled !== 'boolean' ||
      typeof row.held !== 'boolean' || typeof row.completionVerified !== 'boolean' || !amount(row.holdRevision) ||
      (row.refundStatus !== null && !known(refundStatuses, row.refundStatus)) ||
      !Array.isArray(row.payments) || !row.payments.length || row.payments.length > 3) throw bad();
  const payments = row.payments.map(value => {
    const item = apiObject(value);
    if (!isId(item.id) || !known(paymentPurposes, item.purpose) || !known(paymentStatuses, item.status) ||
        !amount(item.amountMinor) || item.amountMinor < 1) throw bad();
    return { id: item.id, purpose: item.purpose, status: item.status, amountMinor: item.amountMinor };
  });
  if (new Set(payments.map(item => item.id)).size !== payments.length ||
      new Set(payments.map(item => item.purpose)).size !== payments.length) throw bad();
  return { bookingId: row.bookingId, providerId, cancelled: row.cancelled, held: row.held, holdRevision: row.holdRevision,
    completionVerified: row.completionVerified, refundStatus: row.refundStatus, payments,
    payout: payout(row.payout, row.bookingId, providerId),
    deductionPayout: payout(row.deductionPayout, row.bookingId, providerId, 'damageClaimId'),
    arbitrationPayout: payout(row.arbitrationPayout, row.bookingId, providerId, 'arbitrationId') };
}

function hold(value: unknown, expectedId: string): PayoutHold {
  const { bookingId, revision, held, reason, createdAt } = apiObject(value);
  if (bookingId !== expectedId || !amount(revision) || revision < 1 || typeof held !== 'boolean' ||
    typeof reason !== 'string' || !reason.trim() || reason.length > 500 || !stamp(createdAt)) throw bad();
  return { bookingId, revision, held, reason, createdAt };
}

function offer(value: unknown): PayoutOffer | null {
  if (value === null) return null;
  const { grossMinor, platformFeeMinor, netMinor, destinationRevision } = apiObject(value);
  if (!amount(grossMinor) || grossMinor < 1 || !amount(platformFeeMinor) || !amount(netMinor) ||
    grossMinor !== platformFeeMinor + netMinor || !amount(destinationRevision) || destinationRevision < 1) throw bad();
  return { grossMinor, platformFeeMinor, netMinor, destinationRevision };
}

async function paymentPage(
  request: (path: string, options?: ApiRequest) => Promise<unknown>,
  path: 'admin/payments' | 'me/earnings',
  cursor: string | undefined,
  signal: AbortSignal,
  providerId?: string,
) {
  if (cursor !== undefined && !isId(cursor)) throw bad();
  const row = apiObject(await request(path, { query: { cursor }, signal }));
  if (!Array.isArray(row.items) || row.items.length > 30 || (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === cursor))) throw bad();
  const items = row.items.map(value => booking(value, providerId));
  if (new Set(items.map(item => item.bookingId)).size !== items.length ||
      (row.nextCursor !== null && row.nextCursor !== items[items.length - 1]?.bookingId)) throw bad();
  return { items, nextCursor: row.nextCursor };
}

export function makeProviderEarnings(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return (providerId: string, cursor: string | undefined, signal: AbortSignal) => {
    if (!isId(providerId)) throw bad();
    return paymentPage(request, 'me/earnings', cursor, signal, providerId);
  };
}

export const providerEarnings = configuredSessionApi ? makeProviderEarnings(configuredSessionApi.request) : null;

export function makeAdminPayments(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  const reconciliation = (id: string) => 'admin/payment-orders/' + id + '/reconciliation';
  return {
    async preparePayout(record: PaymentBooking, signal: AbortSignal): Promise<PayoutPreparation> {
      if (!isId(record.bookingId) || !isId(record.providerId)) throw bad();
      const row = apiObject(await request('admin/bookings/' + record.bookingId + '/payout-preparation', { signal }));
      if (row.bookingId !== record.bookingId || row.currency !== 'LKR' ||
        (row.blockedBy !== null && !known(payoutBlocks, row.blockedBy))) throw bad();
      const currentHold = row.hold === null ? null : hold(row.hold, record.bookingId);
      const currentPayout = payout(row.payout, record.bookingId, record.providerId);
      const currentOffer = offer(row.offer);
      if ([currentPayout, currentOffer, row.blockedBy].filter(Boolean).length !== 1 ||
        (currentHold?.held && currentOffer) || (row.blockedBy === 'held' && !currentHold?.held)) throw bad();
      return { hold: currentHold, payout: currentPayout, offer: currentOffer, blockedBy: row.blockedBy };
    },
    async setPayoutHold(bookingId: string, expectedRevision: number, held: boolean, reason: string, signal: AbortSignal) {
      if (!isId(bookingId) || !amount(expectedRevision) || expectedRevision >= 2_147_483_647 ||
        typeof held !== 'boolean' || !reason.trim() || reason.length > 500) throw bad();
      const result = hold(await request('admin/bookings/' + bookingId + '/holds', {
        method: 'POST', body: { expectedRevision, held, reason }, signal,
      }), bookingId);
      if (result.revision !== expectedRevision + 1 || result.held !== held || result.reason !== reason) throw bad();
      return result;
    },
    async reservePayout(booking: PaymentBooking, reviewed: PayoutOffer, signal: AbortSignal) {
      if (!isId(booking.bookingId) || !isId(booking.providerId) || !offer(reviewed)) throw bad();
      const result = payout(await request('admin/payouts', {
        method: 'POST', signal, body: {
          bookingId: booking.bookingId, destinationRevision: reviewed.destinationRevision,
          expectedGrossMinor: reviewed.grossMinor, expectedPlatformFeeMinor: reviewed.platformFeeMinor,
        },
      }), booking.bookingId, booking.providerId);
      if (!result || result.destinationRevision !== reviewed.destinationRevision || result.grossMinor !== reviewed.grossMinor ||
        result.platformFeeMinor !== reviewed.platformFeeMinor || result.netMinor !== reviewed.netMinor) throw bad();
      return result;
    },
    async list(cursor: string | undefined, signal: AbortSignal) {
      return paymentPage(request, 'admin/payments', cursor, signal);
    },
    async inspect(id: string, signal: AbortSignal): Promise<PaymentCheck> {
      if (!isId(id)) throw bad();
      const row = apiObject(await request(reconciliation(id), { signal }));
      if (row.orderId !== id || (row.gateway !== null && !known(gateways, row.gateway)) ||
          !known(paymentStatuses, row.localStatus) || typeof row.localCaptureRecorded !== 'boolean' ||
          !known(providerStates, row.providerStatus) || !known(assessments, row.assessment) || !stamp(row.checkedAt)) throw bad();
      return { gateway: row.gateway, localStatus: row.localStatus, localCaptureRecorded: row.localCaptureRecorded,
        providerStatus: row.providerStatus, assessment: row.assessment, checkedAt: row.checkedAt };
    },
    async history(id: string, signal: AbortSignal): Promise<RecoveryRecord[]> {
      if (!isId(id)) throw bad();
      const row = apiObject(await request(reconciliation(id) + '/recoveries', { signal }));
      if (!Array.isArray(row.items) || row.items.length > 20) throw bad();
      return row.items.map(value => {
        const item = apiObject(value);
        if (!isId(item.id) || item.orderId !== id || !isId(item.actorId) || !known(gateways, item.gateway) ||
            !known(paymentStatuses, item.previousStatus) || (item.outcome !== 'captured' && item.outcome !== 'expired') ||
            typeof item.reason !== 'string' || item.reason.length > 500 || (item.journalId !== null && !isId(item.journalId)) ||
            !stamp(item.createdAt)) throw bad();
        return { id: item.id, actorId: item.actorId, gateway: item.gateway, previousStatus: item.previousStatus,
          outcome: item.outcome, reason: item.reason, journalId: item.journalId, createdAt: item.createdAt };
      });
    },
  };
}

export const adminPayments = configuredSessionApi ? makeAdminPayments(configuredSessionApi.request) : null;
