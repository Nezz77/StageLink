import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedBookings, type BookingSummary, type ProviderDecision } from '../lib/connectedBookings';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { Notice } from './DashboardUI';

export default function ConnectedProviderDecision({ booking, onUpdate }: {
  booking: BookingSummary; onUpdate: (updated: BookingSummary) => void;
}) {
  const { account } = useBackendAccount();
  const [decision, setDecision] = useState<ProviderDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [requiresRefresh, setRequiresRefresh] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  if (booking.providerId !== account?.id || account.activeRole !== (booking.kind === 'gig' ? 'artist' : 'renter')) return null;

  async function update(kind: 'refresh' | 'decide', selected?: ProviderDecision, reason = '') {
    if (active.current || !connectedBookings || !account) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const updated = kind === 'decide' && selected
        ? await connectedBookings.decide(booking, account.id, selected, reason, controller.signal)
        : await connectedBookings.detail(booking.id, controller.signal);
      if (updated.providerId !== account.id || updated.kind !== booking.kind) throw new Error('Unexpected booking.');
      if (!controller.signal.aborted) {
        onUpdate(updated);
        setDecision(null);
        setRequiresRefresh(false);
        setNotice(kind === 'refresh' ? 'Booking refreshed.' : selected === 'accepted' ? 'Booking request accepted.' : 'Booking request declined.');
      }
    } catch (issue) {
      if (!controller.signal.aborted) {
        setError(issue instanceof ApiError ? issue.message : 'StageLink could not update this request. Try again.');
        if (kind === 'decide' && issue instanceof ApiError && [0, 409].includes(issue.status)) setRequiresRefresh(true);
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!decision || requiresRefresh || !account?.emailVerified || booking.state !== 'held') return;
    void update('decide', decision, String(new FormData(event.currentTarget).get('reason') ?? ''));
  }

  return <section className="sl-booking-payments" aria-label="Provider decision" aria-busy={busy}>
    <div className="sl-payment-heading">
      <h3>Provider decision</h3>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => void update('refresh')}>Refresh booking</button>
    </div>
    <Notice>{notice}</Notice><Notice error>{error}</Notice>
    {requiresRefresh && <p>Refresh the booking before submitting another decision.</p>}
    {booking.state === 'accepted' && <p>The booking can move to quotation review.</p>}
    {booking.state === 'held' && !account.emailVerified && <p>Verify your provider email to decide this request.</p>}
    {booking.state === 'held' && account.emailVerified && !decision && <div className="sl-checkout-controls">
      <button type="button" className="btn-primary" disabled={busy || requiresRefresh} onClick={() => setDecision('accepted')}>Accept request</button>
      <button type="button" className="btn-ghost" disabled={busy || requiresRefresh} onClick={() => setDecision('rejected')}>Decline request</button>
    </div>}
    {booking.state === 'held' && decision && <form className="sl-checkout-request" onSubmit={confirm}>
      <p>{decision === 'accepted' ? 'StageLink checks the reservation before accepting.' : 'Declining releases this booking’s reservation.'}</p>
      <label className="mg-field">Optional note<textarea name="reason" maxLength={500} rows={3} disabled={busy} /></label>
      <div className="sl-checkout-controls">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => setDecision(null)}>Go back</button>
        <button type="submit" className="btn-primary" disabled={busy || requiresRefresh}>
          {busy ? 'Saving decision…' : decision === 'accepted' ? 'Confirm acceptance' : 'Confirm decline'}
        </button>
      </div>
    </form>}
  </section>;
}
