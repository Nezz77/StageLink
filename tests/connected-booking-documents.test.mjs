import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApiTransport } from '../src/lib/apiTransport.ts';
import { makeBookingDocuments } from '../src/lib/connectedBookingDocuments.ts';

const bookingId = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const docId = 'b3993ad6-7590-4e45-9fb2-c879df707585';
const receiptId = '433c56d0-78f3-4b55-aad1-7975597b6211';
const issuedAt = '2026-12-02T08:00:00.000Z';
const signal = new AbortController().signal;
const invoice = { id: docId, bookingId, number: 'INV-' + docId.toUpperCase(), status: 'ready', environment: 'sandbox', currency: 'LKR',
  snapshot: { version: 1, kind: 'invoice', issuedAt, totalMinor: 6_000_000 } };
const receipt = { ...invoice, id: receiptId, number: 'RCT-' + receiptId.toUpperCase(), status: 'failed',
  snapshot: { version: 2, kind: 'receipt', issuedAt, amountMinor: 1_000_000 } };
const filePath = 'documents/' + docId + '/download';
const fakePdf = '%PDF-1.3\n% Example content\n%%EOF';

test('booking documents distinguish invoice and refund receipt and retry only the selected render', async () => {
  const documents = makeBookingDocuments(async (path, request) => {
    if (path.endsWith('/render-retry')) {
      assert.equal(path, 'documents/' + receiptId + '/render-retry');
      assert.deepEqual(request, { method: 'POST', body: {}, signal });
      return { ...receipt, status: 'pending' };
    }
    assert.equal(path, 'bookings/' + bookingId + '/documents');
    assert.deepEqual(request, { query: { cursor: undefined }, signal });
    return { items: [invoice, receipt], nextCursor: null };
  });
  const page = await documents.list(bookingId, undefined, signal);
  assert.deepEqual(page.items.map(item => [item.title, item.amountMinor]), [['Booking invoice', 6_000_000], ['Refund receipt', 1_000_000]]);
  assert.equal((await documents.retry(bookingId, receiptId, signal)).status, 'pending');
});

test('private document metadata rejects another booking, mismatched title and pagination', async () => {
  for (const response of [
    { items: [{ ...invoice, bookingId: receiptId }], nextCursor: null },
    { items: [{ ...invoice, number: 'invoice.pdf' }], nextCursor: null },
    { items: [invoice], nextCursor: receiptId },
    { items: [invoice, invoice], nextCursor: null },
  ]) {
    const documents = makeBookingDocuments(async () => response);
    await assert.rejects(documents.list(bookingId, undefined, signal), { code: 'INVALID_API_RESPONSE' });
  }
});

test('private PDF requests stay on the authenticated origin and check the content type and bytes', async () => {
  const transport = createApiTransport('https://stagelink.example', async (url, request) => {
    assert.equal(String(url), 'https://stagelink.example/api/v1/' + filePath);
    assert.equal(request.method, 'GET');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.redirect, 'error');
    assert.equal(new Headers(request.headers).get('Authorization'), 'Bearer fixture.token.signature');
    return new Response(fakePdf, { headers: { 'Content-Type': 'application/pdf' } });
  });
  const documents = makeBookingDocuments((path, options) => transport.request(path, { ...options, accessToken: 'fixture.token.signature' }));
  assert.equal(await (await documents.pdf(docId, signal)).text(), fakePdf);
  for (const response of [
    new Response(fakePdf, { headers: { 'Content-Type': 'text/html' } }),
    new Response('not a PDF', { headers: { 'Content-Type': 'application/pdf' } }),
    new Response(fakePdf.padEnd(1_048_577, '0'), { headers: { 'Content-Type': 'application/pdf' } }),
  ]) {
    const api = createApiTransport('https://stagelink.example', async () => response);
    await assert.rejects(api.request(filePath, { accept: 'pdf' }), { code: 'INVALID_API_RESPONSE' });
  }
  const pending = createApiTransport('https://stagelink.example', async () => Response.json({
    code: 'DOCUMENT_NOT_READY', message: 'This document is awaiting a successful render.',
  }, { status: 409 }));
  await assert.rejects(pending.request(filePath, { accept: 'pdf' }), { code: 'DOCUMENT_NOT_READY', status: 409 });
});
