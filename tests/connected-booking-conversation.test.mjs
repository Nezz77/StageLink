import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeBookingConversation, parseQuotePrice, quoteAmounts } from '../src/lib/connectedBookingConversation.ts';

const bookingId = 'c48a77bc-4796-4aa6-89f6-fae842048406';
const quoteId = 'b3993ad6-7590-4e45-9fb2-c879df707585';
const providerId = '433c56d0-78f3-4b55-aad1-7975597b6211';
const customerId = 'ef3f4593-fd12-4b83-9cd9-8a55fe55f3b0';
const key = 'e145c973-343e-4bcc-a044-7b3cbcf72ac7';
const booking = { id: bookingId, providerId, customerId };
const createdAt = '2026-12-02T07:30:00.000Z';
const signal = new AbortController().signal;
const lines = [
  { description: 'Base performance', quantity: 1, unitPriceMinor: 4_500_000 },
  { description: 'Sound gear', quantity: 1, unitPriceMinor: 1_500_000 },
];
const terms = 'Three-hour performance with venue load-in.';
const quote = { id: quoteId, bookingId, authorId: providerId, version: 1, totalMinor: 6_000_000, currency: 'LKR', terms, lines, createdAt, status: 'pending' };
const chat = { id: '1', authorId: customerId, body: 'Is sound gear included?', createdAt, attachments: [] };

test('quote prices preserve cents and match server rounding for advance and percentage deposits', () => {
  assert.equal(parseQuotePrice('45000.01'), 4_500_001);
  assert.equal(parseQuotePrice('15000.1'), 1_500_010);
  assert.equal(parseQuotePrice('0.005'), null);
  assert.equal(parseQuotePrice('1000000.01'), null);
  assert.deepEqual(quoteAmounts(6_000_001, { mode: 'percentage', basisPoints: 2000 }), { advance: 3_000_001, deposit: 1_200_000 });
  assert.deepEqual(quoteAmounts(101, { mode: 'fixed', amountMinor: 250 }), { advance: 51, deposit: 250 });
});

test('formal quote and acceptance retain the participants, booking revision and agreement reference', async () => {
  const operations = makeBookingConversation(async (path, request) => {
    if (path === 'bookings/' + bookingId + '/quotations') {
      if (!request.method) return { items: [quote], bookingRevision: 2, nextVersion: null };
      assert.deepEqual(request, { method: 'POST', body: { revision: 2, lines, terms }, signal });
      return { quotation: quote, bookingRevision: 3, agreement: null };
    }
    assert.equal(path, 'quotations/' + quoteId + '/decisions');
    assert.deepEqual(request, { method: 'POST', body: { revision: 3, decision: 'accepted' }, signal });
    return { quotation: { ...quote, status: 'accepted' }, bookingRevision: 4,
      agreement: { id: key, bookingId, quotationId: quoteId } };
  });
  const page = await operations.quotes(booking, undefined, signal);
  assert.equal(page.items[0].totalMinor, 6_000_000);
  const sent = await operations.offer(booking, providerId, page.bookingRevision, lines, terms, signal);
  await assert.rejects(operations.decide(booking, sent.item, providerId, sent.bookingRevision, 'accepted', signal), { code: 'INVALID_API_RESPONSE' });
  assert.equal((await operations.decide(booking, sent.item, customerId, sent.bookingRevision, 'accepted', signal)).item.status, 'accepted');
});

test('chat messages and retries use the booking conversation ID and the caller request key', async () => {
  const operations = makeBookingConversation(async (path, request) => {
    assert.equal(path, 'conversations/' + bookingId + '/messages');
    if (request.method === 'POST') {
      assert.deepEqual(request, { method:'POST', body: { body: chat.body, requestKey: key }, signal });
      return chat;
    }
    assert.deepEqual(request, { query: { before: undefined }, signal });
    return { items: [chat], nextCursor: null, receipts: [] };
  });
  assert.deepEqual((await operations.messages(booking, undefined, signal)).items, [chat]);
  assert.deepEqual(await operations.send(booking, customerId, key, ' ' + chat.body, signal), chat);
});

test('the conversation rejects quotes with mismatched totals and messages from an unrelated user', async () => {
  const operations = makeBookingConversation(async path => path.endsWith('/quotations')
    ? { items: [{ ...quote, totalMinor: 1 }], bookingRevision: 2, nextVersion: null }
    : { items: [{ ...chat, authorId: key }], nextCursor: null });
  await assert.rejects(operations.quotes(booking, undefined, signal), { code: 'INVALID_API_RESPONSE' });
  await assert.rejects(operations.messages(booking, undefined, signal), { code: 'INVALID_API_RESPONSE' });
});
