import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const paymentPurposes = { advance: 'Booking advance', balance: 'Final balance', deposit: 'Refundable deposit' } as const;
export const paymentStatuses = {
  open: 'Awaiting payment', pending: 'Checkout pending', paid: 'Paid',
  failed: 'Payment failed', cancelled: 'Cancelled', review: 'Under review',
} as const;
export const gateways = { stripe: 'Stripe', payhere: 'PayHere' } as const;
export const paymentCurrencies = { LKR: 'Sri Lankan rupee', SGD: 'Singapore dollar', USD: 'US dollar' } as const;
export const checkoutReasons = {
  GATEWAY_NOT_CONFIGURED: 'Provider setup is pending.',
  EMAIL_VERIFICATION_REQUIRED: 'Verify your email to use checkout.',
  CUSTOMER_MEMBERSHIP_REQUIRED: 'A customer membership is required.',
  CHECKOUT_NOT_ELIGIBLE: 'This order is unavailable for checkout.',
  CHECKOUT_GATEWAY_SELECTED: 'This order already uses the other provider.',
  CHECKOUT_EXPIRED: 'The previous checkout expired.',
  INSUFFICIENT_CHECKOUT_TIME: 'The booking starts too soon to open a new Stripe checkout.',
} as const;

export type Gateway = keyof typeof gateways;
export type StripeCharge = { currency: keyof typeof paymentCurrencies; amountMinor: number };
export type StripeEmbeddedSession = { clientSecret: string };
type StripeCurrencyOptions = { options: StripeCharge[]; rateUpdatedAt: string | null };
export type PayHereBilling = {
  firstName: string; lastName: string; phone: string; address: string; city: string; country: string;
};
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
export { payment as parseBookingPayment };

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
  if (new Set(options.map(option => option.gateway)).size !== options.length ||
    (row.selectedGateway && options.some(option => option.gateway !== row.selectedGateway && option.available))) throw invalid();
  return { selectedGateway: row.selectedGateway, gateways: options };
}

export const canCheckCheckout = (order: Pick<BookingPayment, 'status'>) => order.status === 'open' || order.status === 'pending';

function canStartCheckout(order: BookingPayment, gateway: Gateway) {
  return uuid.test(order.id) && canCheckCheckout(order) &&
    order.options?.gateways.some(option => option.gateway === gateway && option.available) &&
    (!order.options.selectedGateway || order.options.selectedGateway === gateway);
}

function stripeCharge(value: unknown, order: BookingPayment): StripeCharge {
  const row = apiObject(value);
  if (!isKey(paymentCurrencies, row.currency) || typeof row.amountMinor !== 'number' ||
    !Number.isSafeInteger(row.amountMinor) || row.amountMinor < 1 || row.amountMinor > 2_147_483_647 ||
    (row.currency === 'LKR' && row.amountMinor !== order.amountMinor)) throw invalid();
  return { currency: row.currency, amountMinor: row.amountMinor };
}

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

export type PaymentOrderOption = Pick<BookingPayment, 'purpose' | 'amountMinor'>;

export function makePaymentOrderOptions(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(bookingId: string, signal: AbortSignal): Promise<PaymentOrderOption[]> {
      if (!uuid.test(bookingId)) throw invalid();
      const row = apiObject(await request('bookings/' + bookingId + '/payment-order-options', { signal }));
      if (row.bookingId !== bookingId || !isDate(row.checkedAt) || row.currency !== 'LKR' ||
        !Array.isArray(row.items) || row.items.length > 3) throw invalid();
      const options = row.items.map((item: unknown): PaymentOrderOption => {
        const option = apiObject(item);
        if (!isKey(paymentPurposes, option.purpose) || typeof option.amountMinor !== 'number' ||
          !Number.isSafeInteger(option.amountMinor) || option.amountMinor < 1 || option.amountMinor > 2_147_483_647)
          throw invalid();
        return { purpose: option.purpose, amountMinor: option.amountMinor };
      });
      if (new Set(options.map(option => option.purpose)).size !== options.length) throw invalid();
      return options;
    },
    async create(bookingId: string, purpose: PaymentOrderOption['purpose'], signal: AbortSignal) {
      if (!uuid.test(bookingId) || !isKey(paymentPurposes, purpose)) throw invalid();
      const result = payment(await request('bookings/' + bookingId + '/payment-orders', { method: 'POST', body: { purpose }, signal }), bookingId);
      if (result.purpose !== purpose) throw invalid();
      return result;
    },
  };
}
export const paymentOrderOptions = configuredSessionApi ? makePaymentOrderOptions(configuredSessionApi.request) : null;

const payHereAction = 'https://sandbox.payhere.lk/pay/checkout';
const payHereKeys = [
  'merchant_id', 'order_id', 'amount', 'currency', 'hash', 'items', 'return_url', 'cancel_url', 'notify_url',
  'first_name', 'last_name', 'email', 'phone', 'address', 'city', 'country',
] as const;
type PayHereFields = Record<typeof payHereKeys[number], string>;
type CheckoutLaunch =
  | { gateway: 'stripe'; url: string }
  | { gateway: 'payhere'; action: typeof payHereAction; fields: PayHereFields };

function checkoutReturnUrl(origin: string, orderId: string) {
  const url = new URL('/', origin);
  url.searchParams.set('paymentOrder', orderId);
  return url.href;
}

export function checkoutReturnOrder(search: string) {
  const values = new URLSearchParams(search).getAll('paymentOrder');
  return values.length === 1 && uuid.test(values[0]!) ? values[0]! : null;
}

function safeHttps(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function makeSandboxCheckout(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async stripeCurrencies(order: BookingPayment, signal: AbortSignal): Promise<StripeCurrencyOptions | null> {
      if (!canStartCheckout(order, 'stripe')) throw invalid();
      let data;
      try {
        data = await request('payment-orders/' + order.id + '/stripe-currency-options', { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 404 && !signal.aborted) return null;
        throw error;
      }
      const row = apiObject(data);
      if (!Array.isArray(row.options) || !row.options.length || row.options.length > Object.keys(paymentCurrencies).length ||
        (row.rateUpdatedAt !== null && !isDate(row.rateUpdatedAt))) throw invalid();
      const options = row.options.map(option => stripeCharge(option, order));
      if (new Set(options.map(option => option.currency)).size !== options.length) throw invalid();
      return { options, rateUpdatedAt: row.rateUpdatedAt };
    },
    async startEmbeddedStripe(order: BookingPayment, signal: AbortSignal, charge: StripeCharge): Promise<StripeEmbeddedSession> {
      if (!canStartCheckout(order, 'stripe')) throw invalid();
      const body = { ...stripeCharge(charge, order), embedded: true };
      const row = apiObject(await request('payment-orders/' + order.id + '/sessions/stripe', { method: 'POST', body, signal }));
      if (typeof row.clientSecret !== 'string' || row.clientSecret.length > 512 ||
        !/^cs_test_[A-Za-z0-9_]+_secret_(?:[A-Za-z0-9_]|%[0-9a-fA-F]{2})+$/.test(row.clientSecret) || !isDate(row.expiresAt)) throw invalid();
      return { clientSecret: row.clientSecret };
    },
    async start(order: BookingPayment, gateway: Gateway, billing: PayHereBilling | undefined, browserOrigin: string,
      signal: AbortSignal, charge?: StripeCharge): Promise<CheckoutLaunch> {
      if (!canStartCheckout(order, gateway)) throw invalid();
      if (gateway === 'stripe') {
        const body = charge ? stripeCharge(charge, order) : {};
        const row = apiObject(await request('payment-orders/' + order.id + '/sessions/stripe', { method: 'POST', body, signal }));
        const url = typeof row.url === 'string' && row.url.length <= 2048 ? safeHttps(row.url) : null;
        if (!url || url.origin !== 'https://checkout.stripe.com' ||
          !/^\/[cg]\/pay\/cs_test_[A-Za-z0-9_]+$/.test(url.pathname) || !isDate(row.expiresAt)) throw invalid();
        return { gateway, url: url.href };
      }

      if (!billing) throw invalid();
      const row = apiObject(await request('payment-orders/' + order.id + '/sessions', { method: 'POST', body: billing, signal }));
      const fields = apiObject(row.fields);
      if (row.action !== payHereAction || row.method !== 'POST' || !isDate(row.expiresAt) ||
        Object.keys(fields).length !== payHereKeys.length || !payHereKeys.every(key => {
          const value = fields[key];
          return typeof value === 'string' && value.length > 0 && value.length <= 2048 && !/[\x00-\x1f\x7f]/.test(value);
        })) throw invalid();
      const values = fields as PayHereFields;
      const returnUrl = checkoutReturnUrl(browserOrigin, order.id);
      const notify = safeHttps(values.notify_url);
      if (!/^\d{1,30}$/.test(values.merchant_id) || !uuid.test(values.order_id) || values.currency !== 'LKR' ||
        values.amount !== (order.amountMinor / 100).toFixed(2) ||
        !/^[A-Fa-f0-9]{32}$/.test(values.hash) || values.return_url !== returnUrl ||
        values.cancel_url !== returnUrl || !notify || notify.pathname !== '/api/v1/payments/webhooks/payhere' ||
        notify.search || notify.hash) throw invalid();
      return { gateway, action: payHereAction, fields: values };
    },
    async status(orderId: string, signal: AbortSignal) {
      if (!uuid.test(orderId)) throw invalid();
      const row = apiObject(await request('payment-orders/' + orderId, { signal }));
      if (row.id !== orderId || typeof row.bookingId !== 'string' || !uuid.test(row.bookingId)) throw invalid();
      return { ...payment(row, row.bookingId), bookingId: row.bookingId };
    },
  };
}

export const sandboxCheckout = configuredSessionApi ? makeSandboxCheckout(configuredSessionApi.request) : null;

export function openSandboxCheckout(launch: CheckoutLaunch) {
  if (launch.gateway === 'stripe') {
    window.location.assign(launch.url);
    return;
  }
  const form = document.createElement('form');
  form.action = launch.action;
  form.method = 'post';
  form.hidden = true;
  for (const name of payHereKeys) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = launch.fields[name];
    form.append(input);
  }
  document.body.append(form);
  try { form.submit(); }
  finally { form.remove(); }
}
