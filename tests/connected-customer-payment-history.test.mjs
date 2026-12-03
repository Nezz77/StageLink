import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeCustomerPaymentHistory } from '../src/lib/connectedCustomerPaymentHistory.ts';

const bookingId = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const otherBooking = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const orderId = 'a0f7d37c-d80b-458d-a2af-fc920ecf991f';
const signal = new AbortController().signal;
const startsAt = '2026-12-03T08:00:00Z';
const invoiceOnly = { bookingId, title: 'DXR15 rental', startsAt, completionReportedAt: null, documentCount: 1, orders: [] };

test('payment history includes invoice-only bookings and paginates without repeating the cursor', async () => {
  const api = makeCustomerPaymentHistory(async (path, { query, signal: usedSignal }) => {
    assert.equal(path, 'me/payment-history');
    assert.equal(usedSignal, signal);
    return { items: [invoiceOnly], nextCursor: query.cursor === undefined ? bookingId : null };
  });
  assert.deepEqual(await api(undefined, signal), { items: [invoiceOnly], nextCursor: bookingId });
  await assert.rejects(api(bookingId, signal), { code: 'INVALID_API_RESPONSE' });
});

test('payment history rejects an order that belongs to a different booking', async () => {
  let parent = bookingId;
  const api = makeCustomerPaymentHistory(async () => ({ items: [{ ...invoiceOnly, orders: [{
    id: orderId, bookingId: parent, purpose: 'deposit', amountMinor: 300000, currency: 'LKR', status: 'paid',
  }] }], nextCursor: null }));
  assert.equal((await api(undefined, signal)).items[0].orders[0].amountMinor, 300000);
  parent = otherBooking;
  await assert.rejects(api(undefined, signal), { code: 'INVALID_API_RESPONSE' });
});
