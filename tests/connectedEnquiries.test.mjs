import { deepEqual, equal, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedEnquiries } from '../src/lib/connectedEnquiries.ts';

const customerId = '00000000-0000-4000-8000-000000000001';
const providerId = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const targetId = '00000000-0000-4000-8000-000000000004';
const requestKey = '00000000-0000-4000-8000-000000000005';
const createdAt = '2026-12-04T10:00:00.000Z';
const thread = { id, customerId, providerId, kind: 'gig', targetId, title: 'Jazz rehearsal', createdAt };
const row = { ...thread, targetKind: thread.kind, targetVersion: 1 };
const firstMessage = { id: '4', authorId: customerId, body: 'Are you available?', createdAt };
const reply = { id: '5', authorId: providerId, body: 'Yes, we are.', createdAt };
const { signal } = new AbortController();
const invalid = { code: 'INVALID_API_RESPONSE' };

test('the enquiry inbox validates membership and restart-safe page cursors', async () => {
  const client = makeConnectedEnquiries(async (path, options) => {
    equal(path, 'me/conversations');
    equal(options.signal, signal);
    return { items: [row], nextCursor: id };
  });
  deepEqual(await client.list(customerId, undefined, signal), { items: [thread], nextCursor: id });
  await rejects(client.list(requestKey, undefined, signal), invalid);
  await rejects(client.list(customerId, id, signal), invalid);
});

test('enquiry history preserves large message IDs and validates authors and order', async () => {
  const older = { ...firstMessage, id: '9007199254740992' };
  const newer = { ...reply, id: '9007199254740993' };
  const valid = makeConnectedEnquiries(async () => ({ items: [newer, older], nextCursor: older.id }));
  deepEqual(await valid.history(thread, undefined, signal), { items: [newer, older], nextCursor: older.id });
  const unordered = makeConnectedEnquiries(async () => ({ items: [older, newer], nextCursor: null }));
  await rejects(unordered.history(thread, undefined, signal), invalid);
  const outsider = makeConnectedEnquiries(async () => ({ items: [{ ...older, authorId: requestKey }], nextCursor: null }));
  await rejects(outsider.history(thread, undefined, signal), invalid);
});

test('opening and replying use the supplied retry key and validate the confirmed recipient and text', async () => {
  const requests = [];
  const client = makeConnectedEnquiries(async (path, options) => {
    requests.push([path, options.method, options.body]);
    return path === 'inquiries' ? { ...row, firstMessage } : reply;
  });
  const target = { kind: 'gig', targetId };
  deepEqual(await client.open(target, customerId, requestKey, ' Are you available? ', signal), thread);
  deepEqual(await client.reply(thread, providerId, requestKey, ' Yes, we are. ', signal), reply);
  deepEqual(requests, [
    ['inquiries', 'POST', { targetKind: 'gig', targetId, requestKey, message: firstMessage.body }],
    ['inquiries/' + id + '/messages', 'POST', { requestKey, message: reply.body }],
  ]);
  await rejects(client.reply(thread, requestKey, requestKey, reply.body, signal), invalid);
  const mismatched = makeConnectedEnquiries(async () => ({ ...reply, body: 'Different text' }));
  await rejects(mismatched.reply(thread, providerId, requestKey, reply.body, signal), invalid);
});
