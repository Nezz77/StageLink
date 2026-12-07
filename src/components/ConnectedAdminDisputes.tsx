import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  allocationModes, calculateAllocation, connectedDisputes, executionStates, refundStates,
  type AllocationAmounts, type AllocationMode, type ArbitrationAllocation, type ArbitrationExecution, type CaseReview, type DisputeQueue,
} from '../lib/connectedDisputes';
import { InspectionPhotoPreview } from './ConnectedInspectionPhotos';
import { Badge, Empty, Modal, Notice, Panel } from './DashboardUI';

const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const amount = (minor: number) => money.format(minor / 100);
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const errorText = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not complete this dispute request.';

function AllocationTotals({ amounts }: { amounts: AllocationAmounts }) {
  return <dl className="sl-quote-totals">
    <div><dt>Held service funds</dt><dd>{amount(amounts.heldMinor)}</dd></div>
    <div><dt>Customer refund</dt><dd>{amount(amounts.refundMinor)}</dd></div>
    <div><dt>Provider payout</dt><dd>{amount(amounts.payoutMinor)}</dd></div>
    <div><dt>Platform fee</dt><dd>{amount(amounts.feeMinor)}</dd></div>
  </dl>;
}

function Settlement({ decision, openPayments }: { decision: ArbitrationAllocation; openPayments: () => void }) {
  const [execution, setExecution] = useState<ArbitrationExecution | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connectedDisputes) return;
    const controller = new AbortController();
    setError('');
    connectedDisputes.execution(decision, controller.signal).then(result => {
      if (!controller.signal.aborted) setExecution(result);
    }).catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)); });
    return () => controller.abort();
  }, [decision, attempt]);
  return <Panel title="Recorded allocation">
    <div className="sl-payment-heading"><h3>{allocationModes[decision.mode]}</h3>
      <Badge value={execution?.execution ?? decision.execution}>{executionStates[execution?.execution ?? decision.execution]}</Badge></div>
    <AllocationTotals amounts={decision} />
    <p className="whitespace-pre-wrap">{decision.reason}</p>
    <p>{date.format(new Date(decision.createdAt))} · Sri Lanka time</p>
    <Notice error>{error}</Notice>
    <ul>{execution?.refundItems.filter(item => item.refundMinor > 0).map(item => <li key={item.orderId}>
      {amount(item.refundMinor)} of {amount(item.capturedMinor)} · {item.stripeRefundState ? 'Stripe ' + refundStates[item.stripeRefundState] :
        item.payHereRefundState ? 'PayHere ' + refundStates[item.payHereRefundState] : 'Awaiting refund execution'}
    </li>)}</ul>
    {execution?.stripeFeeState && <p>Stripe fee · {execution.stripeFeeState === 'settled' ? 'Settled' : 'Review required'}</p>}
    <div className="mg-actions">
      <button className="btn-ghost" type="button" onClick={() => setAttempt(value => value + 1)}>Refresh settlement status</button>
      <button className="btn-ghost" type="button" onClick={openPayments}>Open booking payments</button>
    </div>
  </Panel>;
}

function DecisionEditor({ review, onClose, onSaved }: {
  review: CaseReview; onClose: () => void; onSaved: (value: CaseReview, notice: string) => void;
}) {
  const [mode, setMode] = useState<AllocationMode>('refund');
  const [refund, setRefund] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  let totals: AllocationAmounts | null = null;
  let warning = '';
  try { totals = calculateAllocation(review, mode, refund); }
  catch (issue) { warning = errorText(issue); }
  if (totals?.payoutMinor && review.destinationRevision === null) {
    warning = 'This allocation requires an approved payout destination and provider identity for the booking role.';
  }
  const canReview = !warning && Boolean(totals) && reason.trim().length >= 10 && evidence;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canReview && !active.current) { setError(''); setConfirm(true); }
  }
  async function save() {
    if (!connectedDisputes || !totals || !canReview || !confirm || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const decision = await connectedDisputes.decide(review, mode, totals, reason.trim(), controller.signal);
      if (!controller.signal.aborted) onSaved({ ...review, eligibleHeldMinor: null, feeLimitMinor: null, destinationRevision: null, decision },
        'Arbitration decision recorded. Funds are reserved for settlement.');
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorText(issue));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Modal title={confirm ? 'Confirm this allocation' : 'Allocate held funds'} onClose={() => { if (!busy) onClose(); }}>
    {confirm && totals ? <>
      <p>{allocationModes[mode]}</p>
      <AllocationTotals amounts={totals} />
      <p className="whitespace-pre-wrap">{reason.trim()}</p>
      <p>Recording this decision reserves the allocated amounts. Payment execution is tracked separately.</p>
      <Notice error>{error}</Notice>
      <div className="mg-actions">
        <button className="btn-ghost" type="button" disabled={busy} onClick={() => { setConfirm(false); setError(''); }}>Edit allocation</button>
        <button className="btn-primary" type="button" disabled={busy} onClick={() => void save()}>{busy ? 'Recording…' : 'Record arbitration decision'}</button>
      </div>
    </> : <form onSubmit={submit}>
      <label className="mg-field">Allocation<select value={mode} onChange={event => setMode(event.target.value as AllocationMode)}>
        {Object.entries(allocationModes).map(([id, label]) => <option value={id} key={id}>{label}</option>)}</select></label>
      {mode === 'split' && <label className="mg-field">Customer refund (LKR)<input inputMode="decimal" required maxLength={11}
        value={refund} onChange={event => setRefund(event.target.value)} /></label>}
      {totals && <AllocationTotals amounts={totals} />}
      {warning && (mode !== 'split' || refund || totals) && <Notice error>{warning}</Notice>}
      <label className="mg-field">Decision reason<textarea rows={4} required minLength={10} maxLength={2000} value={reason}
        onChange={event => setReason(event.target.value)} /></label>
      <label className="flex gap-2 py-3"><input type="checkbox" checked={evidence} onChange={event => setEvidence(event.target.checked)} />
        I reviewed the case and its evidence.</label>
      <button className="btn-primary" type="submit" disabled={!canReview}>Review allocation</button>
    </form>}
  </Modal>;
}

function DismissEditor({ review, onClose, onSaved }: {
  review: CaseReview; onClose: () => void; onSaved: (value: CaseReview, notice: string) => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => { active.current?.abort(); }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!connectedDisputes || active.current) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10) { setError('Enter a closure reason with at least 10 characters.'); return; }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const saved = await connectedDisputes.dismiss(review, reason, controller.signal);
      if (!controller.signal.aborted) onSaved(saved, 'Dispute closed without a payment change.');
    } catch (issue) { if (!controller.signal.aborted) setError(errorText(issue)); }
    finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Modal title="Close without payment change?" onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={submit}>
      <p>Record the closure reason in the booking’s dispute history.</p>
      <label className="mg-field">Closure reason<textarea name="reason" rows={4} minLength={10} maxLength={2000} required disabled={busy} /></label>
      <Notice error>{error}</Notice>
      <button className="btn-primary" type="submit" disabled={busy}>{busy ? 'Closing…' : 'Close dispute'}</button>
    </form>
  </Modal>;
}

function DisputeDetail({ id, onChanged, onPayment }: { id: string; onChanged: () => void; onPayment: (bookingId: string) => void }) {
  const [review, setReview] = useState<CaseReview | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState<'allocation' | 'dismissal' | null>(null);
  useEffect(() => {
    if (!connectedDisputes) return;
    const controller = new AbortController();
    setError('');
    connectedDisputes.detail(id, controller.signal).then(value => {
      if (!controller.signal.aborted) setReview(value);
    }).catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)); });
    return () => controller.abort();
  }, [id, attempt]);

  const apply = (value: CaseReview, message: string) => {
    setReview(value);
    setEditor(null);
    setNotice(message);
    onChanged();
  };
  return <section className="min-w-0">
    <Panel title={review?.subject ?? 'Dispute details'}>
      <Notice error>{error}</Notice>
      <Notice>{notice}</Notice>
      {!review && !error && <p role="status">Loading dispute details…</p>}
      <button className="btn-ghost" type="button" onClick={() => setAttempt(value => value + 1)}>Reload case</button>
      {review && <>
        <p className="break-all">Booking {review.bookingId}</p>
        <p>{date.format(new Date(review.createdAt))} · Sri Lanka time</p>
        <p className="whitespace-pre-wrap break-words">{review.body}</p>
        {review.assetIds.length > 0 && <section><h3>Case evidence</h3>
          {review.assetIds.map((id, index) => <InspectionPhotoPreview key={id} id={id} label={'Dispute evidence photo ' + (index + 1)} />)}
        </section>}
        {review.dismissedAt && <div className="mg-suggestion">
          <Badge value="closed">Closed without payment change</Badge>
          <p className="whitespace-pre-wrap">{review.dismissalReason}</p>
          <p>{date.format(new Date(review.dismissedAt))} · Sri Lanka time</p>
        </div>}
        {!review.decision && !review.dismissedAt && <>
          <p>{review.eligibleHeldMinor && review.feeLimitMinor !== null ? amount(review.eligibleHeldMinor) + ' eligible held service funds' :
            'The case has no eligible allocation details. Review the booking’s payment records.'}</p>
          <div className="mg-actions">
            <button className="btn-primary" type="button" disabled={Boolean(error) || !review.eligibleHeldMinor || review.feeLimitMinor === null}
              onClick={() => setEditor('allocation')}>Arbitrate held funds</button>
            <button className="btn-ghost" type="button" disabled={Boolean(error)} onClick={() => setEditor('dismissal')}>Close without payment change</button>
            <button className="btn-ghost" type="button" onClick={() => onPayment(review.bookingId)}>Open booking payments</button>
          </div>
        </>}
      </>}
    </Panel>
    {review?.decision && <Settlement decision={review.decision} openPayments={() => onPayment(review.bookingId)} />}
    {review && editor === 'allocation' && <DecisionEditor review={review} onSaved={apply} onClose={() => setEditor(null)} />}
    {review && editor === 'dismissal' && <DismissEditor review={review} onSaved={apply} onClose={() => setEditor(null)} />}
  </section>;
}

export default function ConnectedAdminDisputes({ onPayment }: { onPayment: (bookingId: string) => void }) {
  const [queue, setQueue] = useState<DisputeQueue>('open');
  const [items, setItems] = useState<CaseReview[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const reload = () => { setCursor(undefined); setAttempt(value => value + 1); };
  useEffect(() => {
    if (!connectedDisputes) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    connectedDisputes.list(queue, cursor, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setItems(prior => cursor ? [...new Map([...prior, ...page.items].map(item => [item.id, item])).values()] : page.items);
      setMore(page.nextCursor);
    }).catch(issue => { if (!controller.signal.aborted) setError(errorText(issue)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [queue, cursor, attempt]);
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Booking disputes</h1><p>Review evidence, record escrow allocations, and track payment settlement.</p></div></header>
    <div className="mg-tabs" aria-label="Dispute queues">
      <button className="btn-ghost" type="button" aria-pressed={queue === 'open'} onClick={() => {
        if (queue !== 'open') { setQueue('open'); setItems([]); setSelected(null); setCursor(undefined); }
      }}>Open cases</button>
      <button className="btn-ghost" type="button" aria-pressed={queue === 'closed'} onClick={() => {
        if (queue !== 'closed') { setQueue('closed'); setItems([]); setSelected(null); setCursor(undefined); }
      }}>Closed cases</button>
    </div>
    <div className="mg-review-layout">
      <Panel title={queue === 'open' ? 'Open cases' : 'Closed cases'}>
        <Notice error>{error}</Notice>
        <button className="btn-ghost" type="button" disabled={loading} onClick={reload}>Refresh cases</button>
        {loading && <p role="status">Loading cases…</p>}
        {!loading && !error && items.length === 0 && <Empty title={queue === 'open' ? 'No open disputes.' : 'No closed disputes.'} />}
        <div className="mg-case-list">{items.map(item => <button key={item.id} type="button" aria-pressed={selected === item.id}
          className={selected === item.id ? 'selected' : ''} onClick={() => setSelected(item.id)}>
          <h3>{item.subject}</h3><p>{date.format(new Date(item.createdAt))}</p>
          <Badge value={item.dismissedAt ? 'closed' : item.decision ? 'resolved' : 'open'}>
            {item.dismissedAt ? 'Closed' : item.decision ? 'Allocation recorded' : 'Open'}
          </Badge>
        </button>)}</div>
        {more && !error && <button className="btn-ghost" type="button" disabled={loading}
          onClick={() => setCursor(more)}>Load more cases</button>}
      </Panel>
      {selected ? <DisputeDetail key={selected} id={selected} onPayment={onPayment} onChanged={reload} /> :
        <Panel><Empty title="Choose a dispute to review." /></Panel>}
    </div>
  </div>;
}
