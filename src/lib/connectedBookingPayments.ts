import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const paymentPurposes = { advance: 'Booking advance', balance: 'Final balance', deposit: 'Refundable deposit' } as const;
export const paymentStatuses = {
  open: 'Awaiting payment', pending: 'Checkout pending', paid: 'Paid',
  failed: 'Payment failed', cancelled: 'Cancelled', review: 'Under review',
} as const;
export const gateways = { stripe: 'Stripe', payhere: 'PayHere' } as const;
export const checkoutReasons = {
  GATEWAY_NOT_CONFIGURED: 'Provider setup is pending.',
  EMAIL_VERIFICATION_REQUIRED: 'Verify your email to use checkout.',
  CUSTOMER_MEMBERSHIP_REQUIRED: 'A customer membership is required.',
  CHECKOUT_NOT_ELIGIBLE: 'This order is unavailable for checkout.',
  CHECKOUT_GATEWAY_SELECTED: 'This order already uses the other provider.',
  CHECKOUT_EXPIRED: 'The previous checkout expired.',
  INSUFFICIENT_CHECKOUT_TIME: 'The booking starts too soon to open a new Stripe checkout.',
} as const;

type Gateway = keyof typeof gateways;
type CheckoutReason = keyof typeof checkoutReasons;
type GatewayOption = {
  gateway: Gateway;
  available: boolean;
  expiresAt: string | null;
  reasons: CheckoutReason[];
};
type CheckoutOptions = { selectedGateway: Gateway | null; gateways: GatewayOption[] };
export type BookingPayment = {
  id: string;
  purpose: keyof typeof paymentPurposes;
  status: keyof typeof paymentStatuses;
  amountMinor: number;
  options: CheckoutOptions | null;
};

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected payment information.');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
function isKey<T extends object>(record: T, value: unknown): value is Extract<keyof T, string> {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(record, value);
}

function payment(value: unknown, bookingId: string): Omit<BookingPayment, 'options'> {
  const row = apiObject(value);
  if (row.bookingId !== bookingId || typeof row.id !== 'string' || !uuid.test(row.id) || row.currency !== 'LKR' ||
    !isKey(paymentPurposes, row.purpose) || !isKey(paymentStatuses, row.status) ||
    typeof row.amountMinor !== 'number' || !Number.isSafeInteger(row.amountMinor) || row.amountMinor < 1 ||
    row.amountMinor > 2_147_483_647) throw invalid();
  return { id: row.id, purpose: row.purpose, status: row.status, amountMinor: row.amountMinor };
}

function checkout(value: unknown): CheckoutOptions {
  const row = apiObject(value);
  if (!isDate(row.checkedAt) || (row.selectedGateway !== null && !isKey(gateways, row.selectedGateway)) ||
    !Array.isArray(row.gateways) || row.gateways.length !== 2) throw invalid();
  const options = row.gateways.map((item: unknown): GatewayOption => {
    const option = apiObject(item);
    const reasons = option.unavailableReasons;
    if (!isKey(gateways, option.gateway) || typeof option.available !== 'boolean' ||
      (option.attemptExpiresAt !== null && !isDate(option.attemptExpiresAt)) || !Array.isArray(reasons) ||
      !reasons.every((reason): reason is CheckoutReason => isKey(checkoutReasons, reason)) ||
      option.available !== (reasons.length === 0)) throw invalid();
    return { gateway: option.gateway, available: option.available, expiresAt: option.attemptExpiresAt, reasons };
  });
  if (new Set(options.map(option => option.gateway)).size !== options.length) throw invalid();
  return { selectedGateway: row.selectedGateway, gateways: options };
}

export const canCheckCheckout = (order: Pick<BookingPayment, 'status'>) => order.status === 'open' || order.status === 'pending';

export function makeBookingPayments(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return async (bookingId: string, signal: AbortSignal): Promise<BookingPayment[]> => {
    const row = apiObject(await request('bookings/' + bookingId + '/payment-orders', { signal }));
    if (!Array.isArray(row.items) || row.items.length > 3) throw invalid();
    const orders = row.items.map((item: unknown) => payment(item, bookingId));
    if (new Set(orders.map(order => order.purpose)).size !== orders.length || new Set(orders.map(order => order.id)).size !== orders.length) throw invalid();
    return Promise.all(orders.map(async order => {
      if (!canCheckCheckout(order)) return { ...order, options: null };
      try {
        return { ...order, options: checkout(await request('payment-orders/' + order.id + '/checkout-options', { signal })) };
      } catch (error) {
        if (signal.aborted) throw error;
        return { ...order, options: null };
      }
    }));
  };
}

export const loadBookingPayments = configuredSessionApi ? makeBookingPayments(configuredSessionApi.request) : null;
