import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CalendarDays, Check, X } from 'lucide-react';
import { ApiError } from '../lib/apiTransport';
import { bookingStatus, connectedBookings, type BookingState, type BookingSummary, type Journey } from '../lib/connectedBookings';
import { paymentPurposes, paymentStatuses, sandboxCheckout, type BookingPayment } from '../lib/connectedBookingPayments';
import { Badge, Empty } from './DashboardUI';
import ConnectedBookingPayments from './ConnectedBookingPayments';
import ConnectedBookingDocuments from './ConnectedBookingDocuments';
import ConnectedBookingDispute from './ConnectedBookingDispute';
import ConnectedProviderDecision from './ConnectedProviderDecision';
import ConnectedBookingConversation from './ConnectedBookingConversation';
import ConnectedBookingLifecycle from './ConnectedBookingLifecycle';
import ConnectedRentalInspections from './ConnectedRentalInspections';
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

export function JourneyDrawer({ booking, provider, onClose, onUpdate, startInConversation = false, startInPayments = false }: {
  booking: BookingSummary; provider: boolean; onClose: () => void; onUpdate: (updated: BookingSummary) => void;
  startInConversation?: boolean; startInPayments?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const payments = useRef<HTMLDivElement>(null);
  const providerDocuments = useRef<HTMLDivElement>(null);
  const dialogTitle = useId();
  const [journey, setJourney] = useState<Journey | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const refreshJourney = useCallback(() => setAttempt(value => value + 1), []);
  const [conversationOpen, setConversationOpen] = useState(startInConversation);
  const conversation = useRef<HTMLDivElement>(null);
  const conversationId = useId();
  const focusedPayments = useRef(false);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = dialog.current;
    panel?.showModal();
    if (startInConversation) conversation.current?.focus();
    return () => { panel?.close(); previous?.focus(); };
  }, []);
  useEffect(() => {
    const target = provider ? providerDocuments.current : payments.current;
    if (startInPayments && journey?.agreed && target && !focusedPayments.current) {
      focusedPayments.current = true;
      target.focus();
    }
  }, [startInPayments, journey?.agreed, provider]);
  useEffect(() => {
    if (!connectedBookings) return;
    const api = connectedBookings;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const result = await api.journey(booking.id, controller.signal);
        if (!controller.signal.aborted) { setJourney(result); setError(''); }
      } catch (issue) {
        if (!controller.signal.aborted) setError(message(issue));
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 15_000);
    return () => { window.clearInterval(timer); controller.abort(); };
  }, [booking.id, booking.revision, attempt]);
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
      {error ? <p className="pw-alert" role="alert">{error} <button type="button" className="btn-ghost" onClick={refreshJourney}>Try again</button></p>
        : journey ? <Milestones booking={booking} journey={journey} /> : <p role="status">Loading booking milestones…</p>}
      {!error && journey && <ConnectedBookingLifecycle booking={booking} journey={journey} onRefresh={refreshJourney} />}
      {journey?.agreed && booking.kind === 'rental' && booking.includesEquipment !== false &&
        <ConnectedRentalInspections booking={booking} journey={journey} provider={provider} onRefresh={refreshJourney} />}
      {provider && <ConnectedProviderDecision booking={booking} onUpdate={onUpdate} />}
      <button className="btn-ghost sl-conversation-toggle" type="button" aria-expanded={conversationOpen}
        aria-controls={conversationId} onClick={() => setConversationOpen(open => !open)}>
        {conversationOpen ? 'Hide booking conversation' : 'Open booking conversation'}
      </button>
      <div ref={conversation} tabIndex={startInConversation ? -1 : undefined} id={conversationId} hidden={!conversationOpen}>{conversationOpen &&
        <ConnectedBookingConversation booking={booking} onUpdate={onUpdate}
          onPayments={!provider && journey?.agreed ? () => payments.current?.focus() : undefined} />}
      </div>
      {!provider && journey?.agreed && <div ref={payments} tabIndex={-1}>
        <ConnectedBookingPayments key={'payments:' + booking.id} bookingId={booking.id} completionReportedAt={journey.reportedAt}
          onPaymentSettled={refreshJourney} />
      </div>}
      {!provider && journey?.agreed && <ConnectedBookingDocuments key={'documents:' + booking.id} bookingId={booking.id} />}
      {provider && startInPayments && journey?.agreed && <div ref={providerDocuments} tabIndex={-1}>
        <ConnectedBookingDocuments key={'documents:' + booking.id} bookingId={booking.id} />
      </div>}
      {journey?.agreed && <ConnectedBookingDispute key={booking.id} booking={booking} journey={journey} onRefresh={refreshJourney} />}
    </div>
  </dialog>;
}

function CheckoutReturnSummary({ accountId, orderId, onView, onDismiss }: {
  accountId: string; orderId: string; onView: (booking: BookingSummary) => void; onDismiss: () => void;
}) {
  const heading = useId();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ order: BookingPayment; booking: BookingSummary } | null>(null);
  const [state, setState] = useState<'loading' | 'failed' | 'loaded'>('loading');
  useEffect(() => {
    if (!sandboxCheckout || !connectedBookings) return;
    const controller = new AbortController();
    const { signal } = controller;
    const readOrder = sandboxCheckout.status;
    const readBooking = connectedBookings.detail;
    setState('loading');
    setResult(null);
    async function read() {
      try {
        const order = await readOrder(orderId, signal);
        const booking = await readBooking(order.bookingId, signal);
        if (booking.customerId !== accountId) throw new Error('Unexpected booking customer.');
        if (!signal.aborted) { setResult({ order: { ...order, options: null }, booking }); setState('loaded'); }
      } catch {
        if (!signal.aborted) setState('failed');
      }
    }
    void read();
    return () => controller.abort();
  }, [accountId, orderId, attempt]);
  return <section className="pw-panel sl-checkout-return" aria-labelledby={heading} aria-busy={state === 'loading'}>
    <div className="sl-payment-heading">
      <h2 id={heading}>Sandbox payment status</h2>
      <button type="button" className="pw-icon" aria-label="Dismiss payment status" onClick={onDismiss}><X size={18} /></button>
    </div>
    {state === 'loading' && <p role="status">Checking the payment with StageLink…</p>}
    {state === 'failed' && <p role="alert">Payment status is unavailable. Refresh to try again.</p>}
    {result && state === 'loaded' && <div role="status">
      <p><strong>{paymentPurposes[result.order.purpose]} · {paymentStatuses[result.order.status]}</strong></p>
      <p>{money.format(result.order.amountMinor / 100)} · {result.booking.title}</p>
      {result.order.status === 'pending' && <p>Waiting for the provider to confirm the result. Refresh to check again.</p>}
    </div>}
    <div className="sl-checkout-controls">
      <button type="button" className="btn-ghost" disabled={state === 'loading'} onClick={() => setAttempt(value => value + 1)}>Refresh status</button>
      {result && state === 'loaded' && <button type="button" className="btn-primary" onClick={() => onView(result.booking)}>View booking</button>}
    </div>
  </section>;
}

function belongsToWorkspace(item: BookingSummary, accountId: string, providerRole?: 'artist' | 'renter') {
  return providerRole
    ? item.providerId === accountId && item.kind === (providerRole === 'artist' ? 'gig' : 'rental')
    : item.customerId === accountId;
}

export function BookingTargetDrawer({ accountId, bookingId, providerRole, startInPayments, onClose, onUpdate }: {
  accountId: string; bookingId: string; providerRole?: 'artist' | 'renter'; startInPayments?: boolean;
  onClose: () => void; onUpdate: () => void;
}) {
  const [booking, setBooking] = useState<BookingSummary | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!connectedBookings) { setError(true); return; }
    const controller = new AbortController();
    setBooking(null);
    setError(false);
    connectedBookings.detail(bookingId, controller.signal).then(item => {
      if (controller.signal.aborted) return;
      if (belongsToWorkspace(item, accountId, providerRole)) setBooking(item);
      else setError(true);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [accountId, bookingId, providerRole]);
  if (error) return <p role="alert" className="pw-alert">This booking is unavailable in your workspace.
    <button type="button" className="btn-ghost" onClick={onClose}>Dismiss</button></p>;
  if (!booking) return <p role="status">Opening booking…</p>;
  return <JourneyDrawer booking={booking} provider={Boolean(providerRole)} startInPayments={startInPayments} onClose={onClose}
    onUpdate={item => { setBooking(item); onUpdate(); }} />;
}

type DeskProps = {
  accountId: string; status: BookingState | ''; providerRole?: 'artist' | 'renter'; onBrowse?: () => void;
  paymentReturnId?: string | null; onDismissPaymentReturn?: () => void;
  conversations?: { initialBookingId?: string };
  historyOnly?: boolean;
};

function BookingResults({ accountId, status, providerRole, onBrowse, paymentReturnId, onDismissPaymentReturn, conversations, historyOnly }: DeskProps) {
  const [page, setPage] = useState<{ items: BookingSummary[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<BookingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [conversationError, setConversationError] = useState('');
  const active = useRef<AbortController | null>(null);
  const direct = useRef<AbortController | null>(null);
  const matchesRole = useCallback((item: BookingSummary) => belongsToWorkspace(item, accountId, providerRole), [accountId, providerRole]);
  async function load(cursor?: string) {
    if (!connectedBookings || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError('');
    try {
      const result = await connectedBookings.page(status, cursor, controller.signal);
      if (!controller.signal.aborted) setPage(previous => ({
        items: [...(cursor ? previous?.items ?? [] : []), ...result.items.filter(matchesRole)],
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
  }, [accountId, status, providerRole]);
  useEffect(() => {
    const id = conversations?.initialBookingId;
    if (!id || !connectedBookings) return;
    const controller = new AbortController();
    direct.current = controller;
    setConversationError('');
    connectedBookings.detail(id, controller.signal).then(item => {
      if (!matchesRole(item)) throw new Error('The booking does not belong to this workspace.');
      if (!controller.signal.aborted) setSelected(item);
    }).catch(() => {
      if (!controller.signal.aborted) setConversationError('This booking conversation is unavailable in your workspace.');
    });
    return () => controller.abort();
  }, [conversations?.initialBookingId, matchesRole]);
  const updateBooking = useCallback((updated: BookingSummary) => {
    setSelected(updated);
    setPage(previous => previous && ({
      ...previous,
      items: previous.items.flatMap(item => item.id !== updated.id ? [item] : !status || status === updated.state ? [updated] : []),
    }));
  }, [status]);
  const items = (page?.items ?? []).filter(item => !historyOnly ||
    item.state === 'rejected' || item.state === 'cancelled' || item.state === 'expired' || Date.parse(item.endsAt) <= Date.now());
  items.sort((a, b) => (historyOnly ? -1 : 1) * (Date.parse(a.startsAt) - Date.parse(b.startsAt)));
  return <>
    {paymentReturnId && onDismissPaymentReturn && <CheckoutReturnSummary key={paymentReturnId} accountId={accountId} orderId={paymentReturnId}
      onView={setSelected} onDismiss={onDismissPaymentReturn} />}
    {error && <p role="alert" className="pw-alert">{error} <button type="button" className="btn-ghost" onClick={() => void load(page?.nextCursor ?? undefined)}>Try again</button></p>}
    {conversationError && <p role="alert" className="pw-alert">{conversationError}</p>}
    {loading && <p role="status" className="mg-muted">Loading bookings…</p>}
    {page && !page.nextCursor && !items.length && <Empty title={historyOnly ? 'No past or closed bookings.' : status ? 'No bookings match this status.' : 'You have no bookings yet.'}
      action={!status && onBrowse && <button type="button" className="btn-primary" onClick={onBrowse}>Browse artists</button>} />}
    <div className="m4-saved-grid">{items.map(item => <article className="pw-panel pw-review m4-saved-card" key={item.id}>
      <Badge value={item.state}>{bookingStatus[item.state]}</Badge>
      <h2>{item.title}</h2>
      <p>{item.kind === 'gig' ? 'Artist booking' : item.includesEquipment === false ? 'Venue rental' : 'Equipment rental'}</p>
      <time dateTime={item.startsAt}>{dateLabel(item.startsAt)} (Sri Lanka time)</time>
      <div className="pw-actions"><button type="button" className="btn-ghost"
        aria-label={(conversations ? 'Open conversation · ' : 'View booking · ') + item.title}
        onClick={() => { direct.current?.abort(); setSelected(item); }}>{conversations ? 'Open conversation' : 'View booking'}</button></div>
    </article>)}</div>
    {!error && page?.nextCursor && <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load(page.nextCursor ?? undefined)}>Load more bookings</button>}
    {selected && <JourneyDrawer key={selected.id} booking={selected} provider={Boolean(providerRole)} onUpdate={updateBooking}
      startInConversation={Boolean(conversations)} onClose={() => setSelected(null)} />}
  </>;
}

export default function ConnectedBookings({ initialStatus = '', heading, ...props }: Omit<DeskProps, 'status'> & {
  initialStatus?: BookingState | ''; heading?: string;
}) {
  const [status, setStatus] = useState<BookingState | ''>(initialStatus);
  return <div className="mg-page">
    {props.conversations ? <h2>Booking conversations</h2> : <div className="sl-intro"><div><h1>{heading ?? (props.providerRole ? initialStatus === 'held' ? 'Booking requests' : 'Booking desk' : 'My bookings')}</h1></div></div>}
    {!props.conversations && <label className="mg-field">Booking status
      <select value={status} onChange={event => setStatus(event.target.value as BookingState | '')}>
        <option value="">All bookings</option>
        {Object.entries(bookingStatus).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>}
    <BookingResults key={props.accountId + ':' + status} {...props} status={status} />
  </div>;
}
