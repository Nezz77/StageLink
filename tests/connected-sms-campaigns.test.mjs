import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campaignScheduleTime, deliveryLabels, makeSmsCampaigns, validCampaignBody } from '../src/lib/connectedSmsCampaigns.ts';

const id = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const path = 'admin/sms-campaigns';
const signal = new AbortController().signal;
const createdAt = '2026-12-02T08:00:00.000Z';
const scheduledFor = '2026-12-03T08:30:00.000Z';
const draft = { id, body: 'Weekend artist showcase', recipientLimit: 20 };
const deliveryCounts = Object.fromEntries(Object.keys(deliveryLabels).map(status => [status, 0]));
const raw = { ...draft, message: 'StageLink: Weekend artist showcase Stop SMS: StageLink > Account > SMS preferences.',
  enabled: true, state: 'draft', recipientCount: 0, createdAt, scheduledFor: null, cancelledAt: null, cancellationReason: null, deliveryCounts };
const audience = { recipientCount: 4, audienceFingerprint: 'a'.repeat(64) };
const reason = 'The showcase has been rescheduled.';

test('valid SMS drafts and Sri Lanka scheduling use the existing provider contract', () => {
  assert.equal(validCampaignBody(draft.body), true);
  assert.equal(validCampaignBody('unexpected 🙂'), false);
  assert.equal(validCampaignBody('a'.repeat(101)), false);
  assert.equal(campaignScheduleTime('2026-12-03T14:00'), scheduledFor);
  assert.equal(campaignScheduleTime('2026-02-30T08:00'), null);
  assert.equal(campaignScheduleTime('2026-12-03T14:00Z'), null);
});

test('campaign operations retain the draft ID and schedule with the reviewed audience', async () => {
  const calls = [];
  const service = makeSmsCampaigns(async (url, options) => {
    calls.push([url, options.method, options.body]);
    if (url.endsWith('/preview')) return { ...audience, recipientLimit: 20 };
    if (url.endsWith('/schedule')) return { ...raw, state: 'scheduled', scheduledFor, recipientCount: 4, deliveryCounts: { ...deliveryCounts, queued: 4 } };
    if (url.endsWith('/cancel')) return { ...raw, state: 'cancelled', scheduledFor, cancelledAt: createdAt, cancellationReason: reason, recipientCount: 4,
      deliveryCounts: { ...deliveryCounts, skipped: 4 } };
    return raw;
  });
  const row = await service.create(draft, signal);
  assert.deepEqual(await service.preview(row, signal), audience);
  const scheduled = await service.schedule(row, audience, scheduledFor, signal);
  assert.equal(scheduled.state, 'scheduled');
  assert.equal((await service.cancel(scheduled, reason, signal)).cancellationReason, reason);
  assert.deepEqual(calls, [
    [path, 'POST', draft], [path + '/' + id + '/preview', 'POST', {}],
    [path + '/' + id + '/schedule', 'POST', { scheduledFor, audienceFingerprint: audience.audienceFingerprint }],
    [path + '/' + id + '/cancel', 'POST', { reason }],
  ]);
});

test('campaigns fail closed for paused delivery, empty audiences, or mismatched delivery counts', async () => {
  let calls = 0;
  const service = makeSmsCampaigns(async () => {
    calls++;
    return { items: [{ ...raw, recipientCount: 1 }], nextCursor: null };
  });
  await assert.rejects(service.schedule({ ...raw, enabled: false }, audience, scheduledFor, signal), { code: 'INVALID_API_RESPONSE' });
  await assert.rejects(service.schedule(raw, { ...audience, recipientCount: 0 }, scheduledFor, signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal(calls, 0);
  await assert.rejects(service.list(undefined, signal), { code: 'INVALID_API_RESPONSE' });
});
