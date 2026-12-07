import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeAdminPayments, makeProviderEarnings } from '../src/lib/connectedAdminPayments.ts';

const bookingId = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const providerId = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const orderId = 'a0f7d37c-d80b-458d-a2af-fc920ecf991f';
const payoutId = 'fb3b8dde-13ad-4569-89ba-29f61fbe5840';
const eventId = 'a0f7d37c-d80b-458d-a2af-fc920ecf991e';
const checkedAt = '2026-12-02T08:00:00Z';
const signal = new AbortController().signal;
const payout = { id: payoutId, bookingId, providerId, grossMinor: 600000, netMinor: 570000, platformFeeMinor: 30000,
  destinationRevision: 2, status: 'reserved', currency: 'LKR', stripeTransferStatus: null, manualSandboxPayoutStatus: 'awaiting_review' };
const record = { bookingId, providerId, cancelled: false, completionVerified: true, held: false, holdRevision: 0,
  refundStatus: null, payments: [{ id: orderId, purpose: 'advance', status: 'paid', amountMinor: 600000 }],
  payout, deductionPayout: null, arbitrationPayout: null, currency: 'LKR' };

test('administrator payment records validate the booking, payout totals and pagination', async () => {
  let payoutEntry = payout;
  const api = makeAdminPayments(async (path, options) => {
    assert.equal(path, 'admin/payments');
    assert.deepEqual(options, { query: { cursor: undefined }, signal });
    return { items: [{ ...record, payout: payoutEntry }], nextCursor: bookingId };
  });
  const result = await api.list(undefined, signal);
  assert.equal(result.nextCursor, bookingId);
  assert.equal(result.items[0].payout.manualSandboxPayoutStatus, 'awaiting_review');
  assert.equal(result.items[0].payout.netMinor, 570000);
  payoutEntry = { ...payout, netMinor: 570001 };
  await assert.rejects(api.list(undefined, signal), { code: 'INVALID_API_RESPONSE' });
  payoutEntry = { ...payout, bookingId: providerId };
  await assert.rejects(api.list(undefined, signal), { code: 'INVALID_API_RESPONSE' });
});

test('reconciliation preserves unavailable provider evidence and binds audit history to the order', async () => {
  let historyOrderId = orderId;
  const api = makeAdminPayments(async (path, options) => {
    assert.deepEqual(options, { signal });
    if (path === 'admin/payment-orders/' + orderId + '/reconciliation') return {
      orderId, gateway: 'stripe', localStatus: 'paid', localCaptureRecorded: true,
      providerStatus: 'unavailable', assessment: 'inconclusive', checkedAt,
    };
    assert.equal(path, 'admin/payment-orders/' + orderId + '/reconciliation/recoveries');
    return { items: [{ id: eventId, orderId: historyOrderId, actorId: providerId, gateway: 'stripe',
      reason: 'Recorded after successful provider reconciliation.', previousStatus: 'pending', outcome: 'captured',
      journalId: payoutId, createdAt: checkedAt }] };
  });
  const check = await api.inspect(orderId, signal);
  assert.equal(check.localCaptureRecorded, true);
  assert.equal(check.assessment, 'inconclusive');
  assert.equal((await api.history(orderId, signal))[0].journalId, payoutId);
  historyOrderId = providerId;
  await assert.rejects(api.history(orderId, signal), { code: 'INVALID_API_RESPONSE' });
});

test('provider earnings read only the signed-in endpoint and preserve settlement states', async () => {
  const { providerId: _provider, ...earnings } = record;
  let entry = { ...earnings, payout: { ...payout, manualSandboxPayoutStatus: 'reversed' } };
  const list = makeProviderEarnings(async (path, options) => {
    assert.equal(path, 'me/earnings');
    assert.deepEqual(options, { query: { cursor: undefined }, signal });
    return { items: [entry], nextCursor: null };
  });

  const result = await list(providerId, undefined, signal);
  assert.equal(result.items[0].payout.manualSandboxPayoutStatus, 'reversed');
  assert.equal(result.items[0].payout.netMinor, 570000);

  entry = { ...entry, payout: { ...payout, providerId: orderId } };
  await assert.rejects(list(providerId, undefined, signal), { code: 'INVALID_API_RESPONSE' });
});
