import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedBookings, type BookingSummary } from '../lib/connectedBookings';
import { connectedSupport, type SupportCase, type SupportEntry, type SupportStatus } from '../lib/connectedSupport';
import type { ApiAccount } from '../lib/apiSession';
import { useConversationUpdates } from '../lib/useConversationUpdates';
import { Badge, Empty, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';
import PrivateCaseAttachments, { PrivateCaseAttachment } from './PrivateCaseAttachments';

type Page<T> = { items: T[]; nextCursor: string | null };
const dates = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const statusLabel = { open: 'Open', resolved: 'Resolved' } as const;
const failure = (issue: unknown) => issue instanceof ApiError ? issue.message : 'Could not complete this support action. Try again.';
const unique = <T extends { id: string },>(rows: T[]) => [...new Map(rows.map(row => [row.id, row])).values()];
const supportApi = connectedSupport;

function RelatedBooking({ account, value, onChange, busy }: {
  account: ApiAccount; value: string; onChange: (id: string) => void; busy: boolean;
}) {
  const [page, setPage] = useState<Page<BookingSummary> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  async function load(cursor?: string) {
    if (!connectedBookings || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await connectedBookings.page('', cursor, controller.signal);
      if (!controller.signal.aborted) {
        const items = response.items.filter(row => row.customerId === account.id || row.providerId === account.id);
        setPage(previous => ({ items: unique([...(cursor ? previous?.items ?? [] : []), ...items]), nextCursor: response.nextCursor }));
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [account.id]);
  return <div>
    <label className="mg-field">Related booking (optional)
      <select value={value} onChange={event => onChange(event.target.value)} disabled={busy}>
        <option value="">No booking selected</option>
        {page?.items.map(row => <option key={row.id} value={row.id}>{row.title} · {dates.format(new Date(row.startsAt))}</option>)}
      </select>
    </label>
    <Notice error>{error}</Notice>
    {page?.nextCursor && <button type="button" className="btn-ghost" disabled={loading || busy} onClick={() => void load(page.nextCursor!)}>Load more bookings</button>}
    {error && !page?.nextCursor && <button type="button" className="btn-ghost" disabled={busy || loading} onClick={() => void load()}>Retry booking list</button>}
  </div>;
}

function SupportForm({ account, onCancel, onCreated }: {
  account: ApiAccount; onCancel: () => void; onCreated: (item: SupportCase) => void;
}) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [bookingId, setBookingId] = useState('');
  const [assets, setAssets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<{ signature: string; key: string } | null>(null);
  const guard = useDraftGuard(Boolean(subject || body || bookingId || assets.length || uploading),
    'Submit the support request before leaving, or discard your draft.');
  useEffect(() => () => active.current?.abort(), []);
  const canSubmit = account.emailVerified && subject.trim().length >= 3 && body.trim().length >= 20 && !busy && !uploading;
  async function send() {
    if (!supportApi || !canSubmit || active.current) return;
    const data = { subject: subject.trim(), body: body.trim(), bookingId: bookingId || undefined, assetIds: assets };
    const signature = JSON.stringify(data);
    const key = attempt.current?.signature === signature ? attempt.current.key : crypto.randomUUID();
    attempt.current = { key, signature };
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const item = await supportApi.create(data, key, controller.signal);
      if (!controller.signal.aborted) onCreated(item);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Panel title="New support request">
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className="mg-field">Subject<input value={subject} required minLength={3} maxLength={140}
        onChange={event => setSubject(event.target.value)} disabled={busy} /></label>
      <RelatedBooking account={account} value={bookingId} onChange={setBookingId} busy={busy} />
      <label className="mg-field">Details<textarea value={body} rows={5} required minLength={20} maxLength={2000}
        onChange={event => setBody(event.target.value)} disabled={busy} /><small>20–2,000 characters</small></label>
      <PrivateCaseAttachments selected={assets} onChange={setAssets} disabled={busy} onUploading={setUploading} />
      <Notice error>{error}</Notice>
      <div className="mg-actions">
        <button className="btn-primary" type="submit" disabled={!canSubmit}>{busy ? 'Submitting…' : 'Submit case'}</button>
        <button className="btn-ghost" type="button" disabled={busy || uploading} onClick={() => requestDashboardNavigation(onCancel)}>Cancel</button>
      </div>
    </form>
    {guard}
  </Panel>;
}

function SupportThread({ item, account, onUpdate, focusOnOpen }: {
  item: SupportCase; account: ApiAccount; onUpdate: (updated: SupportCase) => void; focusOnOpen: boolean;
}) {
  const [page, setPage] = useState<Page<SupportEntry> | null>(null);
  const [drafts, setDrafts] = useState({ reply: '', note: '' });
  const [reason, setReason] = useState('');
  const [kind, setKind] = useState<'reply' | 'note'>('reply');
  const text = drafts[kind];
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const read = useRef<{ controller: AbortController; background: boolean } | null>(null);
  const write = useRef<AbortController | null>(null);
  const pendingRefresh = useRef(false);
  const attempt = useRef<{ key: string; signature: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const staff = Boolean(item.staff);
  const guard = useDraftGuard(Boolean(drafts.reply.trim() || drafts.note.trim() || reason.trim()),
    'Send the update before leaving, or discard the unsent text.');
  useEffect(() => { if (focusOnOpen) heading.current?.focus(); }, [focusOnOpen]);

  function refreshLatest() {
    if (read.current || write.current) {
      pendingRefresh.current = true;
      return;
    }
    void load(undefined, true);
  }

  function catchUp() {
    if (!pendingRefresh.current) return;
    pendingRefresh.current = false;
    refreshLatest();
  }

  async function load(before?: string, background = false) {
    if (!supportApi || write.current || (read.current && (background || !read.current.background))) return;
    read.current?.controller.abort();
    const controller = new AbortController();
    read.current = { controller, background };
    if (!background) {
      setLoading(true);
      setError('');
    }
    try {
      const { signal } = controller;
      const [response, latest] = await Promise.all([
        supportApi.history(item.id, staff, before, signal),
        before ? Promise.resolve(null) : supportApi.detail(item.id, signal, staff),
      ]);
      if (signal.aborted) return;
      if (latest) onUpdate(latest);
      setPage(previous => {
        if (before) {
          return { items: unique([...(previous?.items ?? []), ...response.items]), nextCursor: response.nextCursor };
        }
        if (background && previous && response.items.some(entry => previous.items.some(old => old.id === entry.id))) {
          return { items: unique([...response.items, ...previous.items]), nextCursor: previous.nextCursor };
        }
        return response;
      });
    } catch (issue) {
      if (!controller.signal.aborted && !background) setError(failure(issue));
    } finally {
      if (read.current?.controller === controller) {
        read.current = null;
        setLoading(false);
        catchUp();
      }
    }
  }

  const refreshWhileVisible = useEffectEvent(() => {
    if (document.visibilityState === 'visible') refreshLatest();
  });
  useEffect(() => {
    void load();
    const poll = window.setInterval(refreshWhileVisible, 15_000);
    document.addEventListener('visibilitychange', refreshWhileVisible);
    return () => {
      window.clearInterval(poll);
      document.removeEventListener('visibilitychange', refreshWhileVisible);
      pendingRefresh.current = false;
      read.current?.controller.abort();
      read.current = null;
      write.current?.abort();
    };
  }, [item.id, staff]);

  const live = useConversationUpdates('support', item.id, account.id, account.activeRole, refreshLatest);

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if ((read.current && !read.current.background) || write.current || !account.emailVerified) return;
    read.current?.controller.abort();
    read.current = null;
    const controller = new AbortController();
    write.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work(controller.signal);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      write.current = null;
      if (!controller.signal.aborted) {
        setBusy(false);
        catchUp();
      }
    }
  }

  function send() {
    if (!supportApi || !text.trim() || (kind === 'reply' && item.status === 'resolved')) return;
    const api = supportApi;
    const signature = kind + ':' + text.trim();
    const key = attempt.current?.signature === signature ? attempt.current.key : crypto.randomUUID();
    attempt.current = { key, signature };
    void run(async signal => {
      const result = await api.send(item.id, staff, kind, key, text, signal);
      if (!signal.aborted) {
        setPage(previous => ({ items: unique([result, ...(previous?.items ?? [])]), nextCursor: previous?.nextCursor ?? null }));
        setDrafts(previous => ({ ...previous, [kind]: '' }));
        setNotice(kind === 'note' ? 'Internal note saved.' : 'Reply sent.');
        attempt.current = null;
      }
    });
  }

  function staffUpdate(operation: 'status' | 'assignment') {
    if (!staff || !supportApi || reason.trim().length < 10) return;
    const api = supportApi;
    const change = operation === 'status'
      ? { status: item.status === 'open' ? 'resolved' as const : 'open' as const }
      : { assigneeId: item.staff?.assigneeId === account.id ? null : account.id };
    void run(async signal => {
      const updated = await api.change(item, change, reason, signal);
      if (!signal.aborted) {
        onUpdate(updated);
        setReason('');
        refreshLatest();
        setNotice(operation === 'status' ? 'Case ' + statusLabel[updated.status].toLowerCase() + '.' : 'Case assignment updated.');
      }
    });
  }

  return <Panel title={item.subject} action={<button className="btn-ghost" type="button" disabled={busy || loading} onClick={() => void load()}>Refresh case history</button>}>
    <Badge value={item.status}>{statusLabel[item.status]}</Badge>
    <p className="mg-muted">{dates.format(new Date(item.createdAt))} · Case {item.id.slice(0, 8)}</p>
    <p className="whitespace-pre-wrap break-words">{item.body}</p>
    {item.bookingId && <p className="mg-muted">Related booking · {item.bookingId.slice(0, 8)}</p>}
    {item.assetIds.length > 0 && <div className="grid gap-2"><h3>Private attachments</h3>
      {item.assetIds.map((assetId, index) => <PrivateCaseAttachment key={assetId} assetId={assetId} label={'Attachment ' + (index + 1)} />)}
    </div>}
    <div className="mg-rule" />
    <h3 ref={heading} tabIndex={focusOnOpen ? -1 : undefined}>{staff ? 'Case history' : 'Conversation & updates'}</h3>
    <p className="mg-muted">{live ? 'Live case updates' : 'Checking for case updates periodically'}</p>
    {loading && <p role="status">Loading case history…</p>}
    {page?.nextCursor && <button type="button" className="btn-ghost" disabled={busy || loading} onClick={() => void load(page.nextCursor!)}>Load earlier updates</button>}
    <div className="mg-case-thread" role="log" aria-label="Support case history" aria-live="polite">
      {page && !page.items.length && <p>No updates yet.</p>}
      {page && [...page.items].reverse().map(entry => <article className="mg-case-note" key={entry.id}>
        <header><strong>{entry.kind === 'note' ? 'Internal note' : entry.kind === 'status' ? 'Status changed' : entry.kind === 'assignment' ? 'Assignment changed' :
          entry.staff ? 'StageLink support' : staff ? 'Member' : 'You'}</strong>
        <time dateTime={entry.createdAt}>{dates.format(new Date(entry.createdAt))}</time></header>
        <p>{entry.body}</p>
      </article>)}
    </div>
    <Notice error>{error}</Notice><Notice>{notice}</Notice>
    {!account.emailVerified && <p>Verify your email to reply.</p>}
    {account.emailVerified && (item.status === 'open' || staff) && <form onSubmit={event => { event.preventDefault(); send(); }}>
      {staff && <label className="mg-field">Update type
        <select value={kind} onChange={event => setKind(event.target.value as 'reply' | 'note')} disabled={busy}>
          <option value="reply">Public reply</option><option value="note">Internal note</option>
        </select></label>}
      {kind === 'reply' && item.status === 'resolved' && <p>Reopen the case before sending a reply.</p>}
      {staff && <p className="mg-muted">{kind === 'reply' ? 'The requester can read this reply.' : 'Only support staff can read this note.'}</p>}
      <label className="mg-field">{kind === 'reply' ? 'Your reply' : 'Internal note'}
        <textarea rows={3} value={text} required maxLength={2000} disabled={busy}
          onChange={event => setDrafts(previous => ({ ...previous, [kind]: event.target.value }))} /></label>
      <button type="submit" className="btn-primary" disabled={busy || loading || !text.trim() || (kind === 'reply' && item.status === 'resolved')}>
        {kind === 'reply' ? 'Send reply' : 'Save internal note'}</button>
    </form>}
    {staff && <div className="sl-conversation-form">
      <h3>Case management</h3>
      <p>{item.staff?.assigneeId ? item.staff.assigneeId === account.id ? 'Assigned to you' : 'Assigned to another administrator' : 'Unassigned'}</p>
      <label className="mg-field">Reason for change<textarea value={reason} rows={2} maxLength={2000} disabled={busy}
        onChange={event => setReason(event.target.value)} /></label>
      <div className="mg-actions">
        <button className="btn-ghost" type="button" disabled={busy || loading || reason.trim().length < 10} onClick={() => staffUpdate('assignment')}>
          {item.staff?.assigneeId === account.id ? 'Remove my assignment' : 'Assign to me'}</button>
        <button className="btn-primary" type="button" disabled={busy || loading || reason.trim().length < 10} onClick={() => staffUpdate('status')}>
          {item.status === 'open' ? 'Resolve case' : 'Reopen case'}</button>
      </div>
    </div>}
    {guard}
  </Panel>;
}

export default function ConnectedSupport({ account, onBookings, initialCaseId }: {
  account: ApiAccount; onBookings?: () => void; initialCaseId?: string;
}) {
  const staff = account.activeRole === 'admin';
  const [page, setPage] = useState<Page<SupportCase> | null>(null);
  const [selected, setSelected] = useState<SupportCase | null>(null);
  const [filter, setFilter] = useState<SupportStatus | ''>('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const targetRead = useRef<AbortController | null>(null);
  const [targetError, setTargetError] = useState('');
  const [targetLoading, setTargetLoading] = useState(Boolean(initialCaseId));
  const focusCreatedCase = useRef<string | null>(null);
  async function load(cursor?: string) {
    if (!supportApi || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setError('');
    try {
      const result = await supportApi.list(staff, filter, cursor, controller.signal);
      if (!controller.signal.aborted) {
        setPage(previous => ({ items: unique([...(cursor ? previous?.items ?? [] : []), ...result.items]), nextCursor: result.nextCursor }));
        setSelected(previous => {
          const fresh = result.items.find(item => item.id === previous?.id);
          return previous && fresh && fresh.revision >= previous.revision ? fresh : previous;
        });
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    setPage(null);
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, [account.id, filter, staff]);

  useEffect(() => {
    if (!initialCaseId || !supportApi) return;
    const controller = new AbortController();
    targetRead.current = controller;
    setTargetLoading(true);
    setTargetError('');
    supportApi.detail(initialCaseId, controller.signal, staff).then(item => {
      if (!controller.signal.aborted) setSelected(item);
    }).catch(() => {
      if (!controller.signal.aborted) setTargetError('The support case from this notification is unavailable.');
    }).finally(() => {
      if (targetRead.current === controller) { targetRead.current = null; setTargetLoading(false); }
    });
    return () => {
      controller.abort();
      if (targetRead.current === controller) targetRead.current = null;
    };
  }, [account.id, initialCaseId, staff]);

  function cancelTargetRead() {
    targetRead.current?.abort();
    targetRead.current = null;
    setTargetLoading(false);
    setTargetError('');
  }

  function update(item: SupportCase) {
    setSelected(previous => previous?.id === item.id && previous.revision <= item.revision ? item : previous);
    setPage(previous => previous && { ...previous, items: previous.items.flatMap(old =>
      old.id !== item.id || old.revision > item.revision ? [old] : !filter || item.status === filter ? [item] : []),
    });
  }
  const rows = unique([...(page?.items ?? []), ...(selected && selected.id === initialCaseId ? [selected] : [])])
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>{staff ? 'Support' : 'Help & disputes'}</h1></div></div>
    {!staff && !creating && <div className="mg-actions">
      <button type="button" className="btn-primary" disabled={!account.emailVerified}
        onClick={() => requestDashboardNavigation(() => {
          cancelTargetRead();
          active.current?.abort(); active.current = null; setLoading(false);
          setNotice(''); setCreating(true);
        })}>New support request</button>
      {onBookings && <button type="button" className="btn-ghost" onClick={onBookings}>Find a booking to dispute</button>}
    </div>}
    {!staff && !account.emailVerified && <p>Verify your email to submit a case.</p>}
    <Notice>{notice}</Notice>
    {creating ? <SupportForm account={account} onCancel={() => setCreating(false)} onCreated={item => {
      focusCreatedCase.current = item.id;
      setCreating(false);
      setSelected(item);
      setPage(previous => ({ items: unique([item, ...(previous?.items ?? [])]), nextCursor: previous?.nextCursor ?? null }));
      setNotice('Support case submitted.');
    }} /> : <div className="mg-review-layout">
      <Panel title={staff ? 'Support queue' : 'Your support cases'}>
        {staff && <label className="mg-field">Case status<select value={filter} onChange={event => {
          const next = event.target.value as SupportStatus | '';
          requestDashboardNavigation(() => { cancelTargetRead(); setSelected(null); setFilter(next); });
        }}><option value="">All cases</option><option value="open">Open</option><option value="resolved">Resolved</option></select></label>}
        <button className="btn-ghost" type="button" disabled={loading} onClick={() => void load()}>Refresh cases</button>
        {loading && <p role="status">Loading cases…</p>}
        <Notice error>{error}</Notice>
        {page && !rows.length && <Empty title="No support cases." />}
        <div className="mg-case-list">{rows.map(item => <button type="button" key={item.id} aria-pressed={item.id === selected?.id}
          ref={button => {
            if (!button || focusCreatedCase.current !== item.id) return;
            focusCreatedCase.current = null;
            button.focus();
          }}
          onClick={() => {
            if (selected?.id !== item.id) requestDashboardNavigation(() => { cancelTargetRead(); setSelected(item); });
          }}>
          <Badge value={item.status}>{statusLabel[item.status]}</Badge><h3>{item.subject}</h3>
          <p>{dates.format(new Date(item.createdAt))}</p>
        </button>)}</div>
        {page?.nextCursor && <button className="btn-ghost" type="button" disabled={loading} onClick={() => void load(page.nextCursor!)}>Load more cases</button>}
      </Panel>
      {selected ? <SupportThread key={selected.id} item={selected} account={account} onUpdate={update} focusOnOpen={selected.id === initialCaseId} /> :
        <Panel>{targetLoading ? <p role="status">Opening support case…</p> : targetError ? <Notice error>{targetError}</Notice> : <Empty title="Select a case to view its history." />}</Panel>}
    </div>}
  </div>;
}
