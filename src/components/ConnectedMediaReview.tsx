import { useEffect, useRef, useState, type FormEvent } from 'react';
import { connectedPortfolio, type PortfolioReviewItem } from '../lib/connectedPortfolio';
import ConnectedPortfolioPreview from './ConnectedPortfolioPreview';
import { Empty, Notice, Panel } from './DashboardUI';

export default function ConnectedMediaReview() {
  const [items, setItems] = useState<PortfolioReviewItem[] | null>(null);
  const [selected, setSelected] = useState<PortfolioReviewItem | null>(null);
  const [preview, setPreview] = useState<PortfolioReviewItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const working = useRef<AbortController | null>(null);
  const failure = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not update the review.';

  useEffect(() => {
    if (!connectedPortfolio) return;
    const controller = new AbortController();
    setError('');
    connectedPortfolio.queue(controller.signal).then(value => {
      if (!controller.signal.aborted) setItems(value);
    }).catch(issue => { if (!controller.signal.aborted) setError(failure(issue)); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => () => { working.current?.abort(); }, []);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !connectedPortfolio || working.current) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement)) return;
    const approved = submitter.value === 'approve';
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) { setError('Enter a review reason of at least 10 characters.'); return; }
    const controller = new AbortController();
    working.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await connectedPortfolio.review(selected, approved, reason, controller.signal);
      if (controller.signal.aborted) return;
      setItems(items => items?.filter(item => item.id !== selected.id) ?? []);
      setSelected(null);
      setNotice(approved ? 'Portfolio media approved.' : 'Changes requested. The provider can revise and resubmit.');
      setAttempt(value => value + 1);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (working.current === controller) working.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <div className="mg-page" aria-busy={busy}>
    <header className="sl-intro"><div><h1>Media review</h1><p>Review provider media before it appears in the public portfolio.</p></div></header>
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    <Panel title="Pending portfolio items">
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setSelected(null); setAttempt(value => value + 1); }}>Refresh media queue</button>
      {!items && !error && <p role="status">Loading media queue…</p>}
      {items?.length === 0 && <Empty title="No pending media." />}
      {items?.map(item => <article className="mg-suggestion" key={item.id}>
        <h3>{item.caption}</h3><p>{item.ownerName} · {item.kind === 'artist' ? 'Artist' : 'Rental provider'}</p>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setSelected(item); setError(''); }}>Review {item.caption}</button>
      </article>)}
    </Panel>
    {selected && <Panel title={'Review ' + selected.caption}>
      <p>{selected.transcript || 'The provider did not add a description.'}</p>
      <button className="btn-ghost" type="button" onClick={() => setPreview(selected)}>Open media preview</button>
      <form key={selected.id} onSubmit={review}>
        <label className="mg-field">Decision reason<textarea name="reason" required minLength={10} maxLength={2000} rows={3} disabled={busy} /></label>
        <div className="mg-actions">
          <button type="submit" className="btn-ghost" value="changes" disabled={busy}>Request changes</button>
          <button type="submit" className="btn-primary" value="approve" disabled={busy}>Approve portfolio item</button>
        </div>
      </form>
    </Panel>}
    {preview && <ConnectedPortfolioPreview key={preview.id} item={preview} onClose={() => setPreview(null)} />}
  </div>;
}
