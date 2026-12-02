import { useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Check, X } from 'lucide-react';
import { ApiError } from '../lib/apiTransport';
import { bookingStatus, connectedBookings, type BookingState, type BookingSummary, type Journey } from '../lib/connectedBookings';
import { Badge, Empty } from './DashboardUI';
import ConnectedBookingPayments from './ConnectedBookingPayments';
import '../journey.css';

const date = new Intl.DateTimeFormat('en-LK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo',
});
const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const dateLabel = (value: string) => date.format(new Date(value));
const message = (error: unknown) => error instanceof ApiError ? error.message : 'StageLink could not load the booking. Try again.';
const stages = ['Requested', 'Quote accepted', 'Advance paid', 'Venue check-in', 'Completion verified'];

function Milestones({ booking, journey }: { booking: BookingSummary; journey: Journey }) {
  const confirmed = [true, journey.agreed, journey.advancePaid, Boolean(journey.checkedInAt), Boolean(journey.verifiedAt)];
  const stopped = booking.state === 'expired' || booking.state === 'rejected' || Boolean(journey.cancelledAt);
  const current = stopped ? -1 : confirmed.indexOf(false);
  return <section className="sl-journey is-compact" aria-label="Booking milestone tracker">
    <h2>Booking journey</h2>
    <ol className={`sl-journey-steps${stopped ? ' is-stopped' : ''}`}>
      {stages.map((stage, index) => <li key={stage} className={confirmed[index] ? 'is-complete' : index === current ? 'is-current' : 'is-upcoming'}
        aria-current={index === current ? 'step' : undefined}>
        <span className="sl-journey-marker" aria-hidden="true">{confirmed[index] ? <Check size={16} /> : index + 1}</span>
        <div><span className="sl-journey-step-state">{confirmed[index] ? 'Confirmed' : stopped ? 'Stopped' : index === current ? 'Current step' : 'Up next'}</span><strong>{stage}</strong></div>
      </li>)}
    </ol>
    {journey.checkedInAt && <p className="pw-muted">Venue check-in recorded {dateLabel(journey.checkedInAt)}.</p>}
    {journey.reportedAt && !journey.verifiedAt && <p className="pw-muted">Completion reported. Verification is pending.</p>}
    {journey.overtimePending && <p className="sl-journey-branch">An overtime proposal is awaiting a decision.</p>}
  </section>;
}

function JourneyDrawer({ booking, onClose }: { booking: BookingSummary; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dialogTitle = useId();
  const [journey, setJourney] = useState<Journey | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = dialog.current;
    panel?.showModal();
    return () => { panel?.close(); previous?.focus(); };
  }, []);
  useEffect(() => {
    if (!connectedBookings) return;
    const controller = new AbortController();
    setError('');
    connectedBookings.journey(booking.id, controller.signal).then(result => {
      if (!controller.signal.aborted) setJourney(result);
    }).catch(issue => { if (!controller.signal.aborted) setError(message(issue)); });
    return () => controller.abort();
  }, [booking.id, attempt]);
  return <dialog ref={dialog} className="sl-booking-drawer" aria-labelledby={dialogTitle}
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="sl-drawer-header">
      <div><h2 id={dialogTitle}>{booking.title}</h2><p>{bookingStatus[booking.state]}</p></div>
      <button type="button" autoFocus className="pw-icon" aria-label="Close booking details" onClick={onClose}><X size={20} /></button>
    </header>
    <div className="sl-drawer-content">
      <div className="sl-drawer-date"><CalendarDays size={20} aria-hidden="true" /><div>
        <strong>{dateLabel(booking.startsAt)} to {dateLabel(booking.endsAt)}</strong>
        <p>Sri Lanka time</p>
      </div></div>
      <dl className="sl-drawer-money"><div><dt>Requested subtotal</dt><dd>{booking.subtotalMinor === null ? 'Quote required' : money.format(booking.subtotalMinor / 100)}</dd></div>
        <div><dt>{booking.kind === 'gig' ? 'Performances' : 'Rental quantity'}</dt><dd>{booking.quantity}</dd></div>
      </dl>
      {booking.state === 'held' && !journey?.cancelledAt && <p className="pw-muted">Reservation held until {dateLabel(booking.holdExpiresAt)}.</p>}
      {error ? <p className="pw-alert" role="alert">{error} <button type="button" className="btn-ghost" onClick={() => setAttempt(value => value + 1)}>Try again</button></p>
        : journey ? <Milestones booking={booking} journey={journey} /> : <p role="status">Loading booking milestones…</p>}
      {journey?.agreed && <ConnectedBookingPayments key={booking.id} bookingId={booking.id} />}
    </div>
  </dialog>;
}

function BookingResults({ accountId, status, onBrowse }: { accountId: string; status: BookingState | ''; onBrowse: () => void }) {
  const [page, setPage] = useState<{ items: BookingSummary[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<BookingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  async function load(cursor?: string) {
    if (!connectedBookings || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError('');
    try {
      const result = await connectedBookings.page(status, cursor, controller.signal);
      if (!controller.signal.aborted) setPage(previous => ({
        items: [...(cursor ? previous?.items ?? [] : []), ...result.items.filter(item => item.customerId === accountId)],
        nextCursor: result.nextCursor,
      }));
    } catch (issue) {
      if (!controller.signal.aborted) setError(message(issue));
    } finally {
      if (active.current === controller) { active.current = null; setLoading(false); }
    }
  }
  useEffect(() => {
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [accountId, status]);
  const items = [...(page?.items ?? [])].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return <>
    {error && <p role="alert" className="pw-alert">{error} <button type="button" className="btn-ghost" onClick={() => void load(page?.nextCursor ?? undefined)}>Try again</button></p>}
    {loading && <p role="status" className="mg-muted">Loading bookings…</p>}
    {page && !page.nextCursor && !items.length && <Empty title={status ? 'No bookings match this status.' : 'You have no bookings yet.'}
      action={!status && <button type="button" className="btn-primary" onClick={onBrowse}>Browse artists</button>} />}
    <div className="m4-saved-grid">{items.map(item => <article className="pw-panel pw-review m4-saved-card" key={item.id}>
      <Badge value={item.state}>{bookingStatus[item.state]}</Badge>
      <h2>{item.title}</h2>
      <p>{item.kind === 'gig' ? 'Artist booking' : 'Equipment rental'}</p>
      <time dateTime={item.startsAt}>{dateLabel(item.startsAt)} (Sri Lanka time)</time>
      <div className="pw-actions"><button type="button" className="btn-ghost" aria-label={'View booking · ' + item.title} onClick={() => setSelected(item)}>View booking</button></div>
    </article>)}</div>
    {!error && page?.nextCursor && <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load(page.nextCursor ?? undefined)}>Load more bookings</button>}
    {selected && <JourneyDrawer booking={selected} onClose={() => setSelected(null)} />}
  </>;
}

export default function ConnectedBookings({ accountId, onBrowse }: { accountId: string; onBrowse: () => void }) {
  const [status, setStatus] = useState<BookingState | ''>('');
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>My bookings</h1></div></div>
    <label className="mg-field">Booking status
      <select value={status} onChange={event => setStatus(event.target.value as BookingState | '')}>
        <option value="">All bookings</option>
        {Object.entries(bookingStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    <BookingResults key={accountId + ':' + status} accountId={accountId} status={status} onBrowse={onBrowse} />
  </div>;
}
