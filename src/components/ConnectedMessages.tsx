import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedEnquiries, type Enquiry, type EnquiryMessage } from '../lib/connectedEnquiries';
import ConnectedBookings from './ConnectedBookings';
import { Empty, Notice, Panel, SearchField, requestDashboardNavigation, useDraftGuard } from './DashboardUI';

type Role = 'customer' | 'artist' | 'renter';
type Page<T> = { items: T[]; nextCursor: string | null };
const dates = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const failure = (issue: unknown) => issue instanceof ApiError ? issue.message : 'Could not load or send this enquiry. Try again.';

function distinct<T extends { id: string }>(items: T[]) {
  return [...new Map(items.map(item => [item.id, item])).values()];
}

function EnquiryConversation({ thread, accountId }: { thread: Enquiry; accountId: string }) {
  const [page, setPage] = useState<Page<EnquiryMessage> | null>(null);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [readError, setReadError] = useState('');
  const [sendError, setSendError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const read = useRef<AbortController | null>(null);
  const write = useRef<AbortController | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  const guard = useDraftGuard(Boolean(text.trim()), 'Send the enquiry reply before leaving, or discard the unsent message.');

  async function load(cursor?: string) {
    if (!connectedEnquiries || read.current || write.current) return;
    const controller = new AbortController();
    read.current = controller;
    setReadError('');
    setLoading(true);
    try {
      const next = await connectedEnquiries.history(thread, cursor, controller.signal);
      if (!controller.signal.aborted) setPage(previous => ({
        items: distinct([...(cursor ? previous?.items ?? [] : []), ...next.items]), nextCursor: next.nextCursor,
      }));
    } catch (issue) {
      if (!controller.signal.aborted) setReadError(failure(issue));
    } finally {
      if (read.current === controller) read.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    return () => {
      read.current?.abort();
      read.current = null;
      write.current?.abort();
    };
  }, [thread.id, accountId]);

  async function send() {
    const body = text.trim();
    if (!connectedEnquiries || !body || read.current || write.current) return;
    const key = attempt.current?.body === body ? attempt.current.key : crypto.randomUUID();
    attempt.current = { body, key };
    const controller = new AbortController();
    write.current = controller;
    setSendError('');
    setSending(true);
    try {
      const result = await connectedEnquiries.reply(thread, accountId, key, body, controller.signal);
      if (!controller.signal.aborted) {
        setPage(previous => ({ items: distinct([result, ...(previous?.items ?? [])]), nextCursor: previous?.nextCursor ?? null }));
        setText('');
        setConfirmed(true);
        attempt.current = null;
      }
    } catch (issue) {
      if (!controller.signal.aborted) setSendError(failure(issue));
    } finally {
      write.current = null;
      if (!controller.signal.aborted) setSending(false);
    }
  }

  return <Panel title={thread.title} action={<button type="button" className="btn-ghost" onClick={() => void load()} disabled={loading || sending}>Refresh replies</button>}>
    <p className="mg-muted">Pre-booking enquiry</p>
    {loading && <p role="status">Loading replies…</p>}
    <Notice error>{readError}</Notice>
    {page?.nextCursor && <button type="button" className="btn-ghost" disabled={loading || sending} onClick={() => void load(page.nextCursor!)}>Load older replies</button>}
    <div className="mg-case-thread inquiry-thread" role="log" aria-label="Enquiry messages" aria-live="polite">
      {page && [...page.items].reverse().map(item => <article className={'mg-case-note' + (item.authorId === accountId ? ' inquiry-mine' : '')} key={item.id}>
        <header><strong>{item.authorId === accountId ? 'You' : item.authorId === thread.customerId ? 'Customer' : 'Provider'}</strong>
          <time dateTime={item.createdAt}>{dates.format(new Date(item.createdAt))}</time></header>
        <p>{item.body}</p>
      </article>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void send(); }}>
      <label className="mg-field">Enquiry reply
        <textarea rows={3} value={text} required maxLength={4000} disabled={sending}
          onChange={event => { setText(event.target.value); setConfirmed(false); }} />
      </label>
      <Notice error>{sendError}</Notice>
      <Notice>{confirmed && 'Reply sent.'}</Notice>
      <div className="mg-actions"><button type="submit" className="btn-primary" disabled={!text.trim() || sending || loading}>
        {sending ? 'Sending…' : 'Send reply'}
      </button></div>
    </form>
    {guard}
  </Panel>;
}

function EnquiryInbox({ role, accountId, initial }: { role: Role; accountId: string; initial?: Enquiry }) {
  const [page, setPage] = useState<Page<Enquiry> | null>(null);
  const [selected, setSelected] = useState(initial);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const read = useRef<AbortController | null>(null);
  async function load(cursor?: string) {
    if (!connectedEnquiries || read.current) return;
    const controller = new AbortController();
    read.current = controller;
    setError('');
    setLoading(true);
    try {
      const next = await connectedEnquiries.list(accountId, cursor, controller.signal);
      if (!controller.signal.aborted) setPage(previous => ({
        items: distinct([...(cursor ? previous?.items ?? [] : []), ...next.items]), nextCursor: next.nextCursor,
      }));
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (read.current === controller) read.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }
  useEffect(() => {
    void load();
    return () => { read.current?.abort(); read.current = null; };
  }, [accountId]);
  const items = distinct([...(initial ? [initial] : []), ...(page?.items ?? [])])
    .filter(item => role === 'customer' ? item.customerId === accountId : item.providerId === accountId && item.kind === (role === 'artist' ? 'gig' : 'rental'))
    .filter(item => item.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return <div className="mg-review-layout">
    <Panel title="Enquiries" action={<button className="btn-ghost" type="button" disabled={loading} onClick={() => void load()}>Refresh enquiries</button>}>
      <SearchField label="Filter loaded enquiries" value={query} onChange={setQuery} />
      {loading && <p role="status">Loading enquiries…</p>}
      <Notice error>{error}</Notice>
      {page && !page.nextCursor && !items.length && <Empty title={query ? 'No matching enquiries.' : 'No enquiries yet.'} />}
      <div className="mg-case-list">{items.map(item => <button type="button" key={item.id} aria-pressed={item.id === selected?.id}
        onClick={() => { if (item.id !== selected?.id) requestDashboardNavigation(() => setSelected(item)); }}>
        <h3>{item.title}</h3><p>{item.kind === 'gig' ? 'Artist listing' : 'Rental listing'}</p>
      </button>)}</div>
      {page?.nextCursor && <button className="btn-ghost" type="button" disabled={loading}
        onClick={() => void load(page.nextCursor!)}>Load more enquiries</button>}
    </Panel>
    {selected ? <EnquiryConversation key={selected.id} thread={selected} accountId={accountId} /> :
      <Panel><Empty title="Select an enquiry to read or reply." /></Panel>}
  </div>;
}

export default function ConnectedMessages({ role, accountId, initialBookingId, initialEnquiry }: {
  role: Role; accountId: string; initialBookingId?: string; initialEnquiry?: Enquiry;
}) {
  const [tab, setTab] = useState<'bookings' | 'enquiries'>(initialEnquiry ? 'enquiries' : 'bookings');
  const bookingTarget = useRef(initialBookingId);
  const select = (next: typeof tab) => {
    if (next !== tab) requestDashboardNavigation(() => { bookingTarget.current = undefined; setTab(next); });
  };
  return <div className="mg-page">
    <div className="sl-intro"><h1>Messages</h1></div>
    <div className="mg-tabs" aria-label="Message type">
      <button type="button" aria-pressed={tab === 'bookings'} onClick={() => select('bookings')}>Booking conversations</button>
      <button type="button" aria-pressed={tab === 'enquiries'} onClick={() => select('enquiries')}>Enquiries</button>
    </div>
    {tab === 'bookings' ? <ConnectedBookings accountId={accountId} providerRole={role === 'customer' ? undefined : role}
      conversations={{ initialBookingId: bookingTarget.current }} /> :
      <EnquiryInbox accountId={accountId} role={role} initial={initialEnquiry} />}
  </div>;
}
