import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CalendarOff, ChevronLeft, ChevronRight, LockKeyhole } from 'lucide-react';
import { bookingStatus, connectedBookings, type BookingSummary } from '../lib/connectedBookings';
import {
  addCivilDays, blackoutRange, calendarDayStart, calendarFormatter, calendarLocalValue, overlapsCalendarInterval, providerCalendar,
  type CalendarBlock, type ProviderCalendar, type WeeklyHours,
} from '../lib/connectedProviderCalendar';
import ConfirmDialog from './ConfirmDialog';
import { Badge, Modal, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';
import '../calendar.css';

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const shortDay = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const calendarDate = (date: string) => new Date(date + 'T12:00:00Z');
const fail = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not update the calendar.';

function CalendarHours({ calendar, saving, onSave, onReload }: {
  calendar: ProviderCalendar; saving: boolean; onSave: (timezone: string, hours: WeeklyHours[]) => void; onReload: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const guard = useDraftGuard(dirty, 'Save your regular hours before leaving, or discard these changes.');
  const hours = calendar.configured ? calendar.hours : weekdays.map((_, day) => ({ day, opens: null, closes: null }));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(name) ?? '').trim();
    const timezone = get('timezone');
    try {
      if (!timezone || /^[+-]/.test(timezone)) throw Error();
      calendarFormatter(timezone);
    } catch {
      setError('Use a named timezone such as Asia/Colombo.'); return;
    }
    const weekly = hours.map(({ day }) => ({ day, opens: get('open-' + day) || null, closes: get('close-' + day) || null }));
    const invalid = weekly.find(({ opens, closes }) => opens === null ? closes !== null : closes === null || opens >= closes);
    if (invalid) { setError('Enter opening and closing times in order for ' + weekdays[invalid.day] + ', or leave both blank.'); return; }
    onSave(timezone, weekly);
  }
  return <Panel title="Regular hours">
    <p>Choose a timezone and enter your weekly hours. Leave both times blank on closed days.</p>
    <Notice error>{error}</Notice>
    <form onSubmit={submit} onInput={() => { setDirty(true); setError(''); }}>
      <fieldset disabled={saving} className="m-0 min-w-0 border-0 p-0">
        <label className="mg-field">Calendar timezone<input name="timezone" maxLength={100} required defaultValue={calendar.timezone} /></label>
        {hours.map(({ day, opens, closes }) => <fieldset className="m-0 min-w-0 border-0 p-0" key={day}>
          <legend>{weekdays[day]}</legend>
          <div className="mg-fields">
            <label className="mg-field">Opens<input aria-label={weekdays[day] + ' opens'} type="time" name={'open-' + day} defaultValue={opens ?? ''} /></label>
            <label className="mg-field">Closes<input aria-label={weekdays[day] + ' closes'} type="time" name={'close-' + day} defaultValue={closes ?? ''} /></label>
          </div>
        </fieldset>)}
      </fieldset>
      <div className="mg-actions">
        <button type="submit" className="btn-primary" disabled={saving || (calendar.configured && !dirty)}>{saving ? 'Saving hours…' : 'Save regular hours'}</button>
        <button type="button" className="btn-ghost" disabled={saving} onClick={() => requestDashboardNavigation(onReload)}>Reload schedule</button>
      </div>
    </form>
    {guard}
  </Panel>;
}

function DayActions({ date, formatter, calendar, items, loading, more, saving, issue, onClose, onAdd, onRemove, onSettings, onReload }: {
  date: string; formatter: Intl.DateTimeFormat; calendar: ProviderCalendar; items: BookingSummary[]; loading: boolean; more: boolean; saving: boolean; issue: string;
  onClose: () => void; onAdd: (input: Omit<CalendarBlock, 'id'>) => void; onRemove: (id: string) => void; onSettings: () => void; onReload: () => void;
}) {
  const [formOpen, setFormOpen] = useState(false);
  const [partial, setPartial] = useState(false);
  const [removing, setRemoving] = useState<CalendarBlock | null>(null);
  const [error, setError] = useState('');
  const from = calendarDayStart(formatter, date);
  const to = calendarDayStart(formatter, addCivilDays(date, 1));
  const blocks = calendar.blocks.filter(block => overlapsCalendarInterval(block, from, to));
  const past = date < calendarLocalValue(formatter, Date.now()).date;
  const fullDay = blocks.some(block => Date.parse(block.startsAt) <= from && Date.parse(block.endsAt) >= to);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const fields = new FormData(event.currentTarget);
    const read = (name: string) => String(fields.get(name) ?? '').trim();
    try {
      const input = blackoutRange(formatter, date, partial ? { start: read('start'), end: read('end') } : undefined);
      if (blocks.some(block => overlapsCalendarInterval(block, Date.parse(input.startsAt), Date.parse(input.endsAt)))) {
        throw Error('This time overlaps a saved blocked period.');
      }
      onAdd({ ...input, reason: read('reason') });
    } catch (issue) { setError(fail(issue)); }
  }
  const time = (iso: string) => calendarLocalValue(formatter, Date.parse(iso)).time;
  const timeRange = (item: { startsAt: string; endsAt: string }) =>
    `${Date.parse(item.startsAt) <= from ? '00:00' : time(item.startsAt)}–${Date.parse(item.endsAt) >= to ? '24:00' : time(item.endsAt)}`;
  return <>
    <Modal title={shortDay.format(calendarDate(date))} onClose={onClose}>
      <div className="sl-calendar-dialog">
        <p>{calendar.timezone}</p>
        {items.length > 0 && <section>
          <h3>Accepted and agreed bookings</h3>
          {items.map(item => <article key={item.id} className="sl-calendar-block">
            <div><strong>{item.title}</strong><p>{timeRange(item)}</p></div>
            <Badge value={item.state}>{bookingStatus[item.state]}</Badge>
          </article>)}
          <p>Choose time outside these bookings. StageLink checks for conflicts when you save.</p>
        </section>}
        {loading && <p role="status">Checking the latest bookings…</p>}
        {more && !loading && <p>More bookings are available on the month view.</p>}
        <Notice error>{issue}</Notice>
        {issue && <button className="btn-ghost" type="button" disabled={saving} onClick={onReload}>Reload calendar</button>}
        {blocks.length > 0 && <section className="sl-calendar-blocks">
          <h3>Blocked periods</h3>
          {blocks.map(block => <article key={block.id} className="sl-calendar-block">
            <LockKeyhole size={16} aria-hidden="true" /><div>
              <strong>{Date.parse(block.startsAt) <= from && Date.parse(block.endsAt) >= to ? 'All day' : timeRange(block)}</strong>
              {block.reason && <p>{block.reason}</p>}
            </div>
            <button type="button" className="btn-ghost" disabled={saving} onClick={() => setRemoving(block)}
              aria-label={'Remove block, ' + timeRange(block)}>Remove</button>
          </article>)}
        </section>}
        {!calendar.configured && <div className="mg-actions">
          <p>Save your regular hours before blocking time.</p>
          <button className="btn-primary" type="button" onClick={onSettings}>Set regular hours</button>
        </div>}
        {past && <p>Choose today or a future date to add a block.</p>}
        {calendar.configured && !past && !fullDay && !formOpen && <button type="button" className="btn-primary" disabled={saving}
          onClick={() => setFormOpen(true)}><CalendarOff size={16} /> Mark as unavailable</button>}
        {formOpen && <form onSubmit={submit} onChange={() => setError('')}>
          <fieldset className="sl-calendar-mode" disabled={saving}>
            <legend>Block period</legend>
            <label><input type="radio" name="duration" checked={!partial} onChange={() => setPartial(false)} /> All day</label>
            <label><input type="radio" name="duration" checked={partial} onChange={() => setPartial(true)} /> Specific time</label>
          </fieldset>
          {partial && <div className="sl-calendar-times">
            <label className="mg-field">Starts<input type="time" name="start" required disabled={saving} /></label>
            <label className="mg-field">Ends<input type="time" name="end" required disabled={saving} /></label>
          </div>}
          <label className="mg-field">Private reason (optional)<textarea name="reason" rows={3} maxLength={500} disabled={saving} /></label>
          <Notice error>{error}</Notice>
          <div className="mg-actions">
            <button className="btn-ghost" type="button" disabled={saving} onClick={() => { setFormOpen(false); setError(''); }}>Cancel block</button>
            <button className="btn-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save blocked period'}</button>
          </div>
        </form>}
      </div>
    </Modal>
    {removing && <ConfirmDialog title="Remove this blocked period?" confirm="Remove block" onClose={() => setRemoving(null)} onConfirm={() => {
      onRemove(removing.id); setRemoving(null);
    }}>The calendar will use your regular hours, bookings, and other blocked periods for this date.</ConfirmDialog>}
  </>;
}

export default function ConnectedProviderCalendar({ accountId, view, onNavigate, role, onOpenBooking }: {
  accountId: string; view: 'calendar' | 'availability'; onNavigate: (view: 'calendar' | 'availability') => void;
  role?: 'customer' | 'artist' | 'renter'; onOpenBooking?: (id: string) => void;
}) {
  const customer = role === 'customer';
  const [calendar, setCalendar] = useState<ProviderCalendar | null>(null);
  const [month, setMonth] = useState('');
  const [day, setDay] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [dayError, setDayError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [hoursVersion, setHoursVersion] = useState(0);
  const active = useRef<AbortController | null>(null);

  const timezone = calendar?.timezone ?? 'Asia/Colombo';
  const formatter = useMemo(() => calendarFormatter(timezone), [timezone]);
  const today = calendarLocalValue(formatter, Date.now()).date;
  const monthStart = (month || today.slice(0, 7)) + '-01';
  const first = calendarDate(monthStart);
  const next = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
  const offset = (first.getUTCDay() + 6) % 7;
  const windowStart = calendarDayStart(formatter, monthStart);
  const windowEnd = calendarDayStart(formatter, next);
  const [bookings, setBookings] = useState<{ from: number; to: number; items: BookingSummary[]; cursor: string | null; loading: boolean; error: string } | null>(null);
  const [pageCursor, setPageCursor] = useState<string | undefined>();
  const monthBookings = bookings?.from === windowStart && bookings.to === windowEnd ? bookings : null;

  useEffect(() => {
    if (customer || !providerCalendar) return;
    const controller = new AbortController();
    setError('');
    providerCalendar.load(controller.signal).then(value => {
      if (controller.signal.aborted) return;
      setCalendar(value);
      setHoursVersion(current => current + 1);
    }).catch(issue => { if (!controller.signal.aborted) setError(fail(issue)); });
    return () => controller.abort();
  }, [attempt, customer]);

  useEffect(() => {
    if ((!calendar && !customer) || !connectedBookings || view !== 'calendar') return;
    const controller = new AbortController();
    setBookings(previous => ({
      from: windowStart, to: windowEnd,
      items: pageCursor && previous?.from === windowStart && previous.to === windowEnd ? previous.items : [],
      cursor: pageCursor ?? null, loading: true, error: '',
    }));
    const iso = (time: number) => new Date(time).toISOString();
    const read = customer ? connectedBookings.customerCalendarPage : connectedBookings.calendarPage;
    read(accountId, iso(windowStart), iso(windowEnd), pageCursor, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setBookings(previous => {
        const items = new Map((previous?.items ?? []).map(booking => [booking.id, booking]));
        for (const item of page.items) {
          if ((role === 'artist' && item.kind !== 'gig') || (role === 'renter' && item.kind !== 'rental')) continue;
          items.set(item.id, item);
        }
        return { from: windowStart, to: windowEnd, items: [...items.values()], cursor: page.nextCursor, loading: false, error: '' };
      });
    }).catch(issue => {
      if (controller.signal.aborted) return;
      setBookings(previous => ({ from: windowStart, to: windowEnd, items: previous?.items ?? [], cursor: pageCursor ?? null, loading: false, error: fail(issue) }));
    });
    return () => controller.abort();
  }, [accountId, attempt, calendar, customer, pageCursor, role, view, windowStart, windowEnd]);

  useEffect(() => () => { active.current?.abort(); }, []);
  useEffect(() => { setDay(null); setDayError(''); setPageCursor(undefined); }, [view]);

  function selectMonth(value: string) {
    setDay(null);
    setDayError('');
    setMonth(value);
    setPageCursor(undefined);
  }
  const changeMonth = (step: number) =>
    selectMonth(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + step, 1)).toISOString().slice(0, 7));
  const reload = () => { setDayError(''); setPageCursor(undefined); setAttempt(value => value + 1); };

  async function write(operation: (api: NonNullable<typeof providerCalendar>, calendar: ProviderCalendar, signal: AbortSignal) => Promise<ProviderCalendar>, message: string) {
    if (!providerCalendar || !calendar || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setSaving(true);
    setError('');
    setDayError('');
    setNotice('');
    try {
      const result = await operation(providerCalendar, calendar, controller.signal);
      if (controller.signal.aborted) return;
      setCalendar(result);
      setNotice(message);
      setDay(null);
      setPageCursor(undefined);
      setHoursVersion(value => value + 1);
    } catch (issue) {
      if (controller.signal.aborted) return;
      const message = fail(issue);
      if (day) setDayError(message);
      else setError(message);
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  function dayBookings(date: string) {
    const from = calendarDayStart(formatter, date), to = calendarDayStart(formatter, addCivilDays(date, 1));
    return (monthBookings?.items ?? []).filter(item => overlapsCalendarInterval(item, from, to));
  }
  const monthLength = Math.round((Date.parse(next) - Date.parse(monthStart)) / 86_400_000);
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>{view === 'calendar' ? 'Booking calendar' : 'Availability'}</h1>
      <p>{customer ? 'See your booking dates and statuses.' : view === 'calendar' ? 'See accepted and agreed bookings and block time across your listings.' : 'Set the regular hours used for new booking requests.'}</p></div>
      {!customer && <button className="btn-ghost" type="button" disabled={saving}
        onClick={() => onNavigate(view === 'calendar' ? 'availability' : 'calendar')}>{view === 'calendar' ? 'Regular hours' : 'Open calendar'}</button>}</header>
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    {!customer && !calendar && (error ? <button className="btn-primary" type="button" onClick={reload}>Retry calendar</button> : <p role="status">Loading your calendar…</p>)}
    {customer && !connectedBookings && <Notice error>StageLink could not connect to your booking calendar.</Notice>}
    {calendar && view === 'availability' && <CalendarHours key={hoursVersion} calendar={calendar} saving={saving} onReload={reload}
      onSave={(timezone, hours) => void write((api, current, signal) => api.saveHours(current, timezone, hours, signal), 'Regular hours saved.')} />}
    {(calendar || customer) && view === 'calendar' && <section className="pw-panel pw-calendar">
      <div className="pw-panel-heading">
        <div className="pw-actions">
          <button type="button" className="pw-icon" aria-label="Previous month" onClick={() => changeMonth(-1)}><ChevronLeft size={18} /></button>
          <h2>{monthName.format(first)}</h2>
          <button type="button" className="pw-icon" aria-label="Next month" onClick={() => changeMonth(1)}><ChevronRight size={18} /></button>
        </div>
        <button type="button" className="pw-text-button" onClick={() => selectMonth(today.slice(0, 7))}>Today</button>
      </div>
      <p>Times in {timezone}</p>
      {calendar && !calendar.configured && <Notice>Set regular hours to start blocking time.</Notice>}
      {monthBookings?.error && <><Notice error>{monthBookings.error}</Notice><button type="button" className="btn-ghost" onClick={reload}>Reload calendar</button></>}
      {monthBookings?.loading && <p role="status">Loading bookings…</p>}
      <div className="pw-calendar-grid">
        {[...weekdays.slice(1), weekdays[0]].map(label => <span className="pw-weekday" key={label}>{label.slice(0, 3)}</span>)}
        {Array.from({ length: offset }, (_, index) => <span className="pw-calendar-blank" key={'blank-' + index} />)}
        {Array.from({ length: monthLength }, (_, index) => {
          const date = addCivilDays(monthStart, index);
          const from = calendarDayStart(formatter, date), to = calendarDayStart(formatter, addCivilDays(date, 1));
          const blocked = calendar?.blocks.some(item => overlapsCalendarInterval(item, from, to));
          const items = (monthBookings?.items ?? []).filter(item => overlapsCalendarInterval(item, from, to));
          return <button key={date} type="button" className={`pw-day ${blocked ? 'pw-day-blocked' : ''} ${date === today ? 'today' : ''}`}
            aria-label={shortDay.format(calendarDate(date)) + (blocked ? ', blocked time' : '') + (items.length ? ', ' + items.length + (items.length === 1 ? ' booking shown' : ' bookings shown') : '')}
            aria-haspopup="dialog" disabled={saving} onClick={() => { setDay(date); setDayError(''); }}>
            <span>{index + 1}</span>
            <span className="pw-date-dots">{blocked && <LockKeyhole className="sl-calendar-lock" aria-hidden="true" />}
              {items.length > 0 && <i className="pw-dot-accepted" />}</span>
            {blocked && <small>Blocked time</small>}
            {!blocked && items.length > 0 && <small>{items.length} booked</small>}
          </button>;
        })}
      </div>
      <div className="mg-actions">
        {monthBookings?.cursor && !monthBookings.error && <button type="button" className="btn-ghost" disabled={monthBookings.loading}
          onClick={() => setPageCursor(monthBookings.cursor ?? undefined)}>Load more bookings</button>}
        <button type="button" className="btn-ghost" disabled={saving || monthBookings?.loading} onClick={reload}>Refresh calendar</button>
      </div>
    </section>}
    {day && calendar && view === 'calendar' && <DayActions key={day} date={day} calendar={calendar} formatter={formatter}
      items={dayBookings(day)} loading={Boolean(monthBookings?.loading)} more={Boolean(monthBookings?.cursor)} saving={saving} issue={dayError} onReload={reload}
      onClose={() => { if (!active.current) setDay(null); }}
      onSettings={() => onNavigate('availability')}
      onAdd={input => void write((api, current, signal) => api.addBlock(current, input, signal), 'Blocked period saved.')}
      onRemove={id => void write((api, current, signal) => api.removeBlock(current, id, signal), 'Blocked period removed.')} />}
    {day && customer && <Modal title={shortDay.format(calendarDate(day))} onClose={() => setDay(null)}>
      <div className="sl-calendar-dialog">
        {dayBookings(day).map(item => <article key={item.id} className="sl-calendar-block">
          <div><strong>{item.title}</strong><Badge value={item.state}>{bookingStatus[item.state]}</Badge></div>
          {onOpenBooking && <button className="btn-ghost" type="button"
            aria-label={'View booking · ' + item.title} onClick={() => { setDay(null); onOpenBooking(item.id); }}>View booking</button>}
        </article>)}
        {monthBookings?.loading && <p role="status">Checking the latest bookings…</p>}
        {monthBookings?.error && <Notice error>{monthBookings.error}</Notice>}
        {monthBookings?.cursor && <p>More bookings are available on the month view.</p>}
        {monthBookings && !monthBookings.error && !monthBookings.loading && !monthBookings.cursor &&
          !dayBookings(day).length && <p>No bookings on this date.</p>}
      </div>
    </Modal>}
  </div>;
}
