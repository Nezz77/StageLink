import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedBookings } from '../src/lib/connectedBookings.ts';

const id = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const customerId = 'b3993ad6-7590-4e45-9fb2-c879df707585';
const providerId = '433c56d0-78f3-4b55-aad1-7975597b6211';
const startsAt = '2026-12-10T07:30:00.000Z';
const endsAt = '2026-12-10T09:30:00.000Z';
const holdExpiresAt = '2026-12-02T07:30:00.000Z';
const signal = new AbortController().signal;
const row = { id, customerId, providerId, startsAt, endsAt, holdExpiresAt, state: 'held', revision: 1, targetKind: 'rental',
  snapshot: { title: 'Yamaha speakers', currency: 'LKR', subtotalMinor: 500_000, quantity: 2 } };

test('the assigned provider decision includes the revision and updates the booking', async () => {
  const savedHold = '2026-12-03T07:00:00.000Z';
  const api = makeConnectedBookings(async (path, options) => {
    if (path === 'me/bookings') return { items: [row], nextCursor: null };
    assert.equal(path, 'bookings/' + id + '/provider-decisions');
    assert.deepEqual(options, { method: 'POST', body: { revision: 1, decision: 'accepted', reason: 'Available for load-in.' }, signal });
    return { ...row, revision: 2, state: 'accepted', holdExpiresAt: savedHold };
  });
  const [request] = (await api.page('held', undefined, signal)).items;
  const updated = await api.decide(request, providerId, 'accepted', ' Available for load-in. ', signal);
  assert.equal(updated.state, 'accepted');
  assert.equal(updated.revision, 2);
  assert.equal(updated.holdExpiresAt, savedHold);
});

test('the booking client rejects another provider and stale decision responses', async () => {
  let writes = 0;
  const api = makeConnectedBookings(async (_path, options) => {
    if (options.method === 'POST') { writes++; return { ...row, state: 'rejected' }; }
    return row;
  });
  const request = await api.detail(id, signal);
  await assert.rejects(api.decide(request, customerId, 'accepted', '', signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal(writes, 0);
  await assert.rejects(api.decide(request, providerId, 'rejected', '', signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal(writes, 1);
});
