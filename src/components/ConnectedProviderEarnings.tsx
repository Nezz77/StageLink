import { useEffect, useState } from 'react';
import type { ApiAccount } from '../lib/apiSession';
import { ApiError } from '../lib/apiTransport';
import { manualStatuses, payoutStates, providerEarnings, refundStatuses, stripeStatuses,
  type PaymentBooking, type PayoutRecord } from '../lib/connectedAdminPayments';
import { decimalLkr } from '../lib/connectedAnalytics';
import { paymentPurposes, paymentStatuses } from '../lib/connectedBookingPayments';
import ConnectedBookingDocuments from './ConnectedBookingDocuments';
import { Badge, Empty, Notice, Panel } from './DashboardUI';

const lkr = (minor: number) => 'LKR ' + decimalLkr(BigInt(minor), true);

function PayoutBreakdown({ label, order }: { label: string; order: PayoutRecord }) {
  const { manualSandboxPayoutStatus: manual, stripeTransferStatus: transfer } = order;
  return <section className="sl-booking-payments">
    <div className="sl-payment-heading">
      <h4>{label}</h4>
      <Badge value={order.status}>{payoutStates[order.status]}</Badge>
    </div>
    <dl className="grid gap-1">
      <div className="sl-payment-heading"><dt>Gross reserved</dt><dd>{lkr(order.grossMinor)}</dd></div>
      <div className="sl-payment-heading"><dt>Platform fee</dt><dd>{lkr(order.platformFeeMinor)}</dd></div>
      <div className="sl-payment-heading"><dt>Net payout amount</dt><dd><strong>{lkr(order.netMinor)}</strong></dd></div>
    </dl>
    {manual && <p>Manual sandbox settlement · {manualStatuses[manual]}</p>}
    {transfer && <p>Stripe test transfer · {stripeStatuses[transfer]}</p>}
  </section>;
}

export default function ConnectedProviderEarnings({ account, onPayoutAccount }: {
  account: ApiAccount;
  onPayoutAccount: () => void;
}) {
  const [items, setItems] = useState<PaymentBooking[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<{ after?: string }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!providerEarnings) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    providerEarnings(account.id, page.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setItems(current => page.after ? [...(current ?? []), ...result.items.filter(row =>
        !current?.some(item => item.bookingId === row.bookingId))] : result.items);
      setNext(result.nextCursor);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(issue instanceof ApiError ? issue.message : 'StageLink could not load your earnings.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [account.id, page]);

  function refresh() {
    setSelected(null);
    setItems(null);
    setNext(null);
    setPage({});
  }

  return <div className="mg-page">
    <header className="sl-intro">
      <div><h1>Earnings</h1>
        <p>Review booking payments, payout reservations and settlement records for your account.</p>
        {account.roles.includes('artist') && account.roles.includes('renter') &&
          <p>This history includes both artist and rental bookings.</p>}
      </div>
      <button className="btn-ghost" type="button" onClick={onPayoutAccount}>Payout account</button>
    </header>
    <Panel title="Booking payment and payout history" action={<button type="button" className="btn-ghost"
      disabled={loading || !providerEarnings} onClick={refresh}>Refresh earnings</button>}>
      <p>Payout amounts and settlement states here reflect the sandbox ledger. A Stripe test transfer records movement to a connected account.</p>
      <Notice error>{!providerEarnings ? 'StageLink could not connect to your earnings.' : error}</Notice>
      {providerEarnings && loading && <p role="status">Loading your earnings…</p>}
      {!loading && !error && items?.length === 0 && <Empty title="No booking payment records yet" />}
      {items?.map(item => {
        const title = 'Booking ' + item.bookingId.slice(-8).toUpperCase();
        const open = selected === item.bookingId;
        return <article className="mg-suggestion" key={item.bookingId}>
          <h3>{title}</h3>
          <div className="mg-actions">
            {item.cancelled && <Badge value="cancelled">Booking cancelled</Badge>}
            {item.held && <Badge value="pending">Payout on hold</Badge>}
            {item.completionVerified && <Badge value="verified">Completion verified</Badge>}
            {item.refundStatus && <Badge value={item.refundStatus}>Refund {refundStatuses[item.refundStatus].toLowerCase()}</Badge>}
          </div>
          <ul className="grid gap-1">
            {item.payments.map(payment => <li className="sl-payment-heading" key={payment.id}>
              <span>{paymentPurposes[payment.purpose]} · {lkr(payment.amountMinor)}</span>
              <Badge value={payment.status}>{paymentStatuses[payment.status]}</Badge>
            </li>)}
          </ul>
          <button type="button" className="btn-ghost justify-self-start"
            aria-label={(open ? 'Hide' : 'Open') + ' payout details and PDFs for ' + title}
            aria-expanded={open} onClick={() => setSelected(current => current === item.bookingId ? null : item.bookingId)}>
            {open ? 'Hide payout details and PDFs' : 'Open payout details and PDFs'}
          </button>
          {open && <div className="grid gap-3">
            {item.payout && <PayoutBreakdown label="Service payout" order={item.payout} />}
            {item.deductionPayout && <PayoutBreakdown label="Rental deposit deduction" order={item.deductionPayout} />}
            {item.arbitrationPayout && <PayoutBreakdown label="Dispute payout" order={item.arbitrationPayout} />}
            {!item.payout && !item.deductionPayout && !item.arbitrationPayout && <p>No payout is reserved for this booking yet.</p>}
            <ConnectedBookingDocuments bookingId={item.bookingId} />
          </div>}
        </article>;
      })}
      {next && <button type="button" className="btn-ghost justify-self-start" disabled={loading}
        onClick={() => setPage({ after: next })}>{error ? 'Retry loading more bookings' : 'Load more bookings'}</button>}
    </Panel>
  </div>;
}
