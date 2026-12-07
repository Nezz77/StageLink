import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const bookingMetrics = {
  requested: 'Booking requests', agreed: 'Quotes accepted', cancelled: 'Cancellations', verifiedCompleted: 'Verified completions',
} as const;
export const moneyMetrics = {
  serviceCapturedMinor: 'Service payments captured', depositCapturedMinor: 'Deposits captured',
  captureReviewMinor: 'Payments in reconciliation', refundReservedMinor: 'Refunds reserved',
  payoutReservedMinor: 'Payouts reserved', feeReservedMinor: 'Fees reserved',
} as const;
export const settlementMetrics = {
  refundedMinor: 'Confirmed refunds', paidOutMinor: 'Net payouts posted', feeRevenueMinor: 'Net fees posted',
} as const;
type Bookings = Record<keyof typeof bookingMetrics, number>;
type Financial = Record<keyof typeof moneyMetrics, bigint>;
type Settled = Record<keyof typeof settlementMetrics, bigint>;
type Activity = { bookings: Bookings; money: Financial | null; settled: Settled | null; newUsers: number | null };
export type AnalyticsEnvironment = 'sandbox' | 'live';
export type AnalyticsFilters = { from?: string; to?: string; environment: AnalyticsEnvironment };
export type AnalyticsReport = Activity & {
  from: string; to: string; environment: AnalyticsEnvironment; days: (Activity & { date: string })[];
};
type Scope = 'admin' | 'provider';
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected analytics report.');
const dayMs = 86_400_000;
const day = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = new Date(value + 'T00:00:00Z');
  return Number.isFinite(timestamp.valueOf()) && timestamp.toISOString().startsWith(value + 'T');
};
const count = (value: unknown) => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
};
const minor = (value: unknown, signed = false) => {
  if (typeof value !== 'string' || value.length > 60 || !(signed ? /^-?\d+$/ : /^\d+$/).test(value)) throw invalid();
  return BigInt(value);
};

function fields<K extends string, T>(keys: Record<K, string>, value: unknown, parse: (entry: unknown, name: K) => T) {
  const data = apiObject(value);
  return Object.fromEntries((Object.keys(keys) as K[]).map(key => [key, parse(data[key], key)])) as Record<K, T>;
}

function activity(data: Record<string, unknown>, environment: AnalyticsEnvironment, scope: Scope): Activity {
  const bookings = fields(bookingMetrics, data.bookings, count);
  if (scope === 'provider' && data.newUsers !== null) throw invalid();
  const newUsers = scope === 'admin' ? count(data.newUsers) : null;
  if (environment === 'sandbox') {
    return { bookings, newUsers, money: fields(moneyMetrics, data.money, value => minor(value)),
      settled: fields(settlementMetrics, data.settled, (value, key) => minor(value, key !== 'refundedMinor')) };
  }
  if (data.money !== null || Object.keys(settlementMetrics).some(key => apiObject(data.settled)[key] !== null)) throw invalid();
  return { bookings, newUsers, money: null, settled: null };
}

export function validAnalyticsRange(from: string, to: string) {
  if (!day(from) || !day(to)) return false;
  const duration = Date.parse(to) - Date.parse(from);
  return duration > 0 && duration <= 366 * dayMs;
}

export function makeAnalytics(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return async (scope: Scope, filters: AnalyticsFilters, signal: AbortSignal): Promise<AnalyticsReport> => {
    const path = scope === 'admin' ? 'admin/analytics' : 'me/analytics';
    const data = apiObject(await request(path, { query: { ...filters, currency: 'LKR' }, signal }));
    const { from, to, currency, days } = data;
    const environment = filters.environment;
    if (!day(from) || !day(to) || !validAnalyticsRange(from, to) || currency !== 'LKR' || data.environment !== environment ||
        (filters.from && filters.from !== from) || (filters.to && filters.to !== to) || !Array.isArray(days) ||
        days.length !== (Date.parse(to) - Date.parse(from)) / dayMs) throw invalid();
    return { from, to, environment, ...activity(data, environment, scope), days: days.map((value, index) => {
      const row = apiObject(value);
      const expected = new Date(Date.parse(from) + index * dayMs).toISOString().slice(0, 10);
      if (row.date !== expected) throw invalid();
      return { date: expected, ...activity(row, environment, scope) };
    }) };
  };
}

export function decimalLkr(minorUnits: bigint, grouped = false) {
  const absolute = minorUnits < 0n ? -minorUnits : minorUnits;
  const whole = absolute / 100n;
  const digits = grouped ? whole.toLocaleString('en-LK') : whole.toString();
  return (minorUnits < 0n ? '-' : '') + digits + '.' + (absolute % 100n).toString().padStart(2, '0');
}

export const connectedAnalytics = configuredSessionApi ? makeAnalytics(configuredSessionApi.request) : null;
