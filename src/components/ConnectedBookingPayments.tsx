import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  canCheckCheckout, checkoutReasons, gateways, loadBookingPayments, openSandboxCheckout, paymentOrderOptions,
  paymentCurrencies, paymentPurposes, paymentStatuses, sandboxCheckout, type BookingPayment, type Gateway, type PayHereBilling,
  type PaymentOrderOption, type StripeCharge,
} from '../lib/connectedBookingPayments';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { ApiError } from '../lib/apiTransport';

const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const time = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });

function formatCharge(charge: StripeCharge) {
  return new Intl.NumberFormat('en-LK', { style: 'currency', currency: charge.currency, currencyDisplay: 'code' })
    .format(charge.amountMinor / 100);
}

function PaymentRow({ order, onCheckout, disabled }: {
  order: BookingPayment; onCheckout: (order: BookingPayment, gateway: Gateway) => void; disabled: boolean;
}) {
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
          {option.available && <button type="button" className="btn-ghost sl-checkout-start" disabled={disabled}
            onClick={() => onCheckout(order, option.gateway)}>
            {order.options?.selectedGateway === option.gateway ? 'Resume' : 'Continue with'} {gateways[option.gateway]}
          </button>}
        </li>)}
      </ul>
    </> : canCheckCheckout(order) && <p role="status">Checkout availability could not be checked. Refresh to retry.</p>}
  </li>;
}

function PayHereForm({ order, busy, onCancel, onSubmit }: {
  order: BookingPayment; busy: boolean; onCancel: () => void; onSubmit: (billing: PayHereBilling) => void;
}) {
  const heading = useId();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const value = (name: keyof PayHereBilling) => String(fields.get(name) ?? '').trim();
    onSubmit({
      firstName: value('firstName'), lastName: value('lastName'), phone: value('phone'),
      address: value('address'), city: value('city'), country: value('country'),
    });
  }
  return <form className="sl-checkout-billing" onSubmit={submit} aria-labelledby={heading}>
    <h4 id={heading}>PayHere billing details</h4>
    <p>{paymentPurposes[order.purpose]} · {money.format(order.amountMinor / 100)}</p>
    <p>Enter your billing details, then use PayHere’s sandbox page for test card entry.</p>
    <fieldset disabled={busy}>
      <label className="mg-field">First name<input name="firstName" autoComplete="given-name" autoFocus maxLength={60} required /></label>
      <label className="mg-field">Last name<input name="lastName" autoComplete="family-name" maxLength={60} required /></label>
      <label className="mg-field">Phone<input name="phone" type="tel" autoComplete="tel" minLength={7} maxLength={27} required /></label>
      <label className="mg-field">Billing address<input name="address" autoComplete="street-address" maxLength={200} required /></label>
      <label className="mg-field">City<input name="city" autoComplete="address-level2" maxLength={100} required /></label>
      <label className="mg-field">Country<input name="country" autoComplete="country-name" minLength={2} maxLength={80} required /></label>
    </fieldset>
    <div className="sl-checkout-controls">
      <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="submit" className="btn-primary" disabled={busy}>Open PayHere sandbox</button>
    </div>
  </form>;
}

function StripeCurrencyForm({ order, busy, onCancel, onSubmit }: {
  order: BookingPayment; busy: boolean; onCancel: () => void; onSubmit: (charge?: StripeCharge) => void;
}) {
  const heading = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const [quote, setQuote] = useState<{
    options: StripeCharge[]; rateUpdatedAt: string | null; legacy?: true;
  } | null>(null);
  const [currency, setCurrency] = useState<string>('LKR');
  const [error, setError] = useState(false);
  useEffect(() => { title.current?.focus(); }, []);
  useEffect(() => {
    if (!sandboxCheckout) return;
    const controller = new AbortController();
    sandboxCheckout.stripeCurrencies(order, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      const available = result ?? {
        options: [{ currency: 'LKR' as const, amountMinor: order.amountMinor }], rateUpdatedAt: null, legacy: true as const,
      };
      setQuote(available);
      setCurrency(available.options.find(option => option.currency === 'LKR')?.currency ?? available.options[0]!.currency);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [order]);
  const selected = quote?.options.find(option => option.currency === currency);
  const hasForeignCurrency = quote?.options.some(option => option.currency !== 'LKR');
  return <form className="sl-checkout-billing" aria-labelledby={heading} onSubmit={event => {
    event.preventDefault();
    if (selected && !busy) onSubmit(quote?.legacy ? undefined : selected);
  }}>
    <h4 id={heading} ref={title} tabIndex={-1}>Stripe checkout currency</h4>
    <p>{paymentPurposes[order.purpose]} · {money.format(order.amountMinor / 100)}</p>
    {error ? <p role="alert">Currency options could not be loaded. Close checkout and try again.</p>
      : !quote && <p role="status">Checking payment currencies…</p>}
    {quote && selected && <>
      {quote.options.length > 1 && <label className="mg-field">Payment currency
        <select value={currency} disabled={busy} onChange={event => setCurrency(event.target.value)}>
          {quote.options.map(option => <option key={option.currency} value={option.currency}>
            {paymentCurrencies[option.currency]} ({option.currency})
          </option>)}
        </select>
      </label>}
      <p role="status">Amount charged in Stripe test mode · <strong>{formatCharge(selected)}</strong></p>
      {hasForeignCurrency && <p>
        <a href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates By Exchange Rate API</a>
        {quote.rateUpdatedAt && <> · <time dateTime={quote.rateUpdatedAt}>{time.format(new Date(quote.rateUpdatedAt))} (Sri Lanka time)</time></>}
      </p>}
    </>}
    <div className="sl-checkout-controls">
      <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="submit" className="btn-primary" disabled={busy || !selected}>Open Stripe sandbox</button>
    </div>
  </form>;
}

export default function ConnectedBookingPayments({ bookingId, completionReportedAt }: { bookingId: string; completionReportedAt?: string | null }) {
  const heading = useId();
  const { account } = useBackendAccount();
  const [orders, setOrders] = useState<BookingPayment[] | null>(null);
  const [options, setOptions] = useState<PaymentOrderOption[] | null>(null);
  const [optionsFailed, setOptionsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [payHereOrder, setPayHereOrder] = useState<BookingPayment | null>(null);
  const [stripeOrder, setStripeOrder] = useState<BookingPayment | null>(null);
  const [stripeQuoteVersion, setStripeQuoteVersion] = useState(0);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [creating, setCreating] = useState<PaymentOrderOption['purpose'] | null>(null);
  const [createStatus, setCreateStatus] = useState<{ message: string; failed: boolean } | null>(null);
  const orderRequest = useRef<AbortController | null>(null);
  const checkoutRequest = useRef<AbortController | null>(null);
  const checkoutTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      checkoutRequest.current?.abort();
      checkoutRequest.current = null;
      setStarting(false);
      setPayHereOrder(null);
      setStripeOrder(null);
      setStartError(null);
      setAttempt(value => value + 1);
    };
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('pageshow', restored);
      checkoutRequest.current?.abort();
      orderRequest.current?.abort();
    };
  }, []);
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
  }, [bookingId, attempt, completionReportedAt]);
  useEffect(() => {
    if (!paymentOrderOptions) return;
    const controller = new AbortController();
    setOptions(null);
    setOptionsFailed(false);
    paymentOrderOptions.list(bookingId, controller.signal).then(result => {
      if (!controller.signal.aborted) setOptions(result);
    }).catch(() => {
      if (!controller.signal.aborted) setOptionsFailed(true);
    });
    return () => controller.abort();
  }, [bookingId, attempt, completionReportedAt]);

  async function prepare(option: PaymentOrderOption) {
    if (!account?.emailVerified || !paymentOrderOptions || orderRequest.current) return;
    const controller = new AbortController();
    orderRequest.current = controller;
    setCreateStatus(null);
    setCreating(option.purpose);
    try {
      await paymentOrderOptions.create(bookingId, option.purpose, controller.signal);
      if (!controller.signal.aborted) {
        setCreateStatus({ message: paymentPurposes[option.purpose] + ' order is ready.', failed: false });
        setAttempt(value => value + 1);
      }
    } catch {
      if (!controller.signal.aborted)
        setCreateStatus({ message: 'The payment order could not be prepared. Refresh to check what is due.', failed: true });
    } finally {
      if (orderRequest.current === controller) {
        orderRequest.current = null;
        if (!controller.signal.aborted) setCreating(null);
      }
    }
  }

  async function start(order: BookingPayment, gateway: Gateway, billing?: PayHereBilling, charge?: StripeCharge) {
    if (!sandboxCheckout || checkoutRequest.current) return;
    const controller = new AbortController();
    checkoutRequest.current = controller;
    setStarting(true);
    setStartError(null);
    try {
      const launch = await sandboxCheckout.start(order, gateway, billing, window.location.origin, controller.signal, charge);
      if (!controller.signal.aborted) openSandboxCheckout(launch);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (gateway === 'stripe' && error instanceof ApiError && error.status === 409) {
          setStartError('The checkout details changed. Review the current amount before continuing.');
          setStripeQuoteVersion(version => version + 1);
        } else {
          setStartError('Sandbox checkout could not open. Refresh payment options or try again.');
        }
        setStarting(false);
        checkoutRequest.current = null;
      }
    }
  }

  function choose(order: BookingPayment, gateway: Gateway) {
    setStartError(null);
    checkoutTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (gateway === 'stripe') setStripeOrder(order);
    else setPayHereOrder(order);
  }

  function closeBilling() {
    setPayHereOrder(null);
    setStripeOrder(null);
    setStartError(null);
    requestAnimationFrame(() => checkoutTrigger.current?.focus());
  }

  const due = orders && options?.filter(option => !orders.some(order => order.purpose === option.purpose));
  const checkingDue = options === null && !optionsFailed;
  const checkoutOpen = Boolean(stripeOrder || payHereOrder);
  return <section className="sl-booking-payments" aria-labelledby={heading} aria-busy={loading || creating !== null}>
    <div className="sl-payment-heading">
      <h3 id={heading}>Payment orders</h3>
      <button type="button" className="btn-ghost" disabled={loading || starting || creating !== null} onClick={() => {
        setPayHereOrder(null); setStripeOrder(null); setStartError(null); setCreateStatus(null); setAttempt(value => value + 1);
      }}>
        Refresh payment options
      </button>
    </div>
    {starting && <p role="status">Opening sandbox checkout…</p>}
    {startError && <p role="alert">{startError}</p>}
    {createStatus && <p role={createStatus.failed ? 'alert' : 'status'}>{createStatus.message}</p>}
    {payHereOrder && <PayHereForm order={payHereOrder} busy={starting} onCancel={closeBilling}
      onSubmit={billing => void start(payHereOrder, 'payhere', billing)} />}
    {stripeOrder && <StripeCurrencyForm key={stripeOrder.id + ':' + stripeQuoteVersion} order={stripeOrder} busy={starting} onCancel={closeBilling}
      onSubmit={charge => void start(stripeOrder, 'stripe', undefined, charge)} />}
    {loading ? <p role="status">Loading payment information…</p>
      : failed ? <p role="alert">Payment information could not be loaded. Refresh to retry.</p>
        : orders?.length ? <ul className="sl-payment-orders">{orders.map(order => <PaymentRow key={order.id} order={order}
          onCheckout={choose} disabled={starting || checkoutOpen || creating !== null} />)}</ul>
          : !checkingDue && !optionsFailed && !due?.length && <p>No payment orders for this booking yet.</p>}
    {!loading && checkingDue && <p role="status">Checking amounts due…</p>}
    {!loading && optionsFailed && <p role="alert">Amounts due could not be checked. Refresh payment options to retry.</p>}
    {!loading && !failed && Boolean(due?.length) && <section className="sl-prepare-payments" aria-label="Payments due">
      <h4>Payments due</h4>
      {!account?.emailVerified && <p>Verify your email before preparing a payment order.</p>}
      <ul className="sl-payment-orders">{due?.map(option => <li key={option.purpose} className="sl-payment-order sl-payment-order-summary">
        <div><strong>{paymentPurposes[option.purpose]}</strong><p>{money.format(option.amountMinor / 100)}</p></div>
        <button type="button" className="btn-ghost sl-checkout-start" aria-label={'Prepare ' + paymentPurposes[option.purpose].toLowerCase()}
          disabled={!account?.emailVerified || creating !== null || starting || checkoutOpen}
          onClick={() => void prepare(option)}>{creating === option.purpose ? 'Preparing…' : 'Prepare order'}</button>
      </li>)}</ul>
    </section>}
  </section>;
}
