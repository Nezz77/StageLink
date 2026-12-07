import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { ApiError } from '../lib/apiTransport';
import type { BookingSummary, Journey } from '../lib/connectedBookings';
import { allocationModes, connectedDisputes, executionStates, type CaseReview, type ArbitrationExecution } from '../lib/connectedDisputes';
import ConnectedInspectionPhotos, { InspectionPhotoPreview } from './ConnectedInspectionPhotos';
import { Badge, Notice } from './DashboardUI';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const money = (minor: number) => currency.format(minor / 100);
const message = (error: unknown) => error instanceof ApiError ? error.message : 'StageLink could not complete this dispute action. Try again.';

export default function ConnectedBookingDispute({ booking, journey, onRefresh }: {
  booking: BookingSummary; journey: Journey; onRefresh: () => void;
}) {
  const { account } = useBackendAccount();
  const accountId = account?.id;
  const heading = useId();
  const subjectInput = useRef<HTMLInputElement>(null);
  const caseHeading = useRef<HTMLHeadingElement>(null);
  const submission = useRef<AbortController | null>(null);
  const [readAttempt, setReadAttempt] = useState(0);
  const [current, setCurrent] = useState<CaseReview | null>();
  const [execution, setExecution] = useState<ArbitrationExecution | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [executionError, setExecutionError] = useState('');
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [assetIds, setAssetIds] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const api = connectedDisputes;
  const canOpen = Boolean(account?.emailVerified && journey.agreed && !journey.cancelledAt);
  const decision = current?.decision;

  useEffect(() => () => submission.current?.abort(), []);
  useEffect(() => {
    if (!api || !accountId) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    api.bookingCase(booking.id, accountId, signal).then(result => {
      if (!signal.aborted) setCurrent(result);
    }).catch(issue => {
      if (!signal.aborted) setError(message(issue));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [api, booking.id, accountId, readAttempt]);

  useEffect(() => {
    if (!api || !decision) return;
    const controller = new AbortController();
    const { signal } = controller;
    setExecutionError('');
    api.execution(decision, signal).then(result => {
      if (!signal.aborted) setExecution(result);
    }).catch(issue => {
      if (!signal.aborted) setExecutionError(message(issue));
    });
    return () => controller.abort();
  }, [api, decision, readAttempt]);

  useEffect(() => {
    if (editing) subjectInput.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (notice) caseHeading.current?.focus();
  }, [notice]);

  if (!api || !accountId || ![booking.customerId, booking.providerId].includes(accountId)) return null;
  const service = api;
  const actor = accountId;
  const reload = () => setReadAttempt(attempt => attempt + 1);
  const outcome = execution?.id === decision?.id ? execution : null;
  const canSend = canOpen && !loading && !saving && !uploading && current === null &&
    subject.trim().length >= 3 && body.trim().length >= 20;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSend || submission.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    submission.current = controller;
    setSaving(true);
    setError('');
    try {
      const opened = await service.open(booking.id, actor, { subject, body, assetIds }, signal);
      if (signal.aborted) return;
      setCurrent(opened);
      setEditing(false);
      setNotice('Dispute sent for review.');
      onRefresh();
    } catch (issue) {
      if (signal.aborted) return;
      if (issue instanceof ApiError && issue.code === 'BOOKING_DISPUTE_EXISTS') {
        setEditing(false);
        reload();
      } else {
        setError(message(issue));
      }
    } finally {
      if (submission.current === controller) submission.current = null;
      if (!signal.aborted) setSaving(false);
    }
  }

  return <section className="sl-journey is-compact" aria-labelledby={heading}>
    <div className="sl-payment-heading">
      <h2 id={heading}>Booking dispute</h2>
      {!editing && <button type="button" className="btn-ghost" disabled={loading || saving} onClick={reload}>Refresh case</button>}
    </div>
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    {loading && <p role="status">Checking the booking dispute…</p>}
    {current && <div className="grid gap-3">
      <div>
        <Badge value={current.dismissedAt || decision ? 'resolved' : 'pending'}>
          {current.dismissedAt ? 'Closed without payment adjustment' : decision ? 'Decision recorded' : 'Under review'}
        </Badge>
        <h3 ref={caseHeading} tabIndex={-1} className="mt-2 break-words">{current.subject}</h3>
        <p className="pw-muted">{current.openedBy === actor ? 'Opened by you' : 'Opened by the other participant'} · {date.format(new Date(current.createdAt))}</p>
      </div>
      <p className="whitespace-pre-wrap break-words">{current.body}</p>
      {current.assetIds.length > 0 && <div className="grid gap-2">
        <h4>Your private evidence</h4>
        {current.assetIds.map((id, index) => <InspectionPhotoPreview key={id} id={id} label={'Evidence photo ' + (index + 1)} />)}
      </div>}
      {current.dismissalReason && <div><h4>Closure reason</h4><p className="whitespace-pre-wrap break-words">{current.dismissalReason}</p></div>}
      {decision && <div className="sl-conversation-form">
        <h4>{allocationModes[decision.mode]}</h4>
        <p className="whitespace-pre-wrap break-words">{decision.reason}</p>
        <dl className="sl-drawer-money">
          <div><dt>Customer refund allocation</dt><dd>{money(decision.refundMinor)}</dd></div>
          <div><dt>Provider payout allocation</dt><dd>{money(decision.payoutMinor)}</dd></div>
          <div><dt>StageLink fee allocation</dt><dd>{money(decision.feeMinor)}</dd></div>
        </dl>
        <Notice error>{executionError}</Notice>
        {outcome ? <p role="status">Sandbox payment status · {executionStates[outcome.execution]}</p>
          : !executionError && <p role="status">Checking sandbox payment status…</p>}
      </div>}
    </div>}
    {current === null && !loading && !editing && <>
      <p>No dispute has been opened for this booking.</p>
      {canOpen ? <button type="button" className="btn-ghost justify-self-start" onClick={() => {
        setError(''); setEditing(true);
      }}>Open a dispute</button>
        : !account?.emailVerified && <p className="pw-muted">Verify your email to open a dispute.</p>}
    </>}
    {current === null && editing && canOpen && <form className="sl-conversation-form" onSubmit={submit}>
      <p>The other participant and StageLink can read your subject and description. Attached photos are visible to you and the reviewing administrator.</p>
      <label className="mg-field">Subject<input ref={subjectInput} value={subject} required minLength={3} maxLength={140}
        disabled={saving} onChange={event => setSubject(event.target.value)} /></label>
      <label className="mg-field">What happened?<textarea rows={5} value={body} required minLength={20} maxLength={2000}
        disabled={saving} onChange={event => setBody(event.target.value)} /></label>
      <ConnectedInspectionPhotos disputeEvidence selected={assetIds} disabled={saving} onChange={setAssetIds} onUploading={setUploading} />
      <div className="mg-actions">
        <button type="submit" className="btn-primary" disabled={!canSend}>{saving ? 'Sending dispute…' : 'Send for review'}</button>
        <button type="button" className="btn-ghost" disabled={saving || uploading} onClick={() => {
          setEditing(false); setError('');
        }}>Cancel</button>
      </div>
    </form>}
  </section>;
}
