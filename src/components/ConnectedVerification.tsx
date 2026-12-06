import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import type { ApiAccount } from '../lib/apiSession';
import { connectedVerification, type ProviderKind, type VerificationCase, type VerificationStatus } from '../lib/connectedVerification';
import ConfirmDialog from './ConfirmDialog';
import { Badge, Empty, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';
import PrivateCaseAttachments, { PrivateCaseAttachment } from './PrivateCaseAttachments';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const label = { pending: 'Under review', approved: 'Approved', rejected: 'Changes requested' };
const failure = (issue: unknown) => issue instanceof ApiError ? issue.message : 'Could not complete the verification request. Try again.';
const unique = (items: VerificationCase[]) => [...new Map(items.map(item => [item.id, item])).values()];

function Submission({ account, kind, onBack, onSubmitted }: {
  account: ApiAccount; kind: ProviderKind; onBack: () => void; onSubmitted: (item: VerificationCase) => void;
}) {
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [files, setFiles] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const guard = useDraftGuard(Boolean(subject || details || files.length || uploading),
    'Submit your verification before leaving, or discard this draft.');
  useEffect(() => () => active.current?.abort(), []);
  const canSubmit = account.emailVerified && !pending && !uploading && files.length >= 2 &&
    subject.trim().length >= 3 && details.trim().length >= 20;
  async function submit() {
    if (!connectedVerification || active.current || !canSubmit) return;
    const input = { subject: subject.trim(), body: details.trim(), assetIds: files };
    const signature = JSON.stringify(input);
    const key = attempt.current?.signature === signature ? attempt.current.key : crypto.randomUUID();
    attempt.current = { signature, key };
    const controller = new AbortController();
    active.current = controller;
    setConfirm(false);
    setPending(true);
    setError('');
    try {
      const result = await connectedVerification.submit(account.id, kind, key, input, controller.signal);
      if (!controller.signal.aborted) onSubmitted(result);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <Panel title="Submit verification">
    <p className="mg-muted">Attach two to five validated private documents for StageLink to review.</p>
    <form onSubmit={event => { event.preventDefault(); if (canSubmit) setConfirm(true); }}>
      <label className="mg-field">Subject
        <input value={subject} required minLength={3} maxLength={140} disabled={pending} onChange={event => setSubject(event.target.value)} />
      </label>
      <label className="mg-field">Details
        <textarea value={details} required rows={4} minLength={20} maxLength={2000} disabled={pending} onChange={event => setDetails(event.target.value)} />
      </label>
      <PrivateCaseAttachments purpose="verification" selected={files} onChange={setFiles} disabled={pending} onUploading={setUploading} />
      <Notice error>{error}</Notice>
      <div className="mg-actions">
        <button type="submit" className="btn-primary" disabled={!canSubmit}>{pending ? 'Submitting…' : 'Review submission'}</button>
        <button type="button" className="btn-ghost" disabled={pending || uploading} onClick={() => requestDashboardNavigation(onBack)}>Cancel</button>
      </div>
    </form>
    {confirm && <ConfirmDialog title="Send documents for verification?" confirm="Submit verification"
      onClose={() => setConfirm(false)} onConfirm={() => void submit()}>
      Authorized StageLink reviewers can read the attached documents while this case is pending.
    </ConfirmDialog>}
    {guard}
  </Panel>;
}

function DocumentPreview({ file, onViewed }: {
  file: VerificationCase['documents'][number]; onViewed: (id: string) => void;
}) {
  const opened = useCallback(() => onViewed(file.assetId), [file.assetId, onViewed]);
  return <PrivateCaseAttachment assetId={file.assetId} label={file.filename} purpose="verification" onOpened={opened} />;
}

function CaseDetails({ item, account, onDecision }: {
  item: VerificationCase; account: ApiAccount; onDecision: (item: VerificationCase) => void;
}) {
  const staff = account.activeRole === 'admin';
  const ownCase = account.id === item.providerId;
  const [reviewed, setReviewed] = useState<ReadonlySet<string>>(new Set());
  const [attested, setAttested] = useState(false);
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState<'approved' | 'rejected' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const viewed = useCallback((assetId: string) => setReviewed(current => new Set([...current, assetId])), []);
  const guard = useDraftGuard(Boolean(reason.trim() && staff && item.status === 'pending'), 'Save this review decision before leaving, or discard the reason.');
  useEffect(() => () => active.current?.abort(), []);
  const allOpened = item.documents.every(file => reviewed.has(file.assetId));
  const canDecide = staff && !ownCase && item.status === 'pending' && account.emailVerified && allOpened && attested &&
    reason.trim().length >= 10 && !busy;
  async function decide() {
    if (!decision || !connectedVerification || !canDecide || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setDecision(null);
    setBusy(true);
    setError('');
    try {
      const result = await connectedVerification.decide(item, decision, reason, controller.signal);
      if (!controller.signal.aborted) { setReason(''); onDecision(result); }
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Panel title={item.subject}>
    <Badge value={item.status}>{label[item.status]}</Badge>
    <p className="mg-muted">{item.kind === 'artist' ? 'Artist' : 'Rental provider'} · Submission {item.version} · {date.format(new Date(item.createdAt))}</p>
    <p className="whitespace-pre-wrap break-words">{item.body}</p>
    <div className="mg-rule" />
    <h3>Private documents</h3>
    {(!staff || ownCase || item.status === 'pending') ? <div className="grid gap-2">
      {item.documents.map(file => <DocumentPreview key={file.assetId} file={file} onViewed={viewed} />)}
    </div> : <p className="mg-muted">Reviewer access to files ends when the case closes.</p>}
    {item.reason && <div><h3>Review decision</h3><p className="whitespace-pre-wrap break-words">{item.reason}</p></div>}
    {staff && item.status === 'pending' && (ownCase ? <Notice>Another administrator must review your case.</Notice> :
      <div className="sl-conversation-form">
        <h3>Record decision</h3>
        <label className="pw-check">
          <input type="checkbox" checked={attested} disabled={!allOpened || busy} onChange={event => setAttested(event.target.checked)} />
          I have reviewed all attached documents
        </label>
        {!allOpened && <p className="mg-muted">Open all documents before recording a decision.</p>}
        <label className="mg-field">Decision reason
          <textarea value={reason} rows={3} maxLength={2000} disabled={busy} onChange={event => setReason(event.target.value)} />
          <small>Visible to the provider. Enter at least 10 characters.</small>
        </label>
        <Notice error>{error}</Notice>
        <div className="mg-actions">
          <button type="button" className="btn-primary" disabled={!canDecide} onClick={() => setDecision('approved')}>Approve verification</button>
          <button type="button" className="btn-ghost" disabled={!canDecide} onClick={() => setDecision('rejected')}>Request changes</button>
        </div>
      </div>)}
    {decision && <ConfirmDialog title={decision === 'approved' ? 'Approve this verification?' : 'Request changes to this verification?'}
      confirm={decision === 'approved' ? 'Confirm approval' : 'Confirm changes'} onClose={() => setDecision(null)} onConfirm={() => void decide()}>
      The provider will see your decision and reason.
    </ConfirmDialog>}
    {guard}
  </Panel>;
}

export default function ConnectedVerification({ account, kind }: { account: ApiAccount; kind?: ProviderKind }) {
  const staff = account.activeRole === 'admin';
  const [filter, setFilter] = useState<VerificationStatus>('pending');
  const [page, setPage] = useState<{ items: VerificationCase[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<VerificationCase | null>(null);
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const loadingCase = useRef<AbortController | null>(null);

  async function load(cursor?: string) {
    if (!connectedVerification || loadingCase.current) return;
    const controller = new AbortController();
    loadingCase.current = controller;
    setLoading(true);
    setError('');
    try {
      const page = await connectedVerification.list(staff ? { status: filter } : { accountId: account.id }, cursor, controller.signal);
      if (!controller.signal.aborted) {
        const items = page.items.filter(item => staff || item.kind === kind);
        setPage(previous => ({ items: unique([...(cursor ? previous?.items ?? [] : []), ...items]), nextCursor: page.nextCursor }));
        setSelected(previous => {
          const fresh = items.find(item => item.id === previous?.id);
          return fresh && (previous?.status === 'pending' || fresh.status !== 'pending') ? fresh : previous;
        });
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (loadingCase.current === controller) loadingCase.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    setPage(null);
    void load();
    return () => { loadingCase.current?.abort(); loadingCase.current = null; };
  }, [account.id, filter, kind, staff]);

  const rows = [...(page?.items ?? [])].sort((a, b) => staff ? b.createdAt.localeCompare(a.createdAt) : b.version - a.version);
  const newest = rows[0];
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>{staff ? 'Verification review' : 'Provider verification'}</h1></div></div>
    <Notice>{notice}</Notice>
    {!staff && !account.emailVerified && <Notice>Verify your email to submit evidence.</Notice>}
    {creating && kind ? <Submission account={account} kind={kind} onBack={() => setCreating(false)} onSubmitted={item => {
      setPage(previous => ({ items: unique([item, ...(previous?.items ?? [])]), nextCursor: previous?.nextCursor ?? null }));
      setSelected(item); setNotice('Verification submitted.'); setCreating(false);
    }} /> : <>
      {!staff && account.emailVerified && (!newest || newest.status === 'rejected') && <button type="button" className="btn-primary justify-self-start"
        disabled={loading} onClick={() => { setNotice(''); setCreating(true); }}>
        {newest ? 'Resubmit verification' : 'Start verification'}
      </button>}
      <div className="mg-review-layout">
        <Panel title={staff ? 'Verification queue' : 'Submission history'}>
          {staff && <label className="mg-field">Case status
            <select value={filter} onChange={event => {
              const next = event.target.value as VerificationStatus;
              requestDashboardNavigation(() => { setSelected(null); setFilter(next); });
            }}>
              <option value="pending">Under review</option><option value="approved">Approved</option><option value="rejected">Changes requested</option>
            </select>
          </label>}
          <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load()}>Refresh cases</button>
          {loading && <p role="status">Loading verification cases…</p>}
          <Notice error>{error}</Notice>
          {page && !rows.length && !page.nextCursor && <Empty title="No verification cases." />}
          <div className="mg-case-list">{rows.map(item => <button key={item.id} type="button" aria-pressed={selected?.id === item.id}
            onClick={() => { if (selected?.id !== item.id) requestDashboardNavigation(() => setSelected(item)); }}>
            <Badge value={item.status}>{label[item.status]}</Badge><h3>{item.subject}</h3><p>Submission {item.version}</p>
          </button>)}</div>
          {page?.nextCursor && <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load(page.nextCursor!)}>Load more cases</button>}
        </Panel>
        {selected ? <CaseDetails key={selected.id} item={selected} account={account} onDecision={item => {
          setSelected(item);
          setPage(previous => previous && { ...previous, items: previous.items.filter(row => row.id !== item.id) });
          setNotice('Verification decision recorded.');
        }} /> : <Panel><Empty title="Select a verification case." /></Panel>}
      </div>
    </>}
  </div>;
}
