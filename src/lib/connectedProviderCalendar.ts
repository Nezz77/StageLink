import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type WeeklyHours = { day: number; opens: string | null; closes: string | null };
export type CalendarBlock = { id: string; startsAt: string; endsAt: string; reason: string };
export type ProviderCalendar = { configured: boolean; revision: number; timezone: string; hours: WeeklyHours[]; blocks: CalendarBlock[] };

const dayMs = 86_400_000;
const minuteMs = 60_000;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected calendar settings.');

export function calendarFormatter(timeZone: string) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
}

export function calendarLocalValue(formatter: Intl.DateTimeFormat, instant: number) {
  const fields = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]));
  return { date: fields.year + '-' + fields.month + '-' + fields.day, time: fields.hour + ':' + fields.minute };
}

export function addCivilDays(date: string, days: number) {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * dayMs).toISOString().slice(0, 10);
}

// Find the calendar date boundary in its own zone. Some zones skip local midnight on a clock-change day.
export function calendarDayStart(formatter: Intl.DateTimeFormat, date: string) {
  const midnight = Date.parse(date + 'T00:00:00Z') / minuteMs;
  let lower = midnight - 2 * dayMs / minuteMs;
  let upper = midnight + 2 * dayMs / minuteMs;
  while (lower < upper) {
    const candidate = Math.floor((lower + upper) / 2);
    if (calendarLocalValue(formatter, candidate * minuteMs).date < date) lower = candidate + 1;
    else upper = candidate;
  }
  return lower * minuteMs;
}

function calendarTime(formatter: Intl.DateTimeFormat, date: string, time: string) {
  if (!clock.test(time)) throw Error('Choose a start and end time.');
  const expected = Date.parse(date + 'T' + time + ':00Z');
  const offsets = new Set<number>();
  for (const adjustment of [-dayMs, 0, dayMs]) {
    const instant = expected + adjustment;
    const local = calendarLocalValue(formatter, instant);
    offsets.add(Date.parse(local.date + 'T' + local.time + ':00Z') - instant);
  }
  const matches = [...offsets].map(offset => expected - offset).filter(instant => {
    const local = calendarLocalValue(formatter, instant);
    return local.date === date && local.time === time;
  });
  if (matches.length !== 1) throw Error('That time is skipped or repeated by a clock change. Choose a different time or block the full day.');
  return matches[0];
}

export function blackoutRange(formatter: Intl.DateTimeFormat, date: string, hours?: { start: string; end: string }) {
  const startsAt = hours ? calendarTime(formatter, date, hours.start) : calendarDayStart(formatter, date);
  const endsAt = hours ? calendarTime(formatter, date, hours.end) : calendarDayStart(formatter, addCivilDays(date, 1));
  if (endsAt <= startsAt) throw Error('Choose a block that ends after it starts.');
  return { startsAt: new Date(startsAt).toISOString(), endsAt: new Date(endsAt).toISOString() };
}

export function overlapsCalendarInterval(item: { startsAt: string; endsAt: string }, from: number, to: number) {
  return Date.parse(item.startsAt) < to && Date.parse(item.endsAt) > from;
}

function parseHours(value: unknown): WeeklyHours {
  const { day, opens, closes } = apiObject(value);
  if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6) throw invalid();
  if (opens === null && closes === null) return { day, opens, closes };
  if (typeof opens !== 'string' || typeof closes !== 'string' || !clock.test(opens) || !clock.test(closes) || closes <= opens) throw invalid();
  return { day, opens, closes };
}

function parseCalendar(value: unknown): ProviderCalendar {
  const { configured, revision, timezone, hours, blocks } = apiObject(value);
  if (typeof configured !== 'boolean' || typeof revision !== 'number' || !Number.isInteger(revision) ||
      revision < 0 || revision > 2_147_483_647 || configured !== (revision > 0) ||
      typeof timezone !== 'string' || !timezone || timezone.length > 100 || /^[+-]/.test(timezone) ||
      !Array.isArray(hours) || hours.length !== (configured ? 7 : 0) ||
      !Array.isArray(blocks) || blocks.length > (configured ? 250 : 0)) throw invalid();
  try { calendarFormatter(timezone); } catch { throw invalid(); }
  const weekly = hours.map(parseHours).sort((a, b) => a.day - b.day);
  if (weekly.some((item, day) => item.day !== day)) throw invalid();
  const periods = blocks.map(value => {
    const { id, startsAt, endsAt, reason } = apiObject(value);
    if (typeof id !== 'string' || !uuid.test(id) || typeof startsAt !== 'string' || typeof endsAt !== 'string' ||
        !Number.isFinite(Date.parse(startsAt)) || !Number.isFinite(Date.parse(endsAt)) ||
        Date.parse(startsAt) >= Date.parse(endsAt) || typeof reason !== 'string' || reason.length > 500) throw invalid();
    return { id, startsAt, endsAt, reason };
  });
  if (new Set(periods.map(block => block.id)).size !== periods.length) throw invalid();
  return { configured, revision, timezone, hours: weekly, blocks: periods };
}

export function makeProviderCalendar(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  async function write(path: string, options: ApiRequest, calendar: ProviderCalendar) {
    const next = parseCalendar(await request(path, options));
    if (!next.configured || next.revision !== calendar.revision + 1) throw invalid();
    return next;
  }
  return {
    async load(signal: AbortSignal) {
      return parseCalendar(await request('me/availability', { signal }));
    },
    saveHours(calendar: ProviderCalendar, timezone: string, hours: WeeklyHours[], signal: AbortSignal) {
      return write('me/availability', { method: 'PUT', body: { revision: calendar.revision, timezone, hours }, signal }, calendar);
    },
    addBlock(calendar: ProviderCalendar, input: Omit<CalendarBlock, 'id'>, signal: AbortSignal) {
      return write('me/availability/blocks', { method: 'POST', body: { revision: calendar.revision, ...input }, signal }, calendar);
    },
    removeBlock(calendar: ProviderCalendar, id: string, signal: AbortSignal) {
      if (!uuid.test(id) || !calendar.blocks.some(block => block.id === id)) throw invalid();
      return write('me/availability/blocks/' + id, { method: 'DELETE', body: { revision: calendar.revision }, signal }, calendar);
    },
  };
}
export const providerCalendar = configuredSessionApi ? makeProviderCalendar(configuredSessionApi.request) : null;
