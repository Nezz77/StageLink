import { deepEqual, equal, rejects } from 'node:assert/strict';
import { test } from 'node:test';
import { makeConnectedNotifications, notificationDestination, notificationTitle } from '../src/lib/connectedNotifications.ts';

const sourceId = '10000000-0000-4000-8000-000000000001';
const createdAt = '2026-12-06T08:00:00.000Z';
const { signal } = new AbortController();
const sample = { id: '9223372036854775807', kind: 'booking_request', sourceId, createdAt, readAt: null };
const invalid = { code: 'INVALID_API_RESPONSE' };

test('notification pages honor the exact unread filter and preserve bigint sequence IDs', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({ ...sample, id: String(BigInt(sample.id) - BigInt(i)) }));
  const nextCursor = items.at(-1).id;
  const calls = [];
  const api = makeConnectedNotifications(async (path, options) => {
    calls.push([path, options]);
    return options.query.before ? { items: [{ ...sample, id: '9007199254740993' }], unread: 31, nextCursor: null }
      : { items, unread: 31, nextCursor };
  });
  deepEqual(await api.page(true, undefined, signal), { items, unread: 31, nextCursor });
  equal((await api.page(false, nextCursor, signal)).items[0].id, '9007199254740993');
  deepEqual(calls, [
    ['me/notifications', { query: { filter: 'unread', before: undefined }, signal }],
    ['me/notifications', { query: { filter: 'all', before: nextCursor }, signal }],
  ]);
});

test('notification parsing rejects stale and misordered cursors, unsupported read state, and impossible counts', async () => {
  let response = { items: [sample], unread: 1, nextCursor: null };
  const api = makeConnectedNotifications(async () => response);
  await rejects(api.page(true, sample.id, signal), invalid);
  response = { ...response, items: [sample, sample] };
  await rejects(api.page(false, undefined, signal), invalid);
  response = { items: [sample], unread: 1, nextCursor: sample.id };
  await rejects(api.page(false, undefined, signal), invalid);
  response = { items: [{ ...sample, readAt: createdAt }], unread: 0, nextCursor: null };
  await rejects(api.page(true, undefined, signal), invalid);
  response = { items: [sample], unread: 0, nextCursor: null };
  await rejects(api.page(false, undefined, signal), invalid);
});

test('mark read and bulk read use matched server identities and the signed-in view boundary', async () => {
  let mark = { ...sample, readAt: createdAt };
  const api = makeConnectedNotifications(async (path, options) => {
    equal(options.method, 'PUT');
    equal(options.signal, signal);
    if (path === 'me/notifications/read') {
      deepEqual(options.body, { throughId: sample.id });
      return { marked: 1, unread: 1 };
    }
    equal(path, 'me/notifications/' + sample.id + '/read');
    deepEqual(options.body, {});
    return mark;
  });
  deepEqual(await api.markRead(sample, signal), mark);
  deepEqual(await api.markThrough(sample.id, signal), { marked: 1, unread: 1 });
  mark = { ...mark, id: '10' };
  await rejects(api.markRead(sample, signal), invalid);
  await rejects(api.markThrough('9223372036854775808', signal), invalid);
});

test('known events have safe navigation targets and future kinds stay readable', () => {
  equal(notificationTitle(sample), 'New booking request');
  deepEqual(notificationDestination(sample), { area: 'booking', id: sourceId });
  deepEqual(notificationDestination({ ...sample, kind: 'quotation' }), { area: 'conversation', id: sourceId });
  deepEqual(notificationDestination({ ...sample, kind: 'support' }), { area: 'support', id: sourceId });
  equal(notificationTitle({ ...sample, kind: 'future_event' }), 'StageLink update');
  equal(notificationDestination({ ...sample, kind: 'future_event' }), null);
});
