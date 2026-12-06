import { useEffect, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { gateways, paymentPurposes, paymentStatuses } from '../lib/connectedBookingPayments';
import {
  adminPayments, assessments, manualStatuses, payoutStates, providerStates, refundStatuses, stripeStatuses,
  type PaymentBooking, type PaymentCheck, type PaymentRecord, type PayoutPreparation, type PayoutRecord, type RecoveryRecord,
} from '../lib/connectedAdminPayments';
import ConnectedPayoutPreparation from './ConnectedPayoutPreparation';
import ConnectedSandboxSettlement from './ConnectedSandboxSettlement';
import { Badge, Empty, Notice, Panel } from './DashboardUI';

const lkr = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const dates = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const money = (minor: number) => lkr.format(minor / 100);
const date = (time: string) => dates.format(new Date(time));
const failure = (issue: unknown) => issue instanceof ApiError ? issue.message : 'StageLink could not load these payment records.';

function PaymentEvidence({ order }: { order: PaymentRecord }) {
  const [attempt, setAttempt] = useState(0);
  const [check, setCheck] = useState<PaymentCheck | null>(null);
  const [history, setHistory] = useState<RecoveryRecord[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkError, setCheckError] = useState('');
  const [historyError, setHistoryError] = useState('');
  useEffect(() => {
    if (!adminPayments) return;
    const controller = new AbortController();
    setCheckError('');
    setHistoryError('');
    setLoading(true);
    const check = adminPayments.inspect(order.id, controller.signal).then(value => {
      if (!controller.signal.aborted) setCheck(value);
    }).catch(issue => { if (!controller.signal.aborted) { setCheck(null); setCheckError(failure(issue)); } });
    const history = adminPayments.history(order.id, controller.signal).then(value => {
      if (!controller.signal.aborted) setHistory(value);
    }).catch(issue => { if (!controller.signal.aborted) { setHistory(null); setHistoryError(failure(issue)); } });
    void Promise.all([check, history]).then(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [attempt, order.id]);
  return <section className="sl-conversation-form" aria-label={paymentPurposes[order.purpose] + ' reconciliation'}>
    <h4>{paymentPurposes[order.purpose]} reconciliation</h4>
    <p className="break-all">Payment order {order.id}</p>
    <button className="btn-ghost justify-self-start" type="button" disabled={loading}
      onClick={() => setAttempt(value => value + 1)}>Refresh reconciliation</button>
    {loading && <p role="status">Checking payment evidence…</p>}
    <Notice error>{checkError}</Notice>
    {check && <dl className="sl-quote-totals">
      {check.gateway && <div><dt>Payment gateway</dt><dd>{gateways[check.gateway]}</dd></div>}
      <div><dt>StageLink order</dt><dd>{paymentStatuses[check.localStatus]}</dd></div>
      <div><dt>Capture posted</dt><dd>{check.localCaptureRecorded ? 'Yes' : 'No'}</dd></div>
      <div><dt>Provider evidence</dt><dd>{providerStates[check.providerStatus]}</dd></div>
      <div><dt>Assessment</dt><dd>{assessments[check.assessment]}</dd></div>
      <div><dt>Checked</dt><dd>{date(check.checkedAt)} (Sri Lanka time)</dd></div>
    </dl>}
    <h4>Recovery history</h4>
    <Notice error>{historyError}</Notice>
    {history?.length === 0 && <p>No recovery actions have been recorded.</p>}
    {history?.map(entry => <article className="mg-notice" key={entry.id}>
      <h5>{entry.outcome === 'captured' ? 'Capture recovered' : 'Expiry recorded'} · {gateways[entry.gateway]}</h5>
      <p>{date(entry.createdAt)} (Sri Lanka time) · Previous status {paymentStatuses[entry.previousStatus]}</p>
      <p className="break-words">{entry.reason}</p>
      <p className="break-all">Reviewer {entry.actorId}</p>
      {entry.journalId && <p className="break-all">Journal {entry.journalId}</p>}
    </article>)}
  </section>;
}

function Payout({ title, record, allowManual = false }: { title: string; record: PayoutRecord; allowManual?: boolean }) {
  const [showHistory, setShowHistory] = useState(false);
  const [manualStatus, setManualStatus] = useState(record.manualSandboxPayoutStatus);
  return <section className="sl-conversation-form" aria-label={title}>
    <div className="sl-payment-heading"><h4>{title}</h4><Badge value={record.status === 'review_required' ? 'pending' : 'reserved'}>
      {payoutStates[record.status]}</Badge></div>
    <p className="break-all">Payout {record.id} · Destination revision {record.destinationRevision}</p>
    <dl className="sl-quote-totals">
      <div><dt>Gross amount</dt><dd>{money(record.grossMinor)}</dd></div>
      <div><dt>Platform fee</dt><dd>{money(record.platformFeeMinor)}</dd></div>
      <div><dt>Provider amount</dt><dd>{money(record.netMinor)}</dd></div>
    </dl>
    {record.stripeTransferStatus && <p>Stripe test transfer · {stripeStatuses[record.stripeTransferStatus]}</p>}
    {manualStatus && <p>Manual sandbox settlement · {manualStatuses[manualStatus]}</p>}
    {allowManual && <button type="button" className="btn-ghost justify-self-start" aria-expanded={showHistory}
      onClick={() => setShowHistory(value => !value)}>{showHistory ? 'Hide sandbox settlement history' : 'View sandbox settlement history'}</button>}
    {showHistory && <ConnectedSandboxSettlement key={record.id} record={record} onStatus={setManualStatus} />}
  </section>;
}

function PaymentDetails({ row }: { row: PaymentBooking }) {
  const [orderId, setOrderId] = useState<string | null>(null);
  const [showPreparation, setShowPreparation] = useState(false);
  const [preparation, setPreparation] = useState<PayoutPreparation | null>(null);
  const held = preparation ? preparation.hold?.held : row.held;
  const holdRevision = preparation?.hold?.revision ?? row.holdRevision;
  const service = preparation ? preparation.payout : row.payout;
  const order = row.payments.find(item => item.id === orderId);
  return <div className="grid gap-3">
    <p className="break-all">Provider {row.providerId}</p>
    <div className="mg-actions">
      <Badge value={row.completionVerified ? 'live' : 'pending'}>{row.completionVerified ? 'Completion verified' : 'Completion unverified'}</Badge>
      {held && <Badge value="pending">Payout hold · Revision {holdRevision}</Badge>}
      {row.cancelled && <Badge value="cancelled">Booking cancelled</Badge>}
      {row.refundStatus && <Badge value="pending">Refund request · {refundStatuses[row.refundStatus]}</Badge>}
    </div>
    {row.payments.map(payment => <article key={payment.id} className="sl-conversation-form">
      <div className="sl-payment-heading"><h4>{paymentPurposes[payment.purpose]}</h4><strong>{money(payment.amountMinor)}</strong></div>
      <p>{paymentStatuses[payment.status]}</p>
      <button type="button" className="btn-ghost justify-self-start" aria-expanded={payment.id === orderId}
        aria-label={'Reconcile ' + paymentPurposes[payment.purpose].toLowerCase()}
        onClick={() => setOrderId(current => current === payment.id ? null : payment.id)}>Reconcile payment</button>
      {order?.id === payment.id && <PaymentEvidence order={order} />}
    </article>)}
    <button type="button" className="btn-ghost justify-self-start" aria-expanded={showPreparation}
      onClick={() => setShowPreparation(value => !value)}>{showPreparation ? 'Hide payout preparation' : 'Manage service payout'}</button>
    {showPreparation && <ConnectedPayoutPreparation booking={row} onChange={setPreparation} />}
    {service && <Payout title="Service payout" record={service} allowManual />}
    {row.deductionPayout && <Payout title="Rental deposit deduction payout" record={row.deductionPayout} />}
    {row.arbitrationPayout && <Payout title="Dispute award payout" record={row.arbitrationPayout} />}
    {!service && !row.deductionPayout && !row.arbitrationPayout && <p>No payout is reserved.</p>}
  </div>;
}

export default function ConnectedAdminPayments({ initialBookingId }: { initialBookingId?: string }) {
  const [bookings, setBookings] = useState<PaymentBooking[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(initialBookingId ?? null);
  const [page, setPage] = useState<{ after?: string }>({});
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!adminPayments) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    adminPayments.list(page.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setBookings(current => page.after ? [...(current ?? []), ...result.items] : result.items);
      setNext(result.nextCursor);
    }).catch(issue => { if (!controller.signal.aborted) setError(failure(issue)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page]);
  const visible = bookings?.filter(item => item.bookingId.includes(search.trim().toLowerCase()));
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Payments &amp; payouts</h1>
      <p>Review received payments, provider reconciliation, and sandbox payout reservations.</p></div></header>
    <Panel title="Booking payment records">
      <div className="mg-actions">
        <label className="mg-field">Filter loaded records by booking reference<input value={search} maxLength={36}
          onChange={event => setSearch(event.target.value)} /></label>
        <button type="button" className="btn-ghost" disabled={loading} onClick={() => { setView(null); setPage({}); }}>Refresh payment records</button>
      </div>
      {!adminPayments && <Notice error>StageLink could not connect to payment records.</Notice>}
      <Notice error>{error}</Notice>
      {adminPayments && loading && <p role="status">Loading booking payment records…</p>}
      {!loading && !error && visible?.length === 0 && <Empty title={search.trim() ? 'No loaded records match this reference' : 'No paid or reviewed bookings'} />}
      {visible?.map(row => <article className="mg-suggestion" key={row.bookingId}>
        <h3>Booking {row.bookingId.slice(-8).toUpperCase()}</h3>
        <p className="break-all">{row.bookingId}</p>
        <p>{row.payments.map(payment => paymentPurposes[payment.purpose] + ' · ' + paymentStatuses[payment.status]).join(' / ')}</p>
        <button type="button" className="btn-ghost justify-self-start" aria-expanded={view === row.bookingId}
          onClick={() => setView(value => value === row.bookingId ? null : row.bookingId)}>{view === row.bookingId ? 'Hide payment details' : 'View payment details'}</button>
        {view === row.bookingId && <PaymentDetails row={row} />}
      </article>)}
      {next && !error && <button type="button" className="btn-ghost justify-self-start" disabled={loading}
        onClick={() => setPage({ after: next })}>Load more payment records</button>}
    </Panel>
  </div>;
}
