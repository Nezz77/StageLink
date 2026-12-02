import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedRentals } from '../src/lib/connectedRentals.ts';

const signal = new AbortController().signal;
const id = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const job = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const key = 'a0f7d37c-d80b-458d-a2af-fc920ecf991f';
const sourceId = 'fb3b8dde-13ad-4569-89ba-29f61fbe5840';
const details = {
  title: 'Yamaha DXR15', category: 'Sound', description: 'Powered speaker with stand and signal cable.',
  dailyRateMinor: 750000, hourlyRateMinor: null, weeklyRateMinor: null, stockQuantity: 2, venueCapacity: null,
  specs: { specWattage: '1100', packageInclusions: 'Stand and signal cable' }, bundleItems: [],
};
const draft = { ...details, id, kind: 'equipment', status: 'draft', version: 1, revision: 1,
  currency: 'LKR', publishedVersion: null, depositPolicy: { mode: 'none', currency: 'LKR' } };
const depositPolicy = { mode: 'percentage', currency: 'LKR', basis: 'rental_subtotal', basisPoints: 1500, terms: 'Refund the deposit after the return inspection.' };

test('connected rental edits keep the revised draft and public version separate', async () => {
  const calls = [
    ['me/rentals', { signal }, [draft]],
    ['me/rentals', { method: 'POST', body: { ...details, kind: 'equipment' }, signal }, draft],
    ['me/rentals/' + id + '/deposit-policy', { method: 'PUT', body: { revision: 1, depositPolicy }, signal },
      { ...draft, depositPolicy, revision: 2, version: 2 }],
    ['me/rentals/' + id + '/status', { method: 'POST', body: { revision: 2, action: 'publish' }, signal },
      { ...draft, depositPolicy, status: 'published', revision: 3, version: 2, publishedVersion: 2 }],
    ['me/rentals/' + id, { method: 'PATCH', body: { ...details, stockQuantity: 3, revision: 3 }, signal },
      { ...draft, depositPolicy, status: 'published', revision: 4, version: 4, publishedVersion: 2, stockQuantity: 3 }],
  ];
  const api = makeConnectedRentals(async (path, options) => {
    const [expected, input, response] = calls.shift();
    assert.equal(path, expected);
    assert.deepEqual(options, input);
    return response;
  });
  assert.equal((await api.list(signal))[0].status, 'draft');
  const saved = await api.create('equipment', details, signal);
  const policy = await api.setDeposit(saved, depositPolicy, signal);
  assert.equal(policy.publishedVersion, null);
  const live = await api.transition(policy, 'publish', signal);
  assert.equal(live.publishedVersion, live.version);
  const edit = await api.save(live, { ...details, stockQuantity: 3 }, signal);
  assert.equal(edit.publishedVersion, 2);
  assert.equal(edit.version, 4);
  assert.equal(calls.length, 0);
});

test('equipment lookup shows sourced facts and rechecks a withdrawn reference', async () => {
  const approvedSource = { id: sourceId, url: 'https://manufacturer.example/speaker.pdf',
    title: 'DXR Series Owner’s Manual', locator: 'Specifications', approvedAt: '2026-12-01T08:00:00Z' };
  const suggestion = { match: 'matched', model: 'DXR15', manufacturer: 'Yamaha', specs: { specWattage: '1100' }, source: approvedSource };
  const fixture = { id: job, kind: 'equipment-specs', status: 'succeeded', suggestion };
  let saved = { ...fixture, suggestion: { ...suggestion, match: 'withdrawn', specs: {} } };
  const api = makeConnectedRentals(async (path, options) => {
    if (path === 'ai/generations/equipment-specs') {
      assert.deepEqual(options, { method: 'POST', body: { requestKey: key, model: 'DXR15', manufacturer: 'Yamaha' }, signal });
      return fixture;
    }
    assert.equal(path, 'ai/generations/' + job);
    assert.deepEqual(options, { signal });
    return saved;
  });
  const result = await api.equipment(' DXR15 ', ' Yamaha ', key, signal);
  assert.equal(result.specs.specWattage, '1100');
  assert.equal(result.source.url, approvedSource.url);
  const withdrawn = await api.savedReference(job, signal);
  assert.equal(withdrawn.match, 'withdrawn');
  assert.deepEqual(withdrawn.specs, {});
  saved = { ...fixture, suggestion: { ...suggestion, source: { ...approvedSource, url: 'javascript:alert(1)' } } };
  await assert.rejects(api.savedReference(job, signal), { code: 'INVALID_API_RESPONSE' });
});
