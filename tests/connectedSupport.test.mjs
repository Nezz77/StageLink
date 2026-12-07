import { deepEqual, equal, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedSupport } from '../src/lib/connectedSupport.ts';

const id = '00000000-0000-4000-8000-000000000001';
const actor = '00000000-0000-4000-8000-000000000002';
const key = '00000000-0000-4000-8000-000000000003';
const createdAt = '2026-12-04T09:00:00Z';
const { signal } = new AbortController();
const reply = { id: '42', staff: true, body: 'Your document is ready again.', createdAt, kind: 'reply' };
const note = { ...reply, id: '41', kind: 'note' };
const invalid = { code: 'INVALID_API_RESPONSE' };

test('support routes use separate public replies and private notes', async () => {
  const calls = [];
  const client = makeConnectedSupport(async (path, options) => {
    calls.push([path, options.body]);
    return path.endsWith('/notes') ? note : reply;
  });
  deepEqual(await client.send(id, true, 'reply', key, ' ' + reply.body, signal), reply);
  deepEqual(await client.send(id, true, 'note', key, note.body, signal), note);
  await rejects(client.send(id, false, 'note', key, note.body, signal), invalid);
  deepEqual(calls, [
    ['admin/cases/' + id + '/replies', { requestKey: key, body: reply.body }],
    ['admin/cases/' + id + '/notes', { requestKey: key, body: note.body }],
  ]);
});

test('member support history rejects private entries and mismatched cursors', async () => {
  const client = makeConnectedSupport(async () => ({ items: [note], nextCursor: null }));
  await rejects(client.history(id, false, undefined, signal), invalid);
  const badCursor = makeConnectedSupport(async () => ({ items: [reply], nextCursor: note.id }));
  await rejects(badCursor.history(id, true, undefined, signal), invalid);
});

test('staff cases update the exact reviewed revision and preserve the case owner', async () => {
  const record = { id, subject: 'Support example', body: 'The confirmation is missing in this test case.',
    bookingId: null, status: 'open', revision: 4, createdAt, assetIds: [], ownerId: actor, assigneeId: null };
  const client = makeConnectedSupport(async (path, options) => {
    if (path === 'admin/cases') return { items: [record], nextCursor: null };
    equal(path, 'admin/cases/' + id + '/status');
    equal(options.body.expectedRevision, 4);
    return { ...record, status: 'resolved', revision: 5 };
  });
  const item = (await client.list(true, 'open', undefined, signal)).items[0];
  const updated = await client.change(item, { status: 'resolved' }, 'The member confirmed a resolution.', signal);
  equal(updated.revision, 5);
  equal(updated.staff.ownerId, actor);
});

test('staff case detail uses its authorized endpoint and preserves the revision and assignee', async () => {
  let result = { id, subject: 'Synthetic support request', body: 'Please review this booking issue.', bookingId: null,
    status: 'resolved', revision: 3, createdAt, assetIds: [], ownerId: key, assigneeId: actor };
  const client = makeConnectedSupport(async (path, options) => {
    equal(path, 'admin/cases/' + id);
    deepEqual(options, { signal });
    return result;
  });
  const detail = await client.detail(id, signal, true);
  equal(detail.revision, 3);
  equal(detail.staff.assigneeId, actor);

  result = { ...result, id: key };
  await rejects(client.detail(id, signal, true), invalid);
});
