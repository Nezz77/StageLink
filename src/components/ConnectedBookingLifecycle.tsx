import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { ApiError } from '../lib/apiTransport';
import { bookingLifecycle, type OvertimeProposal } from '../lib/connectedBookingLifecycle';
import type { BookingSummary, Journey } from '../lib/connectedBookings';
import { parseMoney } from '../lib/quotations';

const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const money = (minor: number) => currency.format(minor / 100);
const failure = (issue: unknown) => issue instanceof ApiError && issue.status > 0 ? issue.message : 'StageLink could not complete this booking action. Try again.';
type History = { items: OvertimeProposal[]; nextVersion: number | null };
type Confirmation = { kind: 'checkIn' } | { kind: 'report' } | { kind: 'overtime'; item: OvertimeProposal; decision: 'accepted' | 'declined' };

export default function ConnectedBookingLifecycle({ booking, journey, onRefresh }: {
  booking: BookingSummary; journey: Journey; onRefresh: () => void;
}) {
  const { account } = useBackendAccount();
  const heading = useId();
  const [history, setHistory] = useState<History | null>(null);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [draftOpen, setDraftOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [clock, setClock] = useState(() => Date.now());
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ minutes: number; amount: number; key: string } | null>(null);

  const api = bookingLifecycle;
  const actorId = account?.id;
  const provider = actorId === booking.providerId;
  const showHistory = booking.kind === 'gig' && journey.checkedInAt !== null;
  const scheduled = Date.parse(booking.startsAt) <= clock && clock < Date.parse(booking.endsAt);
  const canChange = Boolean(account?.emailVerified && journey.agreed && journey.advancePaid && !journey.cancelledAt);
  const pending = history?.items.find(line => line.status === 'pending');
  const pendingOvertime = Boolean(journey.overtimePending || pending);
  const canPropose = canChange && showHistory && history !== null && !historyError && !pendingOvertime && journey.reportedAt === null;
  const canReport = provider && canChange && Boolean(journey.checkedInAt) && !journey.reportedAt && !pendingOvertime && clock >= Date.parse(booking.endsAt);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15_000);
    return () => { window.clearInterval(timer); active.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!api || !showHistory) return;
    const controller = new AbortController();
    setHistoryError('');
    api.history(booking, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setHistory(result);
    }).catch(issue => { if (!controller.signal.aborted) setHistoryError(failure(issue)); });
    return () => controller.abort();
  }, [api, booking, showHistory, journey.overtimePending, historyAttempt]);

  if (!api || !actorId || (actorId !== booking.customerId && !provider)) return null;
  const service = api;
  const actor = actorId;
  function refresh() {
    setClock(Date.now());
    setHistoryAttempt(previous => previous + 1);
    onRefresh();
  }

  function execute<T>(request: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    void request(controller.signal).then(result => {
      if (!controller.signal.aborted) apply(result);
    }).catch(issue => {
      if (controller.signal.aborted) return;
      setError(failure(issue));
      if (issue instanceof ApiError && issue.status === 409) refresh();
    }).finally(() => {
      if (active.current !== controller) return;
      active.current = null;
      setBusy(false);
    });
  }

  function submitOvertime(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canPropose) return;
    const form = new FormData(event.currentTarget);
    const minutes = Number(form.get('minutes'));
    const amount = parseMoney(String(form.get('amount') ?? ''));
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440 || amount === null) {
      setError('Enter 1 to 1,440 whole minutes and a valid amount from LKR 1 to LKR 1,000,000.');
      return;
    }
    const last = retry.current;
    const key = last?.minutes === minutes && last.amount === amount ? last.key : crypto.randomUUID();
    retry.current = { minutes, amount, key };
    execute(signal => service.propose(booking, actor, key, minutes, amount, signal), result => {
      retry.current = null;
      setDraftOpen(false);
      setHistory(current => current && { ...current, items: [result, ...current.items.filter(item => item.id !== result.id)] });
      setNotice('Overtime proposal sent.');
      refresh();
    });
  }

  function confirmAction() {
    if (!confirmation) return;
    if (confirmation.kind === 'checkIn' && provider && canChange && scheduled && !journey.checkedInAt) {
      execute(signal => service.checkIn(booking, actor, signal), () => {
        setConfirmation(null); setNotice('Venue check-in recorded.'); refresh();
      });
    } else if (confirmation.kind === 'report' && canReport) {
      execute(signal => service.report(booking, actor, signal), result => {
        setConfirmation(null);
        setNotice('Completion reported. Final balance ' + money(result.balanceMinor) + '.');
        refresh();
      });
    } else if (confirmation.kind === 'overtime' && canChange && pending?.id === confirmation.item.id &&
        pending.proposedBy !== actor && !historyError) {
      const { item, decision } = confirmation;
      execute(signal => service.decide(booking, item, actor, decision, signal), result => {
        setHistory(current => current && { ...current, items: current.items.map(entry => entry.id === result.id ? result : entry) });
        setConfirmation(null); setNotice(decision === 'accepted' ? 'Overtime accepted.' : 'Overtime declined.'); refresh();
      });
    }
  }

  function older() {
    const cursor = history?.nextVersion;
    if (!cursor) return;
    execute(signal => service.history(booking, cursor, signal), page => {
      setHistory(current => current && { nextVersion: page.nextVersion,
        items: [...current.items, ...page.items.filter(item => !current.items.some(existing => existing.id === item.id))] });
    });
  }

  if (!journey.agreed || journey.cancelledAt || (!provider && !showHistory)) return null;
  const confirmLabel = confirmation?.kind === 'checkIn' ? 'Confirm check-in'
    : confirmation?.kind === 'report' ? 'Confirm completion'
      : confirmation?.kind === 'overtime' && confirmation.decision === 'accepted' ? 'Confirm overtime' : 'Confirm decline';
  const stillEligible = confirmation?.kind === 'checkIn' ? canChange && scheduled && !journey.checkedInAt
    : confirmation?.kind === 'report' ? canReport
      : confirmation?.kind === 'overtime' && canChange && !historyError && pending?.id === confirmation.item.id && pending.proposedBy !== actor;
  return <section className="sl-booking-payments sl-lifecycle" aria-labelledby={heading} aria-busy={busy}>
    <div className="sl-payment-heading">
      <h3 id={heading}>{provider ? 'Booking actions' : 'Performance updates'}</h3>
      <button className="btn-ghost" type="button" onClick={refresh} disabled={busy}>Refresh booking status</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {provider && !journey.checkedInAt && <div className="sl-checkout-controls">
      <button className="btn-primary" type="button" disabled={busy || !canChange || !scheduled || Boolean(confirmation)}
        onClick={() => setConfirmation({ kind: 'checkIn' })}>Record venue check-in</button>
      <p className="pw-muted">{!journey.advancePaid ? 'Check-in opens after StageLink confirms the advance payment.' : 'Check in during the scheduled event.'}</p>
    </div>}
    {showHistory && <div className="sl-conversation-form">
      <h4>Overtime</h4>
      {historyError ? <p role="alert">{historyError}</p> : !history ? <p role="status">Loading overtime proposals…</p> :
        history.items.length === 0 ? <p className="pw-muted">No overtime has been proposed.</p> :
          <ul className="sl-quote-prices">{history.items.map(item => <li key={item.id}>
            <span>{item.minutes} minutes · {money(item.amountMinor)}<small>{item.proposedBy === actor ? 'You' : provider ? 'Customer' : 'Provider'} · {item.status}</small></span>
            {canChange && !confirmation && item.status === 'pending' && item.proposedBy !== actor && <div className="sl-checkout-controls">
              <button type="button" className="btn-primary" disabled={busy} onClick={() => setConfirmation({ kind: 'overtime', item, decision: 'accepted' })}>Accept overtime</button>
              <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirmation({ kind: 'overtime', item, decision: 'declined' })}>Decline overtime</button>
            </div>}
          </li>)}</ul>}
      {history?.nextVersion && <button className="btn-ghost" type="button" disabled={busy} onClick={older}>Load earlier overtime</button>}
      {draftOpen ? <form className="sl-conversation-form" aria-label="Overtime proposal" onSubmit={submitOvertime}>
        <label className="mg-field">Additional time (minutes)<input type="number" name="minutes" min={1} max={1440} required disabled={busy} /></label>
        <label className="mg-field">Additional amount (LKR)<input name="amount" inputMode="decimal" maxLength={10} required disabled={busy} /></label>
        <div className="sl-checkout-controls">
          <button className="btn-ghost" type="button" disabled={busy} onClick={() => setDraftOpen(false)}>Cancel proposal</button>
          <button className="btn-primary" type="submit" disabled={busy || !canPropose}>Send overtime proposal</button>
        </div>
      </form> : canPropose && !confirmation && <button className="btn-ghost" type="button" disabled={busy} onClick={() => setDraftOpen(true)}>Propose overtime</button>}
    </div>}
    {provider && journey.checkedInAt && !journey.reportedAt && <div className="sl-checkout-controls">
      <button className="btn-primary" type="button" disabled={busy || !canReport || Boolean(confirmation)}
        onClick={() => setConfirmation({ kind: 'report' })}>Report completion</button>
      <p className="pw-muted">{pendingOvertime ? 'Resolve the pending overtime proposal first.' : 'Report completion after the scheduled event and any approved overtime.'}</p>
    </div>}
    {confirmation && <section className="sl-conversation-form" aria-label="Confirm booking action">
      <h4>{confirmLabel}</h4>
      <p>{confirmation.kind === 'checkIn' ? 'Confirm that you have arrived for this booking.' :
        confirmation.kind === 'report' ? 'Confirm that the booking is complete. StageLink will calculate any final balance.' :
          confirmation.decision === 'accepted' ? `Add ${confirmation.item.minutes} minutes and ${money(confirmation.item.amountMinor)} to the booking.` :
            'Decline this proposal and keep the currently agreed time and price.'}</p>
      <div className="sl-checkout-controls">
        <button className="btn-ghost" type="button" disabled={busy} onClick={() => setConfirmation(null)}>Go back</button>
        <button className="btn-primary" type="button" disabled={busy || !stillEligible} onClick={confirmAction}>{confirmLabel}</button>
      </div>
    </section>}
  </section>;
}
