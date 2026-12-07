import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeDepositClaims } from '../src/lib/connectedDepositClaims.ts';

const id = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const bookingId = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const inspectionId = 'a0f7d37c-d80b-458d-a2af-fc920ecf991f';
const proofId = 'fb3b8dde-13ad-4569-89ba-29f61fbe5840';
const now = '2026-12-02T08:00:00Z';
const signal = new AbortController().signal;
const proposed = {
  id, bookingId, inspectionId, reportRevision: 5, depositMinor: 300000, proposedMinor: 100000, currency: 'LKR',
  createdAt: now, reason: 'Documented damage to the casing.', status: 'awaiting_customer', response: null, responseReason: null,
  deductionMinor: null, refundMinor: null, resolutionReason: null,
};
const pending = { ...proposed, status: 'awaiting_admin', response: 'disputed', responseReason: 'The casing was damaged before pickup.' };
const resolved = { ...pending, status: 'reserved', deductionMinor: 0, refundMinor: 300000, resolutionReason: 'The original condition was confirmed.' };

test('a deposit dispute reaches the admin queue and a full refund divides the original deposit exactly', async () => {
  const called = [];
  const api = makeDepositClaims(async (path, options) => {
    called.push([path, options]);
    if (path === 'damage-claims') return proposed;
    if (path.endsWith('/respond')) return pending;
    if (path.endsWith('/resolve')) return resolved;
    return { items: [pending], nextCursor: null };
  });
  const opened = await api.propose(bookingId, 100000, proposed.reason, signal);
  const agreedForReview = await api.respond(opened, 'disputed', pending.responseReason, signal);
  assert.deepEqual((await api.queue(undefined, signal)).items, [agreedForReview]);
  const result = await api.resolve(agreedForReview, false, resolved.resolutionReason, signal);
  assert.equal(result.status, 'reserved');
  assert.equal(result.refundMinor, 300000);
  assert.deepEqual(called[3], ['admin/damage-claims/' + id + '/resolve', { method: 'POST',
    body: { approveDeduction: false, reason: resolved.resolutionReason }, signal }]);
});

test('return evidence must match the reviewed claim, booking and report revision', async () => {
  let reportRevision = 5;
  const api = makeDepositClaims(async (path, options) => {
    if (path === 'admin/damage-claims') return { items: [pending], nextCursor: null };
    assert.equal(path, 'admin/damage-claims/' + id + '/evidence');
    assert.deepEqual(options, { signal });
    return { claimId: id, bookingId, reportRevision, bookingTitle: 'Equipment rental', submittedAt: now, acknowledgedAt: now, notes: '',
      units: [{ unitId: proofId, serial: 'DXR-001', condition: 'damaged', notes: 'Dented case' }],
      accessories: [{ name: 'Power cable', present: true }], photoIds: [proofId] };
  });
  const [item] = (await api.queue(undefined, signal)).items;
  assert.equal((await api.evidence(item, signal)).units[0].condition, 'damaged');
  reportRevision++;
  await assert.rejects(api.evidence(item, signal), { code: 'INVALID_API_RESPONSE' });
});
