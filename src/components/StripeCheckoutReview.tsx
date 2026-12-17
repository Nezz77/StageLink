import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, RotateCw, ShieldCheck, X } from 'lucide-react';
import {
  paymentCurrencies, paymentPurposes, sandboxCheckout, type BookingPayment, type StripeCharge,
} from '../lib/connectedBookingPayments';
import PaymentCardPreview from './PaymentCardPreview';
import PaymentGlass from './PaymentGlass';
import { ApiError } from '../lib/apiTransport';
import StripeCardPayment, { stripeCardConfigured } from './StripeCardPayment';
import '../checkout.css';

const rateTime = new Intl.DateTimeFormat('en-LK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo',
});

function formatCharge({ amountMinor, currency }: StripeCharge) {
  return new Intl.NumberFormat('en-LK', { style: 'currency', currency, currencyDisplay: 'code' })
    .format(amountMinor / 100);
}

export default function StripeCheckoutReview({ order, email, onCancel, onPaymentSettled }: {
  order: BookingPayment;
  email?: string;
  onCancel: () => void;
  onPaymentSettled: () => void;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [flipped, setFlipped] = useState(false);
  const [quote, setQuote] = useState<{
    options: StripeCharge[]; rateUpdatedAt: string | null;
  } | null>(null);
  const [currency, setCurrency] = useState('LKR');
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [quoteVersion, setQuoteVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState('');
  const [session, setSession] = useState<{ clientSecret: string; amount: string } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [paymentStatus, setPaymentStatus] = useState<BookingPayment['status'] | null>(null);
  const [statusCheck, setStatusCheck] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const startRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    return () => {
      startRequest.current?.abort();
      panel?.close();
    };
  }, []);

  useEffect(() => { title.current?.focus(); }, [session, submitted]);

  useEffect(() => {
    if (!sandboxCheckout) return;
    const controller = new AbortController();
    sandboxCheckout.stripeCurrencies(order, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (!result) {
        setQuoteFailed(true);
        return;
      }
      setQuote(result);
      setCurrency(current => result.options.find(option => option.currency === current)?.currency ?? result.options[0]!.currency);
    }).catch(() => { if (!controller.signal.aborted) setQuoteFailed(true); });
    return () => controller.abort();
  }, [order, quoteVersion]);

  useEffect(() => {
    if (!submitted || !sandboxCheckout) return;
    const api = sandboxCheckout;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checks = 0;

    async function check() {
      try {
        const { status } = await api.status(order.id, controller.signal);
        if (controller.signal.aborted) return;
        if (status !== 'open' && status !== 'pending') {
          setPaymentStatus(status);
          setWaiting(false);
          onPaymentSettled();
          return;
        }
      } catch {
        if (controller.signal.aborted) return;
      }
      if (++checks < 10) timer = setTimeout(check, 1800);
      else setWaiting(false);
    }

    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [order.id, submitted, statusCheck, onPaymentSettled]);

  async function openCard(charge: StripeCharge) {
    if (!sandboxCheckout || !stripeCardConfigured || startRequest.current) return;
    setFlipped(false);
    const controller = new AbortController();
    startRequest.current = controller;
    setBusy(true);
    setCheckoutError('');
    try {
      const result = await sandboxCheckout.startEmbeddedStripe(order, controller.signal, charge);
      if (!controller.signal.aborted) setSession({ ...result, amount: formatCharge(charge) });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.code === 'STRIPE_CURRENCY_QUOTE_CHANGED') {
        setCheckoutError('The amount changed. Review the updated currency and total.');
        setQuote(null);
        setQuoteFailed(false);
        setQuoteVersion(value => value + 1);
      } else if (error instanceof ApiError && error.code === 'STRIPE_CHECKOUT_MODE_LOCKED') {
        setCheckoutError('This order has an earlier Stripe session. In-app card entry is available on a new payment order.');
      } else {
        setCheckoutError('Stripe checkout could not open. Refresh payment options and try again.');
      }
    } finally {
      if (startRequest.current === controller) {
        startRequest.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  const selected = quote?.options.find(option => option.currency === currency);
  const hasForeignCurrency = quote?.options.some(option => option.currency !== 'LKR');
  return <dialog ref={dialog} className="sl-checkout-dialog" aria-labelledby={heading} onCancel={event => {
    event.preventDefault();
    event.stopPropagation();
    if (!busy) onCancel();
  }}>
    <div className="checkout-surface bg-[#07090f] text-white">
      <PaymentGlass className="rounded-[26px]">
        <header className="sl-checkout-header">
          <div>
            <span className="sl-checkout-eyebrow"><ShieldCheck size={14} aria-hidden="true" /> STRIPE TEST MODE</span>
            <h2 id={heading} ref={title} tabIndex={-1}>{submitted ? 'Payment status' : session ? 'Enter card details' : 'Review your payment'}</h2>
            <p>{paymentPurposes[order.purpose]}</p>
          </div>
          <button type="button" className="sl-checkout-close" aria-label="Close checkout" disabled={busy} onClick={onCancel}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {submitted ? <div className="mx-auto flex max-w-[500px] flex-col gap-4 px-5 py-8">
          <p role="status">
            {paymentStatus === 'paid' ? 'Payment confirmed.' : paymentStatus === 'review' ? 'Payment is under review.'
              : paymentStatus === 'failed' || paymentStatus === 'cancelled' ? 'This payment order did not complete.'
              : waiting ? 'Waiting for StageLink to confirm the payment…' : 'StageLink is still waiting for payment confirmation.'}
          </p>
          {!paymentStatus && !waiting && <button type="button" className="btn-ghost" onClick={() => {
            setWaiting(true);
            setStatusCheck(value => value + 1);
          }}>Check payment status</button>}
          <button type="button" className="btn-primary" onClick={onCancel}>Back to booking</button>
        </div> : session ? <StripeCardPayment clientSecret={session.clientSecret} amount={session.amount} email={email}
          onBusy={setBusy} onConfirmed={() => {
            setSession(null);
            setWaiting(true);
            setSubmitted(true);
          }} /> : <div className="mx-auto grid max-w-[960px] items-center gap-7 px-5 py-7 sm:px-8 sm:py-10 md:grid-cols-2 md:gap-10">
          <div className="relative mx-auto w-full max-w-[390px] pb-11">
            <PaymentCardPreview flipped={flipped} name="STAGELINK" />
            <button type="button"
              className="absolute inset-0 flex cursor-pointer items-end justify-center gap-2 rounded-[20px] pb-2 text-xs font-medium text-violet-200 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-violet-300"
              onClick={() => setFlipped(value => !value)}>
              <RotateCw size={14} aria-hidden="true" /> {flipped ? 'Show card front' : 'Show card back'}
            </button>
          </div>
          <form className="flex min-w-0 flex-col gap-4" onSubmit={event => {
            event.preventDefault();
            if (selected && !busy) void openCard(selected);
          }}>
            <div>
              <p className="text-sm text-slate-300">Order amount</p>
              <p className="mt-1 text-2xl font-semibold text-white">
                {formatCharge({ currency: 'LKR', amountMinor: order.amountMinor })}
              </p>
            </div>
            {quoteFailed ? <p role="alert">Currency options could not be loaded. Close checkout and try again.</p>
              : !quote && <p role="status">Checking payment currencies…</p>}
            {quote && selected && <>
              {quote.options.length > 1 && <label className="flex flex-col gap-2 text-sm text-slate-300">Payment currency
                <select className="min-h-11 rounded-xl border border-violet-300/30 bg-[#131020] px-3 text-white" value={currency}
                  disabled={busy} onChange={event => setCurrency(event.target.value)}>
                  {quote.options.map(option => <option key={option.currency} value={option.currency}>
                    {paymentCurrencies[option.currency]} ({option.currency})
                  </option>)}
                </select>
              </label>}
              {selected.currency !== 'LKR' && <p role="status">Stripe test charge · <strong>{formatCharge(selected)}</strong></p>}
              {hasForeignCurrency && <p className="text-xs text-slate-300">
                <a className="underline" href="https://www.exchangerate-api.com" target="_blank" rel="noreferrer">Rates By Exchange Rate API</a>
                {quote.rateUpdatedAt && <> · <time dateTime={quote.rateUpdatedAt}>{rateTime.format(new Date(quote.rateUpdatedAt))} (Sri Lanka time)</time></>}
              </p>}
            </>}
            {checkoutError && <p role="alert" className="text-sm text-rose-200">{checkoutError}</p>}
            {!stripeCardConfigured && <p role="status" className="text-sm text-slate-300">In-app Stripe test payments are awaiting setup.</p>}
            <button type="submit" className="btn-primary flex min-h-11 items-center justify-center gap-2" disabled={busy || !selected || !stripeCardConfigured}>
              {busy ? 'Preparing card payment…' : 'Continue to card details'} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
        </div>}
      </PaymentGlass>
    </div>
  </dialog>;
}
