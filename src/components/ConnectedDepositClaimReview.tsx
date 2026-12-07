import { useEffect, useRef, useState, type FormEvent } from 'react';
import { depositClaims, type ClaimEvidence, type DepositClaim } from '../lib/connectedDepositClaims';
import { conditions } from '../lib/connectedRentalInspections';
import { ClaimDetails, claimError, depositAmount } from './ConnectedDepositClaim';
import { InspectionPhotoPreview } from './ConnectedInspectionPhotos';
import ConfirmDialog from './ConfirmDialog';
import { Empty, Notice, Panel } from './DashboardUI';

const date = new Intl.DateTimeFormat('en-LK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo',
});

function ClaimReview({ claim, onResolve }: { claim: DepositClaim; onResolve: (claim: DepositClaim) => void }) {
  const [evidence, setEvidence] = useState<ClaimEvidence | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [decision, setDecision] = useState<'approve' | 'refund' | ''>('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!depositClaims) return;
    const controller = new AbortController();
    setLoadError('');
    depositClaims.evidence(claim, controller.signal).then(result => {
      if (!controller.signal.aborted) setEvidence(result);
    }).catch(issue => { if (!controller.signal.aborted) setLoadError(claimError(issue)); });
    return () => controller.abort();
  }, [claim, attempt]);

  const preview = (event: FormEvent) => {
    event.preventDefault();
    if (evidence && decision && reason.trim().length >= 10) setConfirm(true);
  };
  const save = async () => {
    setConfirm(false);
    if (!depositClaims || !evidence || !decision || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setSaving(true);
    setError('');
    try {
      const result = await depositClaims.resolve(claim, decision === 'approve', reason, controller.signal);
      if (!controller.signal.aborted) onResolve(result);
    } catch (issue) {
      if (!controller.signal.aborted) setError(claimError(issue));
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  };
  const deduction = decision === 'approve' ? claim.proposedMinor : 0;
  return <div className="grid gap-3">
    <Notice error>{loadError}</Notice>
    <Notice error>{error}</Notice>
    {loadError && <button className="btn-ghost justify-self-start" type="button" onClick={() => setAttempt(value => value + 1)}>Retry return evidence</button>}
    {!evidence && !loadError && <p role="status">Loading acknowledged return evidence…</p>}
    {evidence && <section className="sl-conversation-form" aria-label="Acknowledged return evidence">
      <h4>{evidence.title}</h4>
      <p>Return report {claim.reportRevision} · Acknowledged {date.format(new Date(evidence.acknowledgedAt))} (Sri Lanka time)</p>
      <ul className="grid gap-2">
        {evidence.units.map(unit => <li key={unit.id}><strong>{unit.serial}</strong> · {conditions[unit.condition]}
          {unit.notes && <p className="break-words">{unit.notes}</p>}</li>)}
        {evidence.accessories.map((item, i) => <li key={i}>{item.name} · {item.present ? 'Present' : 'Missing'}</li>)}
      </ul>
      {evidence.notes && <p className="whitespace-pre-wrap break-words">{evidence.notes}</p>}
      {evidence.photoIds.map((id, i) => <InspectionPhotoPreview key={id} id={id} label={'Return evidence photo ' + (i + 1)} />)}
      <form onSubmit={preview}>
        <fieldset disabled={saving || Boolean(loadError)} className="grid gap-3">
          <legend>Deposit decision</legend>
          <label className="mg-field">Decision<select value={decision} required onChange={event => setDecision(event.target.value as typeof decision)}>
            <option value="">Choose decision</option>
            {claim.proposedMinor > 0 && <option value="approve">Approve proposed deduction</option>}
            <option value="refund">{claim.depositMinor ? 'Refund full deposit' : 'Resolve without a deduction'}</option>
          </select></label>
          {decision && <dl className="sl-quote-totals">
            <div><dt>Deduction</dt><dd>{depositAmount(deduction)}</dd></div>
            <div><dt>Refund</dt><dd>{depositAmount(claim.depositMinor - deduction)}</dd></div>
          </dl>}
          <label className="mg-field">Resolution reason<textarea rows={3} minLength={10} maxLength={2000} required value={reason}
            onChange={event => setReason(event.target.value)} /></label>
          <button className="btn-primary justify-self-start" type="submit" disabled={!decision || reason.trim().length < 10}>Review deposit decision</button>
        </fieldset>
      </form>
    </section>}
    {confirm && <ConfirmDialog title="Record this deposit decision?" confirm="Record deposit decision" onClose={() => setConfirm(false)}
      onConfirm={() => void save()}>
      {claim.depositMinor > 0
        ? 'The decision reserves ' + depositAmount(deduction) + ' for the provider and ' + depositAmount(claim.depositMinor - deduction) + ' for the customer.'
        : 'The claim will close with a zero refund and deduction.'}
    </ConfirmDialog>}
  </div>;
}

export default function ConnectedDepositClaimReview() {
  const [queue, setQueue] = useState<{ items: DepositClaim[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [latest, setLatest] = useState<DepositClaim | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(true);
  const [page, setPage] = useState<{ after?: string }>({});
  useEffect(() => {
    if (!depositClaims) return;
    const controller = new AbortController();
    setPending(true);
    setError('');
    depositClaims.queue(page.after, controller.signal).then(result => {
      if (!controller.signal.aborted) setQueue(current => ({
        items: page.after ? [...(current?.items ?? []), ...result.items] : result.items, nextCursor: result.nextCursor,
      }));
    }).catch(issue => {
      if (!controller.signal.aborted) setError(claimError(issue));
    }).finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  }, [page]);
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Rental deposit claims</h1>
      <p>Review the customer’s response and the acknowledged return before recording a decision.</p></div></header>
    <Panel title="Claims awaiting review" action={<button type="button" className="btn-ghost" disabled={pending}
      onClick={() => { setSelected(null); setPage({}); }}>Refresh deposit claims</button>}>
      {!depositClaims && <Notice error>StageLink could not connect to the claims queue.</Notice>}
      <Notice error>{error}</Notice>
      {depositClaims && pending && <p role="status">Loading claims awaiting review…</p>}
      {!pending && !error && queue?.items.length === 0 && <Empty title="No deposit claims awaiting review" />}
      {queue?.items.map(claim => <article className="mg-suggestion" key={claim.id}>
        <h3>Rental claim {claim.id.slice(-8).toUpperCase()}</h3>
        <p className="mg-muted break-all">Booking {claim.bookingId}</p>
        <ClaimDetails claim={claim} />
        <button type="button" className="btn-ghost justify-self-start" aria-expanded={selected === claim.id} disabled={pending}
          onClick={() => setSelected(current => current === claim.id ? null : claim.id)}>{selected === claim.id ? 'Close return evidence' : 'Review return evidence'}</button>
        {selected === claim.id && <ClaimReview claim={claim} onResolve={result => {
          setLatest(result);
          setSelected(null);
          setQueue(current => current && { ...current, items: current.items.filter(item => item.id !== result.id) });
        }} />}
      </article>)}
      {queue?.nextCursor && !error && <button type="button" className="btn-ghost justify-self-start" disabled={pending}
        onClick={() => setPage({ after: queue.nextCursor ?? undefined })}>Load more deposit claims</button>}
    </Panel>
    {latest && <Panel title="Last decision recorded"><ClaimDetails claim={latest} /></Panel>}
  </div>;
}
