import { useEffect, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { paymentPurposes, paymentStatuses } from '../lib/connectedBookingPayments';
import { customerPaymentHistory, type CustomerPaymentHistory } from '../lib/connectedCustomerPaymentHistory';
import ConnectedBookingDocuments from './ConnectedBookingDocuments';
import ConnectedBookingPayments from './ConnectedBookingPayments';
import { Badge, Empty, Notice, Panel } from './DashboardUI';

const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });

export default function ConnectedCustomerPaymentHistory({ onBookings }: { onBookings: () => void }) {
  const [items, setItems] = useState<CustomerPaymentHistory[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [page, setPage] = useState<{ after?: string }>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!customerPaymentHistory) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    customerPaymentHistory(page.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setItems(current => page.after ? [...(current ?? []), ...result.items.filter(row =>
        !current?.some(item => item.bookingId === row.bookingId))] : result.items);
      setNext(result.nextCursor);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(issue instanceof ApiError ? issue.message : 'StageLink could not load your payment history.');
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [page]);

  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Payments</h1>
      <p>Check your booking payments and open your invoices and receipts.</p></div>
      <button className="btn-ghost" type="button" onClick={onBookings}>My bookings</button></header>
    <Panel title="Payment history" action={<button type="button" className="btn-ghost" disabled={loading}
      onClick={() => { setSelected(null); setPage({}); }}>Refresh payment history</button>}>
      <Notice error>{!customerPaymentHistory ? 'StageLink could not connect to your payment history.' : error}</Notice>
      {customerPaymentHistory && loading && <p role="status">Loading your booking payments…</p>}
      {!loading && !error && items?.length === 0 && <Empty title="No payment records or documents yet" />}
      {items?.map(item => {
        const open = selected === item.bookingId;
        const name = item.title ?? 'Booking ' + item.bookingId.slice(-8).toUpperCase();
        return <article className="mg-suggestion" key={item.bookingId}>
          <h3>{name}</h3>
          <p><time dateTime={item.startsAt}>{date.format(new Date(item.startsAt))}</time> (Sri Lanka time)</p>
          {item.orders.length > 0 && <ul className="grid gap-1">
            {item.orders.map(order => <li className="sl-payment-heading" key={order.id}>
              <span>{paymentPurposes[order.purpose]} · {money.format(order.amountMinor / 100)}</span>
              <Badge value={order.status}>{paymentStatuses[order.status]}</Badge>
            </li>)}
          </ul>}
          {item.documentCount > 0 && <p>{item.documentCount} {item.documentCount === 1 ? 'booking document' : 'booking documents'}</p>}
          <button className="btn-ghost justify-self-start" type="button" aria-label={(open ? 'Hide' : 'Open') + ' payments and PDFs for ' + name}
            aria-expanded={open} onClick={() => setSelected(current => current === item.bookingId ? null : item.bookingId)}>
            {open ? 'Hide payments and PDFs' : 'Open payments and PDFs'}
          </button>
          {open && <div className="grid gap-3">
            <ConnectedBookingPayments bookingId={item.bookingId} completionReportedAt={item.completionReportedAt} />
            <ConnectedBookingDocuments bookingId={item.bookingId} />
          </div>}
        </article>;
      })}
      {next && !error && <button className="btn-ghost justify-self-start" type="button" disabled={loading}
        onClick={() => setPage({ after: next })}>Load older bookings</button>}
    </Panel>
  </div>;
}
