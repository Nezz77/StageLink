import { useEffect, useId, useState } from 'react';
import {
  canCheckCheckout, checkoutReasons, gateways, loadBookingPayments, paymentPurposes, paymentStatuses, type BookingPayment,
} from '../lib/connectedBookingPayments';

const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const time = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });

function PaymentRow({ order }: { order: BookingPayment }) {
  return <li className="sl-payment-order">
    <div className="sl-payment-order-summary">
      <div><strong>{paymentPurposes[order.purpose]}</strong><p>{paymentStatuses[order.status]}</p></div>
      <strong>{money.format(order.amountMinor / 100)}</strong>
    </div>
    {order.options ? <>
      {order.options.selectedGateway && <p>Selected provider · {gateways[order.options.selectedGateway]}</p>}
      <ul className="sl-payment-gateways" aria-label="Sandbox checkout providers">
        {order.options.gateways.map(option => <li key={option.gateway}>
          <strong>{gateways[option.gateway]}</strong>
          <span>{option.available ? 'Available in sandbox' : 'Unavailable'}</span>
          {option.expiresAt && <p>Attempt expiry · <time dateTime={option.expiresAt}>{time.format(new Date(option.expiresAt))} (Sri Lanka time)</time></p>}
          {!option.available && <ul>{option.reasons.map(reason => <li key={reason}>{checkoutReasons[reason]}</li>)}</ul>}
        </li>)}
      </ul>
    </> : canCheckCheckout(order) && <p role="status">Checkout availability could not be checked. Refresh to retry.</p>}
  </li>;
}

export default function ConnectedBookingPayments({ bookingId }: { bookingId: string }) {
  const heading = useId();
  const [orders, setOrders] = useState<BookingPayment[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!loadBookingPayments) return;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    loadBookingPayments(bookingId, controller.signal).then(payments => {
      if (!controller.signal.aborted) setOrders(payments);
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [bookingId, attempt]);

  return <section className="sl-booking-payments" aria-labelledby={heading} aria-busy={loading}>
    <div className="sl-payment-heading">
      <h3 id={heading}>Payment orders</h3>
      <button type="button" className="btn-ghost" disabled={loading} onClick={() => setAttempt(value => value + 1)}>
        Refresh payment options
      </button>
    </div>
    {loading ? <p role="status">Loading payment information…</p>
      : failed ? <p role="alert">Payment information could not be loaded. Refresh to retry.</p>
        : orders?.length ? <ul className="sl-payment-orders">{orders.map(order => <PaymentRow key={order.id} order={order} />)}</ul>
          : <p>No payment orders for this booking yet.</p>}
  </section>;
}
