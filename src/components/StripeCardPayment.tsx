import { useRef, useState, type FormEvent } from 'react';
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from '@stripe/react-stripe-js/checkout';
import { loadStripe } from '@stripe/stripe-js/pure';
import type { StripeCheckoutElementsSdkOptions } from '@stripe/stripe-js';
import { LockKeyhole, RotateCw } from 'lucide-react';
import PaymentCardPreview from './PaymentCardPreview';

const key = import.meta.env.VITE_STRIPE_TEST_PUBLISHABLE_KEY?.trim() ?? '';
export const stripeCardConfigured = /^pk_test_[A-Za-z0-9_]+$/.test(key ?? '');
let stripePromise: ReturnType<typeof loadStripe> | undefined;

function CardPaymentForm({ amount, email, onBusy, onConfirmed }: {
  amount: string;
  email?: string;
  onBusy: (busy: boolean) => void;
  onConfirmed: () => void;
}) {
  const checkout = useCheckoutElements();
  const [flipped, setFlipped] = useState(false);
  const [elementReady, setElementReady] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inFlight = useRef(false);
  const session = checkout.type === 'success' ? checkout.checkout : null;

  async function pay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session?.canConfirm || !elementReady || flipped || inFlight.current) return;
    inFlight.current = true;
    setSubmitting(true);
    onBusy(true);
    setMessage(null);
    try {
      const result = await session.confirm({ redirect: 'if_required', email });
      if (result.type === 'error') setMessage(result.error.message);
      else onConfirmed();
    } catch {
      setMessage('Stripe could not confirm the result. Check the order before trying again.');
    } finally {
      inFlight.current = false;
      setSubmitting(false);
      onBusy(false);
    }
  }

  return <form onSubmit={pay} className="mx-auto flex w-full max-w-[500px] flex-col gap-4 px-4 py-6 sm:px-8">
    <PaymentCardPreview flipped={flipped} name="STAGELINK" frontContent={
      <PaymentElement options={{ layout: 'tabs' }} onReady={() => setElementReady(true)}
        onLoadError={() => setMessage('Stripe card fields could not load. Close checkout and try again.')} />
    } />
    <button type="button" className="flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl text-sm text-violet-200 hover:text-white focus-visible:outline-2"
      disabled={submitting} onClick={() => setFlipped(value => !value)}>
      <RotateCw size={15} aria-hidden="true" /> {flipped ? 'Show card front' : 'Show card back'}
    </button>
    {checkout.type === 'loading' && <p role="status" className="text-sm text-slate-300">Loading Stripe card fields…</p>}
    {checkout.type === 'error' && <p role="alert" className="text-sm text-rose-200">Stripe checkout could not load. Close checkout and try again.</p>}
    {message && <p role="alert" className="text-sm text-rose-200">{message}</p>}
    <button type="submit" className="btn-primary flex min-h-11 items-center justify-center gap-2"
      disabled={submitting || flipped || !elementReady || !session?.canConfirm}>
      <LockKeyhole size={16} aria-hidden="true" /> {submitting ? 'Confirming payment…' : 'Pay ' + amount}
    </button>
  </form>;
}

export default function StripeCardPayment({ clientSecret, email, ...props }: {
  clientSecret: string;
} & Parameters<typeof CardPaymentForm>[0]) {
  const [options] = useState<StripeCheckoutElementsSdkOptions>(() => ({
    clientSecret,
    defaultValues: { email },
    elementsOptions: {
      appearance: {
        theme: 'night',
        variables: {
          colorBackground: '#11285e', colorText: '#f8fafc', colorTextSecondary: '#dbeafe',
          colorPrimary: '#c4b5fd', colorDanger: '#ffb1ba', borderRadius: '10px',
        },
      },
    },
  }));
  stripePromise ??= loadStripe(key);
  return <CheckoutElementsProvider stripe={stripePromise} options={options}>
    <CardPaymentForm {...props} email={email} />
  </CheckoutElementsProvider>;
}
