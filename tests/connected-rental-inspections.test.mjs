import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiTransport } from '../src/lib/apiTransport.ts';
import { makeRentalInspections } from '../src/lib/connectedRentalInspections.ts';
import { makeInspectionPhotos } from '../src/lib/connectedInspectionPhotos.ts';

const bookingId = 'ea17c762-4257-4a3b-a979-102e7ead7002';
const id = 'fe21063b-2a88-4c97-b4c9-0f7101835415';
const unitId = 'a0f7d37c-d80b-458d-a2af-fc920ecf991f';
const photoId = 'fb3b8dde-13ad-4569-89ba-29f61fbe5840';
const signal = new AbortController().signal;
const manifest = { id, bookingId, units: [{ id: unitId, serial: 'DXR-001', listingId: bookingId }], accessories: ['Power cable'] };
const evidence = { units: [{ unitId, condition: 'good', notes: '' }], accessories: [true], photoIds: [photoId], notes: '' };
const saved = { ...manifest, stage: 'dispatch_draft', revision: 2, draft: evidence, reports: [] };

test('inspection drafts are restricted to the renter and submissions carry the saved revision', async () => {
  let calls = 0;
  const api = makeRentalInspections(async (path, options) => {
    calls++;
    if (path === 'bookings/' + bookingId + '/inspections') return { inspection: saved };
    assert.equal(path, 'inspections/' + id + '/submit');
    assert.deepEqual(options, { method: 'POST', body: { revision: 2, evidence, confirmed: true }, signal });
    return { ...saved, stage: 'dispatch_ack', revision: 3, draft: null, reports: [{
      revision: 3, phase: 'dispatch', evidence, submittedAt: '2026-12-02T08:00:00Z',
      decision: null, decidedAt: null, correctionReason: null,
    }] };
  });
  await assert.rejects(api.read(bookingId, false, signal), { code: 'INVALID_API_RESPONSE' });
  const draft = await api.read(bookingId, true, signal);
  await assert.rejects(api.change(draft, { type: 'submit', evidence: { ...evidence, photoIds: [] } }, signal), { code: 'INVALID_API_RESPONSE' });
  const report = await api.change(draft, { type: 'submit', evidence }, signal);
  assert.equal(report.reports[0].phase, 'dispatch');
  assert.equal(calls, 3);
});

test('image bytes use the private authenticated upload path', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push([path, options]);
    return { id: photoId, filename: 'unit.png', purpose: 'inspection', status: 'pending', reason: null, variants: [] };
  };
  const api = makeInspectionPhotos(request, 'https://stagelink.example');
  const content = new File(['inspection evidence'], 'unit.png', { type: 'image/png' });
  assert.equal(await api.upload(content, signal), photoId);
  assert.match(calls[0][1].body.sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(calls[1], ['assets/' + photoId + '/content', { method: 'PUT', binary: await content.arrayBuffer(), signal }]);
  assert.equal(calls[2][0], 'assets/' + photoId + '/finalize');
  const transport = createApiTransport('https://stagelink.example', async (url, options) => {
    assert.equal(url.pathname, '/api/v1/assets/' + photoId + '/content');
    assert.equal(options.headers.get('content-type'), 'application/octet-stream');
    assert.equal(options.headers.get('x-csrf-token'), 'fixture-csrf');
    assert.deepEqual(options.body, calls[1][1].binary);
    return Response.json({ message: 'Saved' });
  });
  await transport.request(calls[1][0], { ...calls[1][1], csrfToken: 'fixture-csrf' });
  await assert.rejects(transport.request('auth/login', calls[1][1]), /upload endpoint/);
});

test('photo downloads keep bearer capabilities on the matching private media route', async () => {
  let url = '/api/v1/media/content/' + unitId + '?token=early.value.example';
  const api = makeInspectionPhotos(async () => ({ url, expiresIn: 60 }), 'https://stagelink.example', async (url, options) => {
    assert.equal(url.origin, 'https://stagelink.example');
    assert.equal(url.pathname, '/api/v1/media/content/' + photoId);
    assert.equal(options.credentials, 'same-origin');
    return new Response(new Blob(['webp fixture'], { type: 'image/webp' }));
  });
  await assert.rejects(api.image(photoId, signal), { code: 'INVALID_API_RESPONSE' });
  url = '/api/v1/media/content/' + photoId + '?token=early.value.example';
  assert.equal((await api.image(photoId, signal)).type, 'image/webp');
});
