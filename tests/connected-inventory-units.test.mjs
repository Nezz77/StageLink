import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inventoryDestinations, makeInventoryUnits } from '../src/lib/connectedInventoryUnits.ts';

const listingId = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const id = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const updatedAt = '2026-12-02T08:00:00.000Z';
const dueAt = '2026-12-03T08:30:00.000Z';
const signal = new AbortController().signal;
const available = { id, listingId, serial: 'DXR-001', status: 'available', revision: 1, updatedAt,
  custodyReference: null, dueAt: null, overdue: false };

test('registered serials and custody movements use the listing and saved unit revision', async () => {
  const out = { ...available, status: 'out', revision: 2, custodyReference: 'Pickup 43', dueAt };
  const inspection = { ...available, status: 'inspection', revision: 3 };
  const asked = [
    ['me/inventory-units', { query: { listingId, cursor: undefined }, signal }, { items: [], nextCursor: null }],
    ['me/inventory-units', { method: 'POST', body: { listingId, serial: 'DXR-001' }, signal }, available],
    ['me/inventory-units/' + id, { method: 'PATCH', body: { status: 'out', reason: 'Collected', revision: 1,
      custodyReference: 'Pickup 43', dueAt }, signal }, out],
    ['me/inventory-units/' + id, { method: 'PATCH', body: { status: 'inspection', reason: 'Returned', revision: 2 }, signal }, inspection],
  ];
  const api = makeInventoryUnits(async (path, options) => {
    const [expected, request, response] = asked.shift();
    assert.equal(path, expected);
    assert.deepEqual(options, request);
    return response;
  });
  assert.deepEqual((await api.list(listingId, undefined, signal)).items, []);
  const saved = await api.register(listingId, ' dxr-001 ', signal);
  const checkedOut = await api.move(saved, { status: 'out', reason: ' Collected ', custodyReference: ' Pickup 43 ', dueAt }, signal);
  assert.deepEqual(inventoryDestinations(checkedOut.status, false), ['inspection']);
  assert.equal(inventoryDestinations(saved.status, false).includes('out'), false);
  assert.deepEqual(await api.move(checkedOut, { status: 'inspection', reason: 'Returned' }, signal), inspection);
  assert.equal(asked.length, 0);
});

test('history preserves large event IDs and rejects repeated cursors and unrelated records', async () => {
  const row = { id: '9007199254740993', unitId: id, revision: 3, fromStatus: 'out', toStatus: 'inspection',
    reason: 'Returned', custodyReference: 'Pickup 43', dueAt, createdAt: updatedAt };
  let page = { items: [row], nextCursor: row.id };
  const api = makeInventoryUnits(async (path, options) => {
    assert.equal(path, 'me/inventory-movements');
    assert.equal(options.query.unitId, id);
    return page;
  });
  assert.equal((await api.history(id, undefined, signal)).nextCursor, row.id);
  await assert.rejects(api.history(id, row.id, signal), { code: 'INVALID_API_RESPONSE' });
  page = { items: [{ ...row, unitId: listingId }], nextCursor: null };
  await assert.rejects(api.history(id, undefined, signal), { code: 'INVALID_API_RESPONSE' });
});
