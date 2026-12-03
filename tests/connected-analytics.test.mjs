import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decimalLkr, makeAnalytics, validAnalyticsRange } from '../src/lib/connectedAnalytics.ts';

const from = '2026-03-28';
const to = '2026-03-29';
const signal = new AbortController().signal;
const activity = {
  bookings: { requested: 1, agreed: 1, cancelled: 0, verifiedCompleted: 0 },
  newUsers: 3,
  money: { serviceCapturedMinor: '50000', depositCapturedMinor: '0', captureReviewMinor: '0', refundReservedMinor: '0',
    payoutReservedMinor: '0', feeReservedMinor: '0' },
  settled: { refundedMinor: '0', paidOutMinor: '-9007199254741003', feeRevenueMinor: '-10' },
};
const report = { ...activity, from, to, environment: 'sandbox', currency: 'LKR', days: [{ ...activity, date: from }] };

test('analytics uses UTC report dates and preserves exact signed settlement amounts', async () => {
  const filters = { from, to, environment: 'sandbox' };
  const fetch = makeAnalytics(async (path, options) => {
    assert.equal(path, 'admin/analytics');
    assert.deepEqual(options.query, { ...filters, currency: 'LKR' });
    return report;
  });
  const result = await fetch('admin', filters, signal);
  assert.equal(result.days[0].settled.paidOutMinor, -9007199254741003n);
  assert.equal(decimalLkr(result.settled.paidOutMinor), '-90071992547410.03');
  assert.equal(decimalLkr(result.settled.feeRevenueMinor), '-0.10');
  assert.equal(decimalLkr(0n), '0.00');
  assert.equal(validAnalyticsRange('2026-02-30', to), false);
});

test('analytics rejects an incorrect report or bounds and preserves missing live totals', async () => {
  const invalidDate = makeAnalytics(async () => ({ ...report, days: [{ ...activity, date: to }] }));
  await assert.rejects(() => invalidDate('admin', { environment: 'sandbox' }, signal), { code: 'INVALID_API_RESPONSE' });
  const invalidCurrency = makeAnalytics(async () => ({ ...report, currency: 'USD' }));
  await assert.rejects(() => invalidCurrency('admin', { environment: 'sandbox' }, signal), { code: 'INVALID_API_RESPONSE' });

  const live = { ...activity, money: null, newUsers: null, settled: { refundedMinor: null, paidOutMinor: null, feeRevenueMinor: null } };
  const fetch = makeAnalytics(async path => {
    assert.equal(path, 'me/analytics');
    return { ...report, ...live, environment: 'live', days: [{ ...live, date: from }] };
  });
  const result = await fetch('provider', { from, to, environment: 'live' }, signal);
  assert.equal(result.money, null);
  assert.equal(result.settled, null);
  assert.equal(result.newUsers, null);
  assert.equal(result.days[0].money, null);
});
