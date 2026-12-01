import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type ReminderChannel = 'email' | 'sms';
export const reminderStatus = {
  queued: 'Scheduled', sending: 'Sending', accepted: 'Accepted by provider', delivered: 'Delivered',
  failed: 'Failed', unknown: 'Outcome unknown', cancelled: 'Cancelled',
} as const;
export type ReminderStatus = keyof typeof reminderStatus;
export type ReminderAction = 'cancel' | 'retry';
export type ReminderFilters = { status: ReminderStatus | ''; offsetHours: 2 | 24 | '' };
type Cancellation = { reason: string; createdAt: string };

export type ConnectedReminder = {
  id: string;
  bookingId: string;
  offsetHours: 2 | 24;
  startsAt: string;
  dueAt: string;
  status: ReminderStatus;
  attempts: number | null;
  lastCode: string | null;
  cancellation: Cancellation | null;
  canCancel: boolean;
  canRetry: boolean;
};

const routes = { email: 'admin/reminders', sms: 'admin/sms-reminders' };
const statusKeys = Object.keys(reminderStatus) as ReminderStatus[];
export const reminderStatuses = (channel: ReminderChannel) => statusKeys.filter(status => channel === 'sms' || status !== 'delivered');
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected reminder information.');
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isStatus = (channel: ReminderChannel, value: unknown): value is ReminderStatus => reminderStatuses(channel).some(status => status === value);

function reminder(value: unknown, channel: ReminderChannel): ConnectedReminder {
  const row = apiObject(value);
  const { id, bookingId, offsetHours, startsAt, dueAt, status, lastCode } = row;
  if (!isId(id) || !isId(bookingId) || (offsetHours !== 2 && offsetHours !== 24) || !isDate(startsAt) ||
    !isDate(dueAt) || !isStatus(channel, status) || (lastCode !== null && (typeof lastCode !== 'string' || lastCode.length > 160))) throw invalid();

  if (channel === 'email') {
    if (!isCount(row.attempts)) throw invalid();
    return { id, bookingId, offsetHours, startsAt, dueAt, status, lastCode, attempts: row.attempts, cancellation: null,
      canCancel: status === 'queued' || status === 'failed', canRetry: status === 'failed' && row.attempts < 3 };
  }
  if (row.canCancel !== (status === 'queued')) throw invalid();
  let cancellation = null;
  if (row.cancellation !== null) {
    const record = apiObject(row.cancellation);
    if (status !== 'cancelled' || typeof record.reason !== 'string' || !isDate(record.createdAt)) throw invalid();
    cancellation = { reason: record.reason, createdAt: record.createdAt };
  }
  return { id, bookingId, offsetHours, startsAt, dueAt, status, lastCode, attempts: null, cancellation,
    canCancel: row.canCancel, canRetry: false };
}

export function makeReminderOperations(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(channel: ReminderChannel, filter: ReminderFilters, cursor: string | undefined, signal: AbortSignal) {
      const row = apiObject(await request(routes[channel], { query: {
        status: filter.status || undefined, offsetHours: filter.offsetHours || undefined, cursor,
      }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || typeof row.enabled !== 'boolean' ||
        (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === cursor)) ||
        (channel === 'sms' && (!isCount(row.hourlyLimit) || row.hourlyLimit < 1))) throw invalid();
      const items = row.items.map(item => reminder(item, channel));
      if (new Set(items.map(item => item.id)).size !== items.length || (row.nextCursor !== null && items.at(-1)?.id !== row.nextCursor)) throw invalid();
      const counts = apiObject(row.counts);
      const tally = reminderStatuses(channel).map(status => {
        const count = counts[status];
        if (!isCount(count)) throw invalid();
        return { status, count };
      });
      return { items, nextCursor: row.nextCursor, enabled: row.enabled, hourlyLimit: channel === 'sms' ? row.hourlyLimit as number : null, counts: tally };
    },
    async change(channel: ReminderChannel, row: ConnectedReminder, action: ReminderAction, enteredReason: string, signal: AbortSignal) {
      const reason = enteredReason.trim();
      if (!isId(row.id) || reason.length < 10 || reason.length > 500 ||
        (action === 'retry' && (channel === 'sms' || !row.canRetry)) || (action === 'cancel' && !row.canCancel)) throw invalid();
      const result = reminder(await request(routes[channel] + '/' + row.id + '/' + action, { method: 'POST', body: { reason }, signal }), channel);
      if (result.id !== row.id || result.bookingId !== row.bookingId || result.status !== (action === 'retry' ? 'queued' : 'cancelled')) throw invalid();
      return result;
    },
  };
}
export const connectedReminderOperations = configuredSessionApi ? makeReminderOperations(configuredSessionApi.request) : null;
