import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBookingRequests, readRentalSelection, sriLankaTime } from '../src/lib/connectedBookingRequests.ts';

const targetId = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const requestKey = 'b3993ad6-7590-4e45-9fb2-c879df707585';
const accountId = '433c56d0-78f3-4b55-aad1-7975597b6211';
const bookingId = 'ef3f4593-fd12-4b83-9cd9-8a55fe55f3b0';
const startsAt = '2026-12-10T07:30:00.000Z';
const endsAt = '2026-12-10T09:30:00.000Z';
const signal = new AbortController().signal;
const selection = { targetKind: 'rental', targetId, targetVersion: 3, startsAt, endsAt, quantity: 2, rateUnit: 'hour' };
const holds = { totalUnits: 5, reservedUnits: 3, availableUnits: 2 };
const reply = { id: bookingId, customerId: accountId, targetId, startsAt, endsAt, targetKind: 'rental', targetVersion: 3,
  state: 'held', holdExpiresAt: '2026-12-02T07:30:00.000Z' };

test('Sri Lanka time and published rental fields use the current API contract', () => {
  assert.equal(sriLankaTime('2026-12-10T13:00')?.toISOString(), startsAt);
  assert.equal(sriLankaTime('2026-02-31T13:00'), null);
  assert.deepEqual(readRentalSelection({ kind: 'equipment', version: 3, dailyRateMinor: 1500, hourlyRateMinor: 300,
    weeklyRateMinor: null, venueCapacity: null }), { kind: 'equipment', version: 3, venueCapacity: null, rates: [
    { unit: 'hour', amountMinor: 300 }, { unit: 'day', amountMinor: 1500 },
  ] });
});

test('availability is a public GET and booking submission uses the same selection and caller request key', async () => {
  const service = makeBookingRequests(async (path, options) => {
    assert.equal(path, 'listings/' + targetId + '/availability');
    const { targetId: _id, ...query } = selection;
    assert.deepEqual(options, { query: { ...query, addonIds: undefined }, signal });
    return { available: true, stock: holds };
  }, async (path, options) => {
    assert.equal(path, 'bookings');
    assert.deepEqual(options, { method: 'POST', body: { ...selection, requestKey }, signal });
    return reply;
  });
  assert.deepEqual(await service.check(selection, signal), { available: true, stock: holds });
  assert.deepEqual(await service.submit(selection, requestKey, accountId, signal), {
    id: bookingId, state: 'held', holdExpiresAt: reply.holdExpiresAt,
  });
});

test('booking rejects wrong listing metadata, stock and another customer response', async () => {
  const service = makeBookingRequests(async () => ({ available: true, stock: { ...holds, availableUnits: 3 } }),
    async () => ({ ...reply, customerId: requestKey }));
  await assert.rejects(service.check(selection, signal), { code: 'INVALID_API_RESPONSE' });
  await assert.rejects(service.submit(selection, requestKey, accountId, signal), { code: 'INVALID_API_RESPONSE' });
  const gig = makeBookingRequests(async () => ({ id: targetId, currency: 'LKR', version: 3, packages: [] }), () => assert.fail());
  assert.deepEqual(await gig.gig(targetId, signal), { version: 3, packages: [] });
});
