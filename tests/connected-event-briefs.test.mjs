import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiSession } from '../src/lib/apiSession.ts';
import { ApiError } from '../src/lib/apiTransport.ts';
import { makeConnectedEventBriefs } from '../src/lib/connectedEventBriefs.ts';

const uuid = (tail) => '10000000-0000-4000-8000-' + String(tail).padStart(12, '0');
const id = uuid(1);
const requestKey = uuid(2);
const runId = uuid(3);
const createdAt = '2026-12-07T06:30:00.000Z';
const { signal } = new AbortController();
const invalid = { code: 'INVALID_API_RESPONSE' };
const input = {
  title: 'Community evening', description: 'Live acoustic music and lighting for a private event.',
  eventDate: '2027-01-12', city: 'Colombo', budgetMinor: 1_250_000,
  requirements: [
    { category: 'artist', description: 'Acoustic duo', quantity: 1 },
    { category: 'equipment', description: 'Spotlights', quantity: 2 },
  ],
  location: { latitude: 6.9271, longitude: 79.8612, radiusKm: 25 },
};
const brief = { ...input, id, revision: 1, currency: 'LKR', createdAt, updatedAt: createdAt };
const item = { gigId: uuid(4), version: 2, score: 83.5, priceMinor: 850_000, city: 'Colombo',
  rating: null, reviewCount: 0, currentVersion: true };
const run = { id: runId, briefId: id, briefRevision: 2, weightsRevision: 3, method: 'weighted_catalog_v1',
  currency: 'LKR', createdAt, items: [item] };

test('private brief CRUD uses the authenticated session, writable fields, and exact revisions', async (t) => {
  const accessToken = 'fixture.access.signature';
  const csrfToken = 'a'.repeat(43);
  const user = { id: uuid(5), email: 'fixture@stagelink.test', displayName: 'Fixture customer',
    roles: ['customer'], activeRole: 'customer', emailVerified: true, createdAt };
  const { location: _location, ...withoutLocation } = brief;
  const updated = { ...withoutLocation, title: 'Updated community evening', revision: 2 };
  const calls = [];
  const session = createApiSession('https://api.example.test', async (url, options) => {
    if (url.pathname === '/api/v1/auth/login') return Response.json({ accessToken, csrfToken, user });
    assert.equal(url.origin, 'https://api.example.test');
    assert.equal(url.search, '');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers.get('Authorization'), 'Bearer ' + accessToken);
    const body = options.body === undefined ? null : JSON.parse(options.body);
    if (options.method !== 'GET') assert.equal(options.headers.get('X-CSRF-Token'), csrfToken);
    calls.push([options.method, url.pathname, body]);
    if (options.method === 'PATCH') return Response.json(updated);
    if (options.method === 'DELETE') return Response.json({ deleted: true });
    return Response.json({ ...brief, ownerId: user.id });
  });
  t.after(() => session.dispose());
  const api = makeConnectedEventBriefs(session.request);
  await assert.rejects(api.get(id, signal), { status: 401, code: 'UNAUTHORIZED' });
  assert.equal(calls.length, 0);
  await session.signIn(user.email, 'Disposable fixture password');
  assert.deepEqual(await api.create({ ...input, ownerId: user.id, currency: 'USD' }, signal), brief);
  assert.deepEqual(await api.get(id, signal), brief);
  assert.deepEqual(await api.update(id, brief.revision, { title: updated.title, location: null }, signal), updated);
  await api.remove(id, updated.revision, signal);
  assert.deepEqual(calls, [
    ['POST', '/api/v1/event-posts', { ...input, currency: 'LKR' }],
    ['GET', '/api/v1/event-posts/' + id, null],
    ['PATCH', '/api/v1/event-posts/' + id, { title: updated.title, location: null, revision: 1 }],
    ['DELETE', '/api/v1/event-posts/' + id, { revision: 2 }],
  ]);
});

test('event brief pages preserve cursor order and reject duplicates or unavailable result shapes', async () => {
  const items = Array.from({ length: 30 }, (_, index) => ({ ...brief, id: uuid(index + 1) }));
  const nextCursor = items.at(-1).id;
  const calls = [];
  let page = { items, nextCursor };
  const api = makeConnectedEventBriefs(async (path, options) => { calls.push([path, options]); return page; });
  assert.deepEqual(await api.list(undefined, signal), { items, nextCursor });
  page = { items: [{ ...brief, id: uuid(31) }], nextCursor: null };
  assert.deepEqual(await api.list(nextCursor, signal), page);
  assert.deepEqual(calls, [
    ['me/event-posts', { query: { cursor: undefined }, signal }],
    ['me/event-posts', { query: { cursor: nextCursor }, signal }],
  ]);
  page = { items, nextCursor: uuid(29) };
  await assert.rejects(api.list(undefined, signal), invalid);
  page = { items: [brief, brief], nextCursor: null };
  await assert.rejects(api.list(undefined, signal), invalid);
  page = { items: [brief], nextCursor: null };
  await assert.rejects(api.list(nextCursor, signal), invalid);
  page = { items: [{ ...brief, eventDate: '2027-02-30' }], nextCursor: null };
  await assert.rejects(api.list(), invalid);
});

test('event briefs read, save and explicitly clear optional event type and local start time', async () => {
  let response = { ...brief, eventType: 'Community concert', eventTime: '18:30' };
  const sent = [];
  const api = makeConnectedEventBriefs(async (_path, options) => { sent.push(options.body); return response; });
  const created = await api.create({ ...input, eventType: response.eventType, eventTime: response.eventTime });
  assert.equal(created.eventType, 'Community concert');
  assert.equal(created.eventTime, '18:30');
  assert.equal(sent[0].eventType, 'Community concert');
  assert.equal(sent[0].eventTime, '18:30');
  response = { ...response, revision: 2, eventTime: null };
  assert.deepEqual(await api.update(id, 1, { eventTime: null }), response);
  assert.equal(sent[1].eventTime, null);
  assert.equal('eventType' in sent[1], false);
  response = { ...brief, eventTime: '24:00' };
  await assert.rejects(api.get(id), invalid);
});

test('brief mutations propagate server validation and reject mismatched response identities and revisions', async () => {
  const stale = new ApiError(409, 'REVISION_CONFLICT', 'Reload the event brief before changing it.');
  const invalidInput = new ApiError(400, 'INVALID_EVENT_BRIEF', 'Check the event date, LKR budget, and requirements.');
  let response = brief;
  let failure = stale;
  const calls = [];
  const api = makeConnectedEventBriefs(async (path, options) => {
    calls.push([path, options]);
    if (failure) throw failure;
    return response;
  });
  await assert.rejects(api.update(id, 1, { title: 'New title' }), (error) => error === stale);
  await assert.rejects(api.remove(id, 1), (error) => error === stale);
  failure = invalidInput;
  await assert.rejects(api.create({ ...input, budgetMinor: 0 }), (error) => error === invalidInput);
  assert.equal(calls.at(-1)[1].body.budgetMinor, 0);
  failure = null;
  await assert.rejects(api.update(id, 1, { title: 'New title' }), invalid);
  response = { ...brief, id: uuid(201) };
  await assert.rejects(api.get(id), invalid);
  await assert.rejects(api.remove(id, 1), invalid);
  const count = calls.length;
  await assert.rejects(api.get('../private'), { code: 'INVALID_EVENT_BRIEF' });
  await assert.rejects(api.update(id, 0, {}), { code: 'INVALID_EVENT_BRIEF' });
  assert.equal(calls.length, count);
});

test('weighted discovery preserves the recommendation request key, safe request body, and listing freshness', async () => {
  const calls = [];
  const failure = new ApiError(0, 'API_UNAVAILABLE', 'StageLink could not be reached. Try again.');
  let stored = run;
  const api = makeConnectedEventBriefs(async (path, options) => {
    calls.push([path, options]);
    if (calls.length === 1) throw failure;
    return stored;
  });
  await assert.rejects(api.recommend(id, 2, requestKey, ['Acoustic'], signal), (error) => error === failure);
  assert.deepEqual(await api.recommend(id, 2, requestKey, ['Acoustic'], signal), run);
  const expected = ['event-posts/' + id + '/recommendations',
    { method: 'POST', body: { requestKey, expectedRevision: 2, useSemantic: false, genres: ['Acoustic'] }, signal }];
  assert.deepEqual(calls, [expected, expected]);
  stored = { ...run, items: [{ ...item, currentVersion: false }] };
  assert.deepEqual(await api.recommendation(runId, signal), stored);
  assert.deepEqual(calls.at(-1), ['recommendations/' + runId, { signal }]);
  stored = { ...run, items: [] };
  assert.deepEqual(await api.recommend(id, 2, requestKey), stored);
});

test('recommendations reject changed run provenance, unsupported ranking, and duplicate listings', async () => {
  let response = { ...run, briefRevision: 3 };
  const api = makeConnectedEventBriefs(async () => response);
  await assert.rejects(api.recommend(id, 2, requestKey), invalid);
  response = { ...run, briefId: uuid(100) };
  await assert.rejects(api.recommend(id, 2, requestKey), invalid);
  response = { ...run, id: uuid(101) };
  await assert.rejects(api.recommendation(runId), invalid);
  response = { ...run, method: 'semantic_hybrid_v1' };
  await assert.rejects(api.recommendation(runId), invalid);
  response = { ...run, items: [item, item] };
  await assert.rejects(api.recommendation(runId), invalid);
  response = { ...run, items: [{ ...item, currentVersion: 'false' }] };
  await assert.rejects(api.recommendation(runId), invalid);
});

test('rental estimates extend weighted artist results and preserve version and matching details', async () => {
  const rental = {
    listingId: uuid(51), version: 4, currentVersion: true, kind: 'bundle', title: 'Event spotlight package',
    score: 90.2, priceMinor: 120_000, quantity: 2, matchedRequirements: 1, city: 'Colombo', rating: 4.7, reviewCount: 3,
  };
  let response = run;
  const api = makeConnectedEventBriefs(async () => response);
  assert.deepEqual(await api.recommendation(runId, signal), run, 'The prior API response remains supported.');
  response = { ...run, rentalItems: [rental] };
  assert.deepEqual(await api.recommend(id, 2, requestKey), response);
  response = { ...run, rentalItems: [{ ...rental, currentVersion: false }] };
  assert.deepEqual(await api.recommendation(runId), response);
  response = { ...run, rentalItems: [] };
  assert.deepEqual(await api.recommendation(runId), response);

  for (const rentalItems of [
    null, [rental, { ...rental, version: 5 }], [rental, rental, rental, rental],
    [{ ...rental, listingId: '../catalog' }], [{ ...rental, kind: 'venue' }],
    [{ ...rental, currentVersion: 'false' }], [{ ...rental, quantity: 0 }],
    [{ ...rental, priceMinor: 1.5 }], [{ ...rental, matchedRequirements: 26 }],
  ]) {
    response = { ...run, rentalItems };
    await assert.rejects(api.recommendation(runId), invalid);
  }
});

test('recommendation capability discovery uses the authenticated client and hides missing providers', async () => {
  const calls = [];
  let reply = { semanticProvider: 'gemini' };
  const api = makeConnectedEventBriefs(async (path, options) => {
    calls.push([path, options]);
    if (reply instanceof Error) throw reply;
    return reply;
  });
  assert.equal(await api.recommendationProvider(signal), 'gemini');
  assert.deepEqual(calls, [['recommendations/capabilities', { signal }]]);
  reply = { semanticProvider: 'openai' };
  assert.equal(await api.recommendationProvider(), 'openai');

  for (const unavailable of [
    { semanticProvider: null }, {}, null, { semanticProvider: 'new-provider' },
    new ApiError(404, 'NOT_FOUND', 'The capability is not available.'),
    new ApiError(0, 'API_UNAVAILABLE', 'StageLink could not be reached.'),
  ]) {
    reply = unavailable;
    assert.equal(await api.recommendationProvider(), null);
  }
});

test('explicit provider consent requests semantic ranking and accepts a weighted fallback', async () => {
  const calls = [];
  let response = run;
  const api = makeConnectedEventBriefs(async (path, options) => {
    calls.push([path, options]);
    return response;
  });
  assert.deepEqual(await api.recommend(id, 2, requestKey, ['Acoustic'], signal, 'gemini'), run);
  assert.deepEqual(calls, [['event-posts/' + id + '/recommendations', {
    method: 'POST', body: {
      expectedRevision: 2, requestKey, genres: ['Acoustic'], useSemantic: true, semanticProvider: 'gemini',
    }, signal,
  }]]);
  await assert.rejects(api.recommend(id, 2, requestKey, [], signal, 'unconfirmed'), { code: 'INVALID_EVENT_BRIEF' });
  assert.equal(calls.length, 1);

  const provenance = { model: 'gemini-embedding-2', listingInputVersion: 'published_gig_v1',
    briefInputVersion: 'brief_title_description_v1', semanticWeight: 30 };
  response = { ...run, method: 'semantic_hybrid_v1', semantic: { ...provenance, internal: 'omit' } };
  const expected = { ...run, method: 'semantic_hybrid_v1', semantic: provenance };
  assert.deepEqual(await api.recommend(id, 2, requestKey, ['Acoustic'], signal, 'gemini'), expected);
  assert.deepEqual(await api.recommendation(runId), expected);
  await assert.rejects(api.recommend(id, 2, requestKey), invalid, 'Weighted requests cannot accept unsolicited AI ranking.');

  response = { ...run, semantic: provenance };
  await assert.rejects(api.recommendation(runId), invalid, 'Weighted results cannot claim AI provenance.');
  response = { ...expected, semantic: { ...provenance, semanticWeight: 120 } };
  await assert.rejects(api.recommendation(runId), invalid);
});
