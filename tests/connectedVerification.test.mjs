import { deepEqual, equal, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedVerification } from '../src/lib/connectedVerification.ts';

const fixtureId = number => '00000000-0000-4000-8000-' + String(number).padStart(12, '0');
const createdAt = '2026-12-04T09:00:00.000Z';
const documents = [
  { assetId: fixtureId(4), filename: 'example.pdf', mime: 'application/pdf' },
  { assetId: fixtureId(5), filename: 'example.png', mime: 'image/png' },
];
const pending = { id: fixtureId(1), providerId: fixtureId(2), kind: 'artist', status: 'pending', version: 1,
  subject: 'Synthetic verification', body: 'A document review using only disposable examples.', createdAt, decidedAt: null, reason: null, documents };
const invalid = { code: 'INVALID_API_RESPONSE' };
const { signal } = new AbortController();

test('provider verification history and staff queues enforce membership and status', async () => {
  const client = makeConnectedVerification(async (path, options) => {
    equal(path, options.query.status ? 'admin/verification-cases' : 'me/verification');
    return { items: [pending], nextCursor: pending.id };
  });
  deepEqual((await client.list({ accountId: pending.providerId }, undefined, signal)).items, [pending]);
  await rejects(client.list({ accountId: fixtureId(9) }, undefined, signal), invalid);
  await rejects(client.list({ status: 'approved' }, undefined, signal), invalid);
  await rejects(client.list({ status: 'pending' }, pending.id, signal), invalid);
});

test('verification submissions require distinct evidence and preserve its order and retry key', async () => {
  const requestKey = fixtureId(3), assetIds = documents.map(file => file.assetId);
  const input = { subject: pending.subject, body: pending.body, assetIds };
  const client = makeConnectedVerification(async (path, options) => {
    equal(path, 'verification-cases');
    deepEqual(options.body, { ...input, kind: 'artist', requestKey });
    return pending;
  });
  deepEqual(await client.submit(pending.providerId, 'artist', requestKey, input, signal), pending);
  await rejects(client.submit(pending.providerId, 'artist', requestKey, { ...input, assetIds: [assetIds[0], assetIds[0]] }, signal), invalid);
});

test('a staff review validates the case, reviewed evidence and reason', async () => {
  const reason = 'The synthetic verification examples were reviewed.';
  const approved = { ...pending, status: 'approved', decidedAt: createdAt, reason };
  const client = makeConnectedVerification(async (path, options) => {
    equal(path, 'admin/verification-cases/' + pending.id + '/decisions');
    deepEqual(options.body, { status: 'approved', reason, documentsReviewed: true });
    return approved;
  });
  deepEqual(await client.decide(pending, 'approved', reason, signal), approved);
  const swapped = makeConnectedVerification(async () => ({ ...approved, documents: [...documents].reverse() }));
  await rejects(swapped.decide(pending, 'approved', reason, signal), invalid);
});
