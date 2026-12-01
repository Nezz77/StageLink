import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBookingPayments } from '../src/lib/connectedBookingPayments.ts';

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
