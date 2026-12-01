import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeReminderOperations, reminderStatuses } from '../src/lib/connectedReminderOperations.ts';

const id = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const bookingId = 'b3993ad6-7590-4e45-9fb2-c879df707585';
const startsAt = '2026-12-03T08:00:00.000Z';
const dueAt = '2026-12-02T08:00:00.000Z';
const signal = new AbortController().signal;
const base = { id, bookingId, offsetHours: 24, startsAt, dueAt, lastCode: null };
const reason = 'Event time confirmed by operations.';
const email = { ...base, status: 'failed', attempts: 1 };
const sms = { ...base, status: 'queued', canCancel: true, cancellation: null };
const counts = channel => Object.fromEntries(reminderStatuses(channel).map((status, index) => [status, index]));
const page = (channel, item) => ({
  items: [item], nextCursor: null, enabled: false, counts: counts(channel), ...(channel === 'sms' ? { hourlyLimit: 300 } : {}),
});

test('administrator queue uses channel-specific statuses, filters and counts', async () => {
  const operations = makeReminderOperations(async (path, options) => {
    assert.equal(path, 'admin/sms-reminders');
    assert.deepEqual(options, { query: { status: 'queued', offsetHours: 24, cursor: undefined }, signal });
    return page('sms', sms);
  });
  const snapshot = await operations.list('sms', { status: 'queued', offsetHours: 24 }, undefined, signal);
  assert.equal(snapshot.hourlyLimit, 300);
  assert.equal(snapshot.enabled, false);
  assert.equal(snapshot.items[0].canCancel, true);
  assert.equal(snapshot.items[0].canRetry, false);
  assert.equal(snapshot.counts.find(entry => entry.status === 'delivered').count, 3);
  assert.equal(reminderStatuses('email').includes('delivered'), false);
});

test('queue retries failed email and cancels queued SMS with an audited explanation', async () => {
  const calls = [];
  const operations = makeReminderOperations(async (path, options) => {
    if (!options.method) return path === 'admin/reminders' ? page('email', email) : page('sms', sms);
    calls.push([path, options.method, options.body]);
    if (path.endsWith('/retry')) return { ...email, status: 'queued' };
    return { ...sms, status: 'cancelled', canCancel: false, cancellation: { reason, createdAt: dueAt } };
  });
  const [failed] = (await operations.list('email', { status: '', offsetHours: '' }, undefined, signal)).items;
  const [queued] = (await operations.list('sms', { status: 'queued', offsetHours: 24 }, undefined, signal)).items;
  await assert.rejects(operations.change('sms', queued, 'retry', reason, signal), { code: 'INVALID_API_RESPONSE' });
  await assert.rejects(operations.change('sms', queued, 'cancel', 'short', signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal((await operations.change('email', failed, 'retry', '  ' + reason + '  ', signal)).status, 'queued');
  assert.deepEqual((await operations.change('sms', queued, 'cancel', reason, signal)).cancellation, { reason, createdAt: dueAt });
  assert.deepEqual(calls, [
    ['admin/reminders/' + id + '/retry', 'POST', { reason }],
    ['admin/sms-reminders/' + id + '/cancel', 'POST', { reason }],
  ]);
});

test('malformed reminder counts and conflicting cancellation availability are rejected', async () => {
  for (const snapshot of [
    { ...page('sms', sms), counts: { ...counts('sms'), failed: -2 } },
    page('sms', { ...sms, status: 'sending' }),
    { ...page('sms', sms), nextCursor: bookingId },
  ]) {
    const operations = makeReminderOperations(async () => snapshot);
    await assert.rejects(operations.list('sms', { status: '', offsetHours: '' }, undefined, signal), { code: 'INVALID_API_RESPONSE' });
  }
});
