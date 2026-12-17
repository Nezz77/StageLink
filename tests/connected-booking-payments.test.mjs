import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from '../src/lib/apiTransport.ts';
import { checkoutReturnOrder, makeBookingPayments, makePaymentOrderOptions, makeSandboxCheckout } from '../src/lib/connectedBookingPayments.ts';

const bookingId = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const advance = { id: 'b3993ad6-7590-4e45-9fb2-c879df707585', bookingId, purpose: 'advance', amountMinor: 3_000_000, currency: 'LKR', status: 'pending' };
const deposit = { ...advance, id: '433c56d0-78f3-4b55-aad1-7975597b6211', purpose: 'deposit', status: 'paid' };
const orderPath = 'bookings/' + bookingId + '/payment-orders';
const optionsPath = 'payment-orders/' + advance.id + '/checkout-options';
const checkedAt = '2026-12-01T08:00:00.000Z';
const expiresAt = '2026-12-01T08:15:00.000Z';
const options = { checkedAt, selectedGateway: 'payhere', gateways: [
  { gateway: 'stripe', available: false, attemptExpiresAt: null, unavailableReasons: ['CHECKOUT_GATEWAY_SELECTED'] },
  { gateway: 'payhere', available: true, attemptExpiresAt: expiresAt, unavailableReasons: [] },
] };

test('booking payments read checkout options only for open orders and retain the selected provider', async () => {
  const signal = new AbortController().signal;
  const requests = [];
  const load = makeBookingPayments(async (path, request) => {
    assert.equal(request.signal, signal);
    assert.equal(request.method, undefined);
    requests.push(path);
    return path === orderPath ? { items: [advance, deposit] } : options;
  });
  const rows = await load(bookingId, signal);
  assert.deepEqual(requests, [orderPath, optionsPath]);
  assert.equal(rows[0].amountMinor, 3_000_000);
  assert.deepEqual(rows[0].options, { selectedGateway: 'payhere', gateways: [
    { gateway: 'stripe', available: false, expiresAt: null, reasons: ['CHECKOUT_GATEWAY_SELECTED'] },
    { gateway: 'payhere', available: true, expiresAt, reasons: [] },
  ] });
  assert.equal(rows[1].status, 'paid');
  assert.equal(rows[1].options, null);
});

test('malformed checkout metadata leaves the order visible with no availability claim', async () => {
  const load = makeBookingPayments(async path => path === orderPath ? { items: [advance] } : {
    ...options, gateways: [{ ...options.gateways[0], available: true }, options.gateways[1]],
  });
  const [order] = await load(bookingId, new AbortController().signal);
  assert.equal(order.status, 'pending');
  assert.equal(order.options, null);
});

test('payments reject amounts for an unrelated booking and keep empty orders distinct', async () => {
  const signal = new AbortController().signal;
  const load = makeBookingPayments(async () => ({ items: [{ ...advance, bookingId: deposit.id }] }));
  await assert.rejects(load(bookingId, signal), { code: 'INVALID_API_RESPONSE' });
  assert.deepEqual(await makeBookingPayments(async () => ({ items: [] }))(bookingId, signal), []);
});

const origin = 'https://stagelink.example';
const redirect = origin + '/?paymentOrder=' + advance.id;
const signal = new AbortController().signal;
const billing = { firstName: 'Demo', lastName: 'Member', phone: '+94112345678', address: '30 Test Road', city: 'Colombo', country: 'Sri Lanka' };
const stripeSession = { url: 'https://checkout.stripe.com/c/pay/cs_test_Example123#stage', expiresAt };
const payHereSession = { method: 'POST', action: 'https://sandbox.payhere.lk/pay/checkout', expiresAt, fields: {
  merchant_id: '123456', order_id: deposit.id, amount: '30000.00', currency: 'LKR', hash: 'A'.repeat(32), items: 'StageLink booking payment',
  return_url: redirect, cancel_url: redirect, notify_url: 'https://api.stagelink.example/api/v1/payments/webhooks/payhere',
  first_name: billing.firstName, last_name: billing.lastName, email: 'demo@example.test', phone: billing.phone,
  address: billing.address, city: billing.city, country: billing.country,
} };
const launchOrder = gateway => ({ ...advance, options: { selectedGateway: gateway,
  gateways: [{ gateway, available: true, reasons: [], expiresAt }] } });

test('sandbox checkout uses the payment order endpoint and routes only to a Stripe test session', async () => {
  const gateway = 'stripe';
  const order = launchOrder(gateway);
  const stripe = makeSandboxCheckout(async (path, request) => {
    assert.equal(path, 'payment-orders/' + order.id + '/sessions/stripe');
    assert.deepEqual(request, { method: 'POST', body: {}, signal });
    return stripeSession;
  });
  assert.deepEqual(await stripe.start(order, gateway, undefined, origin, signal), { gateway, url: stripeSession.url });
  const hostedUrl = stripeSession.url.replace('/c/pay/', '/g/pay/');
  const hostedCheckout = makeSandboxCheckout(async () => ({ ...stripeSession, url: hostedUrl }));
  assert.deepEqual(await hostedCheckout.start(order, gateway, undefined, origin, signal), { gateway, url: hostedUrl });
  for (const url of [stripeSession.url.replace('cs_test_', 'cs_live_'),
    hostedUrl.replace('cs_test_', 'cs_live_'),
    hostedUrl.replace('/g/pay/', '/other/pay/'),
    stripeSession.url.replace('checkout.stripe.com', 'checkout.stripe.com.example.test'),
    stripeSession.url.replace('https://', 'https://demo@')]) {
    const checkout = makeSandboxCheckout(async () => ({ ...stripeSession, url }));
    await assert.rejects(checkout.start(order, gateway, undefined, origin, signal), { code: 'INVALID_API_RESPONSE' });
  }
});

test('Stripe currency checkout sends the exact displayed charge, including a locked foreign currency on resume', async () => {
  const order = launchOrder('stripe');
  const lockedCharge = { currency: 'SGD', amountMinor: 12_345 };
  const quote = { options: [lockedCharge], rateUpdatedAt: checkedAt };
  const checkout = makeSandboxCheckout(async (path, request) => {
    if (path.endsWith('/stripe-currency-options')) {
      assert.equal(path, 'payment-orders/' + order.id + '/stripe-currency-options');
      assert.deepEqual(request, { signal });
      return quote;
    }
    assert.deepEqual(request, { method: 'POST', body: lockedCharge, signal });
    return stripeSession;
  });
  const result = await checkout.stripeCurrencies(order, signal);
  assert.deepEqual(result, quote);
  await checkout.start(order, 'stripe', undefined, origin, signal, result.options[0]);
});

test('Stripe currency checkout uses legacy LKR only when the endpoint returns 404', async () => {
  const order = launchOrder('stripe');
  const checkout = makeSandboxCheckout(async () => { throw new ApiError(404, 'NOT_FOUND', 'Missing endpoint'); });
  assert.equal(await checkout.stripeCurrencies(order, signal), null);
  const unavailable = makeSandboxCheckout(async () => { throw new ApiError(503, 'UNAVAILABLE', 'Try again'); });
  await assert.rejects(unavailable.stripeCurrencies(order, signal), { status: 503 });
  for (const options of [
    [{ currency: 'LKR', amountMinor: 1 }],
    [{ currency: 'EUR', amountMinor: 100 }],
    [{ currency: 'USD', amountMinor: 0 }],
    [{ currency: 'SGD', amountMinor: 123 }, { currency: 'SGD', amountMinor: 456 }],
  ]) {
    const malformed = makeSandboxCheckout(async () => ({ options, rateUpdatedAt: checkedAt }));
    await assert.rejects(malformed.stripeCurrencies(order, signal), { code: 'INVALID_API_RESPONSE' });
  }
});

test('PayHere checkout validates the signed sandbox form against the amount and return order', async () => {
  const gateway = 'payhere';
  const order = launchOrder(gateway);
  const payhere = makeSandboxCheckout(async (path, request) => {
    assert.equal(path, 'payment-orders/' + order.id + '/sessions');
    assert.deepEqual(request, { method: 'POST', body: billing, signal });
    return payHereSession;
  });
  assert.deepEqual(await payhere.start(order, gateway, billing, origin, signal), {
    gateway, action: payHereSession.action, fields: payHereSession.fields,
  });
  for (const reply of [
    { ...payHereSession, action: 'https://www.payhere.lk/pay/checkout' },
    { ...payHereSession, fields: { ...payHereSession.fields, amount: '30.00' } },
    { ...payHereSession, fields: { ...payHereSession.fields, return_url: redirect.replace(advance.id, deposit.id) } },
    { ...payHereSession, fields: { ...payHereSession.fields, cancel_url: 'https://example.test' } },
    { ...payHereSession, fields: { ...payHereSession.fields, unknown: 'value' } },
  ]) {
    const checkout = makeSandboxCheckout(async () => reply);
    await assert.rejects(checkout.start(order, gateway, billing, origin, signal), { code: 'INVALID_API_RESPONSE' });
  }
});

test('checkout refuses unavailable, already paid, or conflicting gateways before any mutation', async () => {
  let requests = 0;
  const checkout = makeSandboxCheckout(async () => { requests++; return stripeSession; });
  const order = launchOrder('stripe');
  for (const item of [{ ...order, status: 'paid' }, { ...order, options: { ...order.options, selectedGateway: 'payhere' } },
    { ...order, options: { ...order.options, gateways: [] } }]) {
    await assert.rejects(checkout.start(item, 'stripe', undefined, origin, signal), { code: 'INVALID_API_RESPONSE' });
  }
  assert.equal(requests, 0);
});

test('checkout return only trusts an exact order ID and reads status from the API', async () => {
  assert.equal(checkoutReturnOrder('?paid=true&paymentOrder=' + advance.id), advance.id);
  assert.equal(checkoutReturnOrder('?paymentOrder=' + advance.id + '&paymentOrder=' + deposit.id), null);
  assert.equal(checkoutReturnOrder('?paymentOrder=../admin'), null);
  const checkout = makeSandboxCheckout(async (path, request) => {
    assert.equal(path, 'payment-orders/' + advance.id);
    assert.deepEqual(request, { signal });
    return advance;
  });
  assert.equal((await checkout.status(advance.id, signal)).status, 'pending');
  const unexpected = makeSandboxCheckout(async () => deposit);
  await assert.rejects(unexpected.status(advance.id, signal), { code: 'INVALID_API_RESPONSE' });
});

test('preparing a payment uses the amount computed by StageLink and sends only the purpose', async () => {
  const item = { purpose: 'advance', amountMinor: advance.amountMinor };
  const options = makePaymentOrderOptions(async (path, request) => {
    if (path.endsWith('/payment-order-options')) {
      assert.equal(path, 'bookings/' + bookingId + '/payment-order-options');
      assert.deepEqual(request, { signal });
      return { bookingId, checkedAt, currency: 'LKR', items: [item] };
    }
    assert.equal(path, orderPath);
    assert.deepEqual(request, { method: 'POST', body: { purpose: item.purpose }, signal });
    return advance;
  });
  assert.deepEqual(await options.list(bookingId, signal), [item]);
  const order = await options.create(bookingId, item.purpose, signal);
  assert.equal(order.amountMinor, item.amountMinor);
  assert.equal(order.id, advance.id);
});

test('payment preparation refuses unrelated, nonpositive and duplicate options', async () => {
  const item = { purpose: 'advance', amountMinor: advance.amountMinor };
  const valid = { bookingId, checkedAt, currency: 'LKR', items: [item] };
  for (const response of [
    { ...valid, bookingId: deposit.id }, { ...valid, items: [{ ...item, amountMinor: 0 }] },
    { ...valid, items: [item, item] }, { ...valid, currency: 'USD' },
  ]) {
    const options = makePaymentOrderOptions(async () => response);
    await assert.rejects(options.list(bookingId, signal), { code: 'INVALID_API_RESPONSE' });
  }
  const options = makePaymentOrderOptions(async () => deposit);
  await assert.rejects(options.create(bookingId, 'advance', signal), { code: 'INVALID_API_RESPONSE' });
});

test('embedded checkout accepts only a Stripe test client secret and sends the reviewed amount', async () => {
  const order = launchOrder('stripe');
  const amount = { currency: 'LKR', amountMinor: order.amountMinor };
  const clientSecret = 'cs_test_fixture_secret_example';
  const checkout = makeSandboxCheckout(async (path, request) => {
    assert.equal(path, 'payment-orders/' + order.id + '/sessions/stripe');
    assert.deepEqual(request, { method: 'POST', body: { ...amount, embedded: true }, signal });
    return { clientSecret, expiresAt };
  });
  assert.deepEqual(await checkout.startEmbeddedStripe(order, signal, amount), { clientSecret });

  for (const response of [stripeSession, { clientSecret: clientSecret.replace('cs_test_', 'cs_live_'), expiresAt }]) {
    await assert.rejects(makeSandboxCheckout(async () => response).startEmbeddedStripe(order, signal, amount),
      { code: 'INVALID_API_RESPONSE' });
  }
});
