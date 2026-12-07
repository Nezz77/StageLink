import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { adminPayments, payoutBlocks, type PaymentBooking, type PayoutPreparation } from '../lib/connectedAdminPayments';
import { Badge, Modal, Notice } from './DashboardUI';

const amount = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const time = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const money = (minor: number) => amount.format(minor / 100);
const message = (cause: unknown) => cause instanceof ApiError ? cause.message : 'The payout could not be checked or updated. Try again.';
const staleCodes = [
  'PAYOUT_HOLD_CHANGED', 'PAYOUT_AMOUNTS_CHANGED', 'PAYOUT_NOT_ELIGIBLE', 'PAYOUT_ALREADY_RESERVED',
  'PAYOUT_PROVIDER_VERIFICATION_REQUIRED', 'DESTINATION_NOT_APPROVED',
];

export default function ConnectedPayoutPreparation({ booking, onChange }: {
  booking: PaymentBooking; onChange: (value: PayoutPreparation) => void;
}) {
  const [data, setData] = useState<PayoutPreparation | null>(null);
  const [action, setAction] = useState<'hold' | 'reserve' | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const held = data?.hold?.held ?? false;
  const holdTitle = held ? 'Release payout hold' : 'Place payout hold';

  const refresh = useCallback(async () => {
    if (!adminPayments || read.current) return;
    const controller = new AbortController();
    read.current = controller;
    setLoading(true);
    setError('');
    try {
      const value = await adminPayments.preparePayout(booking, controller.signal);
      if (!controller.signal.aborted) {
        setData(value);
        onChange(value);
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(message(cause));
    } finally {
      if (read.current === controller) read.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [booking, onChange]);

  useEffect(() => {
    void refresh();
    return () => {
      read.current?.abort();
      read.current = null;
      write.current?.abort();
      write.current = null;
    };
  }, [refresh]);

  function open(next: 'hold' | 'reserve') {
    setSaveError('');
    setNotice('');
    setAction(next);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!adminPayments || !action || !data || write.current) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (action === 'hold' && !reason) { setSaveError('Enter a reason for this hold change.'); return; }
    const controller = new AbortController();
    write.current = controller;
    const { signal } = controller;
    setSaving(true);
    setSaveError('');
    try {
      if (action === 'hold') {
        await adminPayments.setPayoutHold(booking.bookingId, data.hold?.revision ?? 0, !held, reason, signal);
      } else {
        if (!data.offer) return;
        await adminPayments.reservePayout(booking, data.offer, signal);
      }
      if (!signal.aborted) {
        setNotice(action === 'reserve' ? 'Sandbox payout reserved.' : held ? 'Payout hold released.' : 'Payout hold placed.');
        setAction(null);
        void refresh();
      }
    } catch (cause) {
      if (signal.aborted) return;
      if (cause instanceof ApiError && staleCodes.includes(cause.code)) {
        setNotice(message(cause));
        setAction(null);
        void refresh();
      } else setSaveError(message(cause));
    } finally {
      if (write.current === controller) write.current = null;
      if (!signal.aborted) setSaving(false);
    }
  }

  return <section className="sl-conversation-form" aria-label="Service payout preparation">
    <h4>Service payout preparation</h4>
    <div className="mg-actions">
      <button className="btn-ghost" type="button" disabled={loading || saving} onClick={() => void refresh()}>Refresh payout preparation</button>
      {data && !error && <button type="button" className="btn-ghost" disabled={loading || saving} onClick={() => open('hold')}>{holdTitle}</button>}
    </div>
    {loading && <p role="status">Checking payout eligibility…</p>}
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    {data?.hold && <div className="mg-notice">
      <Badge value={held ? 'pending' : 'live'}>{held ? 'Hold active' : 'Hold released'}</Badge>
      <p>Revision {data.hold.revision} · {time.format(new Date(data.hold.createdAt))} (Sri Lanka time)</p>
      <p className="break-words">{data.hold.reason}</p>
    </div>}
    {data?.blockedBy && <p>{payoutBlocks[data.blockedBy]}</p>}
    {data?.offer && <div className="grid gap-2">
      <dl className="sl-quote-totals">
        <div><dt>Gross amount</dt><dd>{money(data.offer.grossMinor)}</dd></div>
        <div><dt>Platform fee</dt><dd>{money(data.offer.platformFeeMinor)}</dd></div>
        <div><dt>Provider amount</dt><dd>{money(data.offer.netMinor)}</dd></div>
        <div><dt>Approved destination revision</dt><dd>{data.offer.destinationRevision}</dd></div>
      </dl>
      <button type="button" className="btn-primary justify-self-start" disabled={loading || saving || Boolean(error)}
        onClick={() => open('reserve')}>Reserve sandbox payout</button>
    </div>}
    {data?.payout && <p>A service payout reservation is listed below.</p>}
    {action && <Modal title={action === 'hold' ? holdTitle : 'Reserve sandbox payout'} onClose={() => { if (!saving) setAction(null); }}>
      <form className="sl-conversation-form" onSubmit={submit}>
        {action === 'hold' ? <label className="mg-field">Reason<textarea name="reason" maxLength={500} rows={3} required disabled={saving} /></label> : data?.offer &&
          <p>Reserve {money(data.offer.grossMinor)} in the sandbox ledger. The provider amount is {money(data.offer.netMinor)} after a {money(data.offer.platformFeeMinor)} platform fee. Destination revision {data.offer.destinationRevision}.</p>}
        <Notice error>{saveError}</Notice>
        <button type="submit" className="btn-primary justify-self-start" disabled={saving}>
          {saving ? 'Saving…' : action === 'hold' ? holdTitle : 'Confirm sandbox reservation'}
        </button>
      </form>
    </Modal>}
  </section>;
}
