import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { completionBlock, completionReviews, type CompletionFilter, type CompletionReview } from '../lib/connectedCompletionReviews';
import { Badge, Empty, Panel } from './DashboardUI';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const displayDate = (value: string) => date.format(new Date(value));
const money = (value: number) => currency.format(value / 100);
const failure = (issue: unknown) => issue instanceof ApiError && issue.status > 0 ? issue.message : 'StageLink could not load completion reviews. Try again.';
type Queue = { items: CompletionReview[]; nextCursor: string | null };

export default function ConnectedCompletionReviews() {
  const [status, setStatus] = useState<CompletionFilter>('pending');
  const [queue, setQueue] = useState<Queue | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);

  const load = useCallback(async (cursor?: string) => {
    if (!completionReviews || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await completionReviews.list(status, cursor, controller.signal);
      if (controller.signal.aborted) return;
      setQueue(previous => ({
        items: cursor ? [...(previous?.items ?? []), ...result.items] : result.items,
        nextCursor: result.nextCursor,
      }));
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }, [status]);

  useEffect(() => {
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [load]);

  function changeStatus(next: CompletionFilter) {
    if (next === status) return;
    setQueue(null);
    setSelected(null);
    setReason('');
    setNotice('');
    setStatus(next);
  }

  async function verify(event: FormEvent<HTMLFormElement>, report: CompletionReview) {
    event.preventDefault();
    if (!completionReviews || active.current || !reason.trim() || report.verifiedAt || report.reviewBlock) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await completionReviews.verify(report, reason, controller.signal);
      if (controller.signal.aborted) return;
      setQueue(previous => previous && { ...previous, items: previous.items.filter(entry => entry.bookingId !== report.bookingId) });
      setSelected(null);
      setReason('');
      setNotice('Completion verified.');
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Completion review</h1>
      <p>Review provider-reported bookings and record the evidence for your decision.</p></div></header>
    <Panel title="Reported bookings">
      {completionReviews ? <>
        <div className="mg-actions">
          <label className="mg-field">Review status<select value={status} disabled={busy} onChange={event => changeStatus(event.target.value as CompletionFilter)}>
            <option value="pending">Awaiting verification</option><option value="verified">Verified</option>
          </select></label>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => void load()}>Refresh reports</button>
        </div>
        {error && <p className="pw-alert" role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {busy && !queue && <p role="status">Loading completion reports…</p>}
        {!busy && !error && queue?.items.length === 0 && <Empty title={status === 'pending' ? 'No reports awaiting verification' : 'No verified reports'} />}
        {queue?.items.map(report => <article className="mg-suggestion" key={report.bookingId}>
          <div className="sl-payment-heading"><h3>{report.title}</h3>
            <Badge value={report.verifiedAt ? 'live' : 'pending'}>{report.verifiedAt ? 'Verified' : 'Awaiting verification'}</Badge></div>
          <p className="mg-muted">{report.targetKind === 'gig' ? 'Performance' : 'Rental'} · {report.bookingId}</p>
          <dl className="sl-quote-totals">
            <div><dt>Scheduled end</dt><dd>{displayDate(report.endsAt)}</dd></div>
            {report.checkedInAt && <div><dt>Check-in recorded</dt><dd>{displayDate(report.checkedInAt)}</dd></div>}
            <div><dt>Completion reported</dt><dd>{displayDate(report.reportedAt)}</dd></div>
            <div><dt>Agreed price</dt><dd>{money(report.originalMinor)}</dd></div>
            <div><dt>Advance</dt><dd>{money(report.advanceMinor)}</dd></div>
            {report.overtimeMinutes > 0 && <div><dt>Overtime · {report.overtimeMinutes} min</dt><dd>{money(report.overtimeMinor)}</dd></div>}
            <div><dt>Final balance</dt><dd>{money(report.balanceMinor)}</dd></div>
          </dl>
          {report.verifiedAt && <p>Verified {displayDate(report.verifiedAt)}. {report.verificationReason}</p>}
          {report.reviewBlock && <p className="mg-muted">{completionBlock[report.reviewBlock]}</p>}
          {!report.verifiedAt && !report.reviewBlock && (selected === report.bookingId ? (
            <form className="sl-conversation-form" aria-label="Verify booking completion" onSubmit={event => void verify(event, report)}>
              <label className="mg-field">Verification reason<textarea value={reason} rows={3} maxLength={500} required disabled={busy}
                onChange={event => setReason(event.target.value)} /></label>
              <div className="mg-actions">
                <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setSelected(null); setReason(''); }}>Cancel review</button>
                <button className="btn-primary" type="submit" disabled={busy || !reason.trim()}>Verify completion</button>
              </div>
            </form>
          ) : <button type="button" className="btn-ghost" disabled={busy}
            onClick={() => { setSelected(report.bookingId); setReason(''); setNotice(''); }}>Review completion</button>)}
        </article>)}
        {queue?.nextCursor && <button className="btn-ghost" type="button" disabled={busy}
          onClick={() => void load(queue.nextCursor ?? undefined)}>Load more reports</button>}
      </> : <p>Completion reviews are unavailable on this site.</p>}
    </Panel>
  </div>;
}
