import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBookingLifecycle } from '../src/lib/connectedBookingLifecycle.ts';

const booking = {
  id: '6b5a5295-3d44-4e68-8a2d-3eb46db903ae',
  providerId: '0d88160e-6373-4bd1-912b-5711198ad0a8',
  customerId: '645abdff-a740-4f45-be5b-35488da2cc89',
  kind: 'gig',
};
const date = '2026-12-02T16:00:00.000Z';
const signal = new AbortController().signal;
const path = 'bookings/' + booking.id;
const proposed = {
  bookingId: booking.id, id: 'a7948d02-4f66-4ea1-9007-e9794d8ab1d8', currency: 'LKR',
  version: 1, proposedBy: booking.providerId, minutes: 30, amountMinor: 600000, createdAt: date, status: 'pending',
};

test('connected check-in and completion require a matching provider response', async () => {
  const totals = { reportedAt: date, verifiedAt: null, originalMinor: 6000000, overtimeMinor: 600000,
    overtimeMinutes: 30, advanceMinor: 3000000, balanceMinor: 3600000, platformFeeMinor: 300000 };
  const checkIn = { bookingId: booking.id, recordedBy: booking.providerId, recordedAt: date, method: 'manual' };
  let complete = { ...totals, bookingId: booking.id, reportedBy: booking.providerId, currency: 'LKR' };
  const received = [];
  const api = makeBookingLifecycle(async (endpoint, options) => {
    received.push(endpoint);
    assert.deepEqual(options, { method: 'POST', body: { confirmed: true }, signal });
    return endpoint.endsWith('/check-ins') ? checkIn : complete;
  });
  await assert.rejects(api.checkIn(booking, booking.customerId, signal), { code: 'INVALID_API_RESPONSE' });
  await assert.rejects(api.report(booking, booking.customerId, signal), { code: 'INVALID_API_RESPONSE' });
  assert.deepEqual(received, []);
  assert.equal(await api.checkIn(booking, booking.providerId, signal), date);
  assert.deepEqual(await api.report(booking, booking.providerId, signal), totals);
  assert.deepEqual(received, [path + '/check-ins', path + '/completion']);
  complete = { ...complete, balanceMinor: 100 };
  await assert.rejects(api.report(booking, booking.providerId, signal), { code: 'INVALID_API_RESPONSE' });
});

test('connected overtime attaches the retry key and accepts a decision only from the other participant', async () => {
  const key = 'f83eec21-2c8b-42c4-b4de-7ec7c5b6ec22';
  const expected = [
    [path + '/overtime', { query: { beforeVersion: undefined }, signal }, { items: [], nextVersion: null }],
    [path + '/overtime', { method: 'POST', body: { requestKey: key, minutes: 30, amountMinor: 600000 }, signal }, proposed],
    ['overtime/' + proposed.id + '/decisions', { method: 'POST', body: { decision: 'accepted' }, signal },
      { ...proposed, status: 'accepted', decidedBy: booking.customerId, decidedAt: date }],
  ];
  const api = makeBookingLifecycle(async (endpoint, options) => {
    const [next, request, result] = expected.shift();
    assert.equal(endpoint, next);
    assert.deepEqual(options, request);
    return result;
  });
  assert.deepEqual(await api.history(booking, undefined, signal), { items: [], nextVersion: null });
  const proposal = await api.propose(booking, booking.providerId, key, 30, 600000, signal);
  await assert.rejects(api.decide(booking, proposal, booking.providerId, 'accepted', signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal((await api.decide(booking, proposal, booking.customerId, 'accepted', signal)).status, 'accepted');
  assert.equal(expected.length, 0);
});
