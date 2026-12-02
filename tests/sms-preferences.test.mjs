import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeSmsPreferencesApi, normalizeSmsNumber } from '../src/lib/smsPreferences.ts';
import { ApiError, parseApiOrigin } from '../src/lib/apiTransport.ts';
import { createApiSession } from '../src/lib/apiSession.ts';

const origin = 'https://api.stagelink.example';
const session = { accessToken: 'test.account.signature', csrfToken: 'c'.repeat(43), user: {
  id: '62832adf-1810-4f6d-9e99-9da580224944', email: 'member@stagelink.test', displayName: 'Fixture member',
  emailVerified: true, roles: ['customer'], activeRole: 'customer', createdAt: '2026-11-01T12:00:00.000Z',
} };

async function smsWithRestoredAccount(send) {
  const account = createApiSession(origin, async (url, init) => {
    if (url.pathname === '/api/v1/auth/csrf') {
      assert.equal(init.credentials, 'include');
      return Response.json({ csrfToken: session.csrfToken });
    }
    if (url.pathname === '/api/v1/auth/refresh') {
      assert.equal(init.credentials, 'include');
      assert.equal(new Headers(init.headers).get('X-CSRF-Token'), session.csrfToken);
      return Response.json(session);
    }
    return send(url, init);
  });
  assert.deepEqual(await account.refreshSession(), session);
  return { account, api: makeSmsPreferencesApi(account.request) };
}
const contact = { revision: 7, enabled: true, verified: true, last4: '4567', bookingConsent: true, marketingConsent: true, pending: null };

test('SMS preferences requires a canonical HTTPS staging origin or loopback HTTP', () => {
  assert.equal(parseApiOrigin(origin + '/'), origin);
  assert.equal(parseApiOrigin('http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
  for (const candidate of ['', 'http://api.stagelink.example', 'https://user@api.stagelink.example', origin + '/api/v1', origin + '?a=b']) {
    assert.equal(parseApiOrigin(candidate), null);
  }
});

test('SMS controls use the restored StageLink account and off-only endpoints', async () => {
  const replies = [
    ['me/sms-contact', null, contact],
    ['me/sms-contact/opt-out', { channel: 'marketing' }, { ...contact, marketingConsent: false }],
    ['me/sms-contact/opt-out', { channel: 'booking' }, { ...contact, bookingConsent: false, marketingConsent: false }],
    ['me/sms-contact/opt-out', { channel: 'all' }, { ...contact, bookingConsent: false, marketingConsent: false }],
    ['auth/logout', {}, null],
  ];
  const { account, api } = await smsWithRestoredAccount(async (url, init) => {
    const [path, body, result] = replies.shift();
    assert.equal(url.origin, origin);
    assert.equal(url.pathname, '/api/v1/' + path);
    assert.equal(init.credentials, 'include');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.method, body ? 'POST' : 'GET');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Authorization'), 'Bearer ' + session.accessToken);
    assert.equal(headers.get('X-CSRF-Token'), body ? session.csrfToken : null);
    assert.deepEqual(init.body === undefined ? null : JSON.parse(init.body), body);
    return result === null ? new Response(null, { status: 204 }) : Response.json(result);
  });

  assert.deepEqual(await api.contact(), contact);
  assert.deepEqual(await api.stop('marketing'), { ...contact, marketingConsent: false });
  assert.deepEqual(await api.stop('booking'), { ...contact, bookingConsent: false, marketingConsent: false });
  assert.deepEqual(await api.stop('all'), { ...contact, bookingConsent: false, marketingConsent: false });
  await account.signOut();
  await assert.rejects(api.contact(), { status: 401 });
  assert.equal(replies.length, 0);
});

test('SMS preferences rejects expired sessions and an unconfirmed opt-out', async () => {
  const { account, api: expired } = await smsWithRestoredAccount(async () => new Response(null, { status: 401 }));
  await assert.rejects(expired.contact(), error => error instanceof ApiError && error.status === 401);
  assert.equal(account.snapshot(), null);

  const { api: unchanged } = await smsWithRestoredAccount(async () => Response.json(contact));
  await assert.rejects(unchanged.stop('marketing'), /did not confirm/);
  const { api: unmasked } = await smsWithRestoredAccount(async () => Response.json({ ...contact, last4: '+94771234567' }));
  await assert.rejects(unmasked.contact(), /Unexpected SMS contact/);
});

test('SMS enrollment uses revisioned mutations and preserves the other text preference', async () => {
  assert.equal(normalizeSmsNumber(' 077-123 4567 '), '+94771234567');
  assert.equal(normalizeSmsNumber('+94 77 123 4567'), '+94771234567');
  assert.equal(normalizeSmsNumber('94771234567'), '+94771234567');
  for (const invalid of ['+44771234567', '07123456', '+94771234567 / 0771234567']) assert.equal(normalizeSmsNumber(invalid), null);

  const pending = { id: 'cc570238-c517-41c0-9b6b-3bbd456fe108', last4: '8901', expiresAt: '2026-11-22T08:10:00.000Z', status: 'queued' };
  const requested = { ...contact, revision: 8, pending };
  const confirmed = { ...contact, revision: 9, last4: '8901', bookingConsent: false, marketingConsent: false };
  const enabled = { ...confirmed, revision: 10, marketingConsent: true };
  const removed = { ...confirmed, revision: 11, verified: false, last4: null };
  const replies = [
    ['verification', 'POST', { revision: 7, number: '+94771238901' }, { ...requested, pending: { ...pending, number: '+94771238901' } }],
    ['confirm', 'POST', { challengeId: pending.id, code: '012345' }, confirmed],
    ['consent', 'PUT', { revision: 9, bookingConsent: false, marketingConsent: true }, enabled],
    ['consent', 'PUT', { revision: 10, bookingConsent: true, marketingConsent: true }, { code: 'SMS_REVISION_CONFLICT' }, 409],
    ['revoke', 'POST', { revision: 10 }, removed],
  ];
  const { api } = await smsWithRestoredAccount(async (url, init) => {
    const [action, method, body, result, status] = replies.shift();
    assert.equal(url.pathname, '/api/v1/me/sms-contact/' + action);
    assert.equal(init.method, method);
    assert.equal(init.credentials, 'include');
    assert.equal(new Headers(init.headers).get('X-CSRF-Token'), session.csrfToken);
    assert.deepEqual(JSON.parse(init.body), body);
    return Response.json(result, { status });
  });

  assert.deepEqual(await api.requestCode(contact.revision, '+94771238901'), requested);
  assert.deepEqual(await api.confirmCode(pending.id, '012345'), confirmed);
  assert.deepEqual(await api.enable(confirmed, 'marketing'), enabled);
  await assert.rejects(api.enable(enabled, 'booking'), { status: 409, code: 'SMS_REVISION_CONFLICT' });
  assert.deepEqual(await api.remove(enabled.revision), removed);
  assert.equal(replies.length, 0);
});

test('SMS history reads masked verification and reminder records for the signed-in member', async () => {
  const id = 'cc570238-c517-41c0-9b6b-3bbd456fe108';
  const time = '2026-11-22T08:10:00.000Z';
  const verification = { id, status: 'delivered', last4: '4567', createdAt: time, confirmedAt: null };
  const reminder = { id, status: 'queued', startsAt: time, dueAt: '2026-11-22T06:10:00.000Z', offsetHours: 2 };
  const responses = new Map([
    ['/api/v1/me/sms-verifications', { items: [{ ...verification, lastCode: 'INTERNAL_PROVIDER_STATE', number: '+94771234567' }] }],
    ['/api/v1/me/booking-sms-reminders', { items: [{ ...reminder, bookingId: id, checkedAt: null }] }],
  ]);
  const { api } = await smsWithRestoredAccount(async (url, init) => {
    const headers = new Headers(init.headers);
    assert.equal(init.method, 'GET');
    assert.equal(init.credentials, 'include');
    assert.equal(headers.get('Authorization'), 'Bearer ' + session.accessToken);
    assert.equal(headers.get('X-CSRF-Token'), null);
    assert.equal(init.body, undefined);
    assert.ok(responses.has(url.pathname));
    return Response.json(responses.get(url.pathname));
  });

  assert.deepEqual(await api.history(), { verifications: [verification], reminders: [reminder] });
  responses.set('/api/v1/me/sms-verifications', { items: [{ ...verification, last4: '+94771234567' }] });
  await assert.rejects(api.history(), /Unexpected SMS verification history/);
  responses.set('/api/v1/me/sms-verifications', { items: [] });
  responses.set('/api/v1/me/booking-sms-reminders', { items: [] });
  assert.deepEqual(await api.history(), { verifications: [], reminders: [] });
});
