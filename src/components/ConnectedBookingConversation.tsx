import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { useConversationUpdates } from '../lib/useConversationUpdates';
import { ApiError } from '../lib/apiTransport';
import { connectedBookings, type BookingSummary } from '../lib/connectedBookings';
import { connectedBookingConversation, parseQuotePrice, quoteAmounts, type ChatMessage, type Quote, type QuoteLine } from '../lib/connectedBookingConversation';

const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const time = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const money = (minor: number) => currency.format(minor / 100);
const failure = (error: unknown) => error instanceof ApiError && error.status > 0
  ? error.message : 'StageLink could not complete the conversation request. Try again.';

type DraftLine = { key: string; description: string; quantity: string; price: string };
const draftLine = (line?: QuoteLine): DraftLine => ({
  key: crypto.randomUUID(), description: line?.description ?? '',
  quantity: String(line?.quantity ?? 1), price: line ? (line.unitPriceMinor / 100).toFixed(2) : '',
});

type TimelineItem = { kind: 'message'; item: ChatMessage } | { kind: 'quote'; item: Quote };
function combine<T extends { id: string }>(previous: T[], next: T[]) {
  return [...new Map([...previous, ...next].map(item => [item.id, item])).values()];
}

function QuoteComposer({ initial, busy, canSubmit, onCancel, onSubmit }: {
  initial?: Quote; busy: boolean; canSubmit: boolean; onCancel: () => void; onSubmit: (lines: QuoteLine[], terms: string) => void;
}) {
  const [lines, setLines] = useState<DraftLine[]>(() => initial?.lines.map(draftLine) ?? [draftLine()]);
  const [terms, setTerms] = useState(initial?.terms ?? '');
  const [error, setError] = useState('');
  function change(key: string, field: 'description' | 'quantity' | 'price', value: string) {
    setLines(current => current.map(line => line.key === key ? { ...line, [field]: value } : line));
    setError('');
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canSubmit) return;
    const entries: QuoteLine[] = [];
    for (const row of lines) {
      const unitPriceMinor = parseQuotePrice(row.price);
      const quantity = Number(row.quantity);
      if (!row.description.trim() || unitPriceMinor === null || !/^\d+$/.test(row.quantity) ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100_000) {
        setError('Enter a description, whole quantity, and valid LKR price for every line.');
        return;
      }
      entries.push({ description: row.description.trim(), quantity, unitPriceMinor });
    }
    const total = entries.reduce((sum, row) => sum + row.quantity * row.unitPriceMinor, 0);
    if (total < 1 || total > 2_147_483_647 || !terms.trim()) {
      setError('Enter the terms and a quotation total between LKR 0.01 and LKR 21,474,836.47.');
      return;
    }
    setError('');
    onSubmit(entries, terms.trim());
  }
  return <form className="sl-conversation-form" onSubmit={submit} aria-label={initial ? 'Counter-offer or revised quotation' : 'New quotation'}>
    <h4>{initial ? 'Revise quotation' : 'New quotation'}</h4>
    {lines.map((row, index) => <fieldset key={row.key} className="sl-quote-fields" disabled={busy}>
      <legend>Line {index + 1}</legend>
      <label className="mg-field sl-quote-description">Description<input required maxLength={160} value={row.description} onChange={e => change(row.key, 'description', e.target.value)} /></label>
      <label className="mg-field">Quantity<input type="number" min={1} max={100_000} required value={row.quantity} onChange={e => change(row.key, 'quantity', e.target.value)} /></label>
      <label className="mg-field">Unit price (LKR)<input inputMode="decimal" required maxLength={10} value={row.price} onChange={e => change(row.key, 'price', e.target.value)} /></label>
      {lines.length > 1 && <button type="button" className="btn-ghost" aria-label={'Remove line ' + (index + 1)} onClick={() => setLines(current => current.filter(line => line.key !== row.key))}>Remove line</button>}
    </fieldset>)}
    <button type="button" className="btn-ghost" disabled={busy || lines.length >= 30}
      onClick={() => setLines(current => [...current, draftLine()])}>Add quotation line</button>
    <label className="mg-field">Terms<textarea rows={3} maxLength={4000} required disabled={busy} value={terms} onChange={e => { setTerms(e.target.value); setError(''); }} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="sl-checkout-controls">
      <button type="button" className="btn-ghost" disabled={busy} onClick={onCancel}>Cancel edit</button>
      <button type="submit" className="btn-primary" disabled={busy || !canSubmit}>Send quotation</button>
    </div>
  </form>;
}

function QuotationCard({ quote, booking, author, actionable, busy, onAccept, onDecline, onCounter }: {
  quote: Quote; booking: BookingSummary; author: string; actionable: boolean; busy: boolean;
  onAccept: () => void; onDecline: () => void; onCounter: () => void;
}) {
  const { advance, deposit } = quoteAmounts(quote.totalMinor, booking.depositPolicy);
  return <article className="sl-quote-card">
    <div className="sl-payment-heading"><h4>Quotation {quote.version}</h4><span className="sl-quote-status">{quote.status}</span></div>
    <p className="sl-conversation-meta">{author} · <time dateTime={quote.createdAt}>{time.format(new Date(quote.createdAt))}</time></p>
    <ul className="sl-quote-prices">
      {quote.lines.map((line, index) => <li key={index}>
        <span>{line.description}{line.quantity > 1 && <small>{line.quantity} × {money(line.unitPriceMinor)}</small>}</span>
        <strong>{money(line.unitPriceMinor * line.quantity)}</strong>
      </li>)}
    </ul>
    <dl className="sl-quote-totals">
      <div><dt>Total</dt><dd>{money(quote.totalMinor)}</dd></div>
      <div><dt>50% escrow advance</dt><dd>{money(advance)}</dd></div>
      {deposit !== null && deposit > 0 && <div><dt>Refundable security deposit</dt><dd>{money(deposit)}</dd></div>}
    </dl>
    <details className="sl-quote-terms"><summary>Quotation terms</summary><p>{quote.terms}</p></details>
    {actionable && <div className="sl-checkout-controls">
      <button type="button" className="btn-primary" disabled={busy} onClick={onAccept}>Accept quote</button>
      <button type="button" className="btn-ghost" disabled={busy} onClick={onCounter}>Counter-offer</button>
      <button type="button" className="btn-ghost" disabled={busy} onClick={onDecline}>Decline quote</button>
    </div>}
  </article>;
}

export default function ConnectedBookingConversation({ booking, onUpdate, onPayments }: {
  booking: BookingSummary; onUpdate: (booking: BookingSummary) => void; onPayments?: () => void;
}) {
  const heading = useId();
  const { account } = useBackendAccount();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [messageCursor, setMessageCursor] = useState<string | null>(null);
  const [quoteCursor, setQuoteCursor] = useState<number | null>(null);
  const [revision, setRevision] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState('');
  const [editor, setEditor] = useState<{ initial?: Quote; revision: number } | null>(null);
  const [confirmation, setConfirmation] = useState<{ quote: Quote; decision: 'accepted' | 'declined'; revision: number } | null>(null);
  const operation = useRef<{ controller: AbortController; background: boolean } | null>(null);
  const olderPagesLoaded = useRef({ messages: false, quotes: false });
  const sendKey = useRef<{ body: string; key: string } | null>(null);

  const read = useCallback(async (background = false) => {
    const service = connectedBookingConversation;
    if (!service || !connectedBookings || (operation.current && (background || !operation.current.background))) return;
    operation.current?.controller.abort();
    const controller = new AbortController();
    operation.current = { controller, background };
    if (!background) { setBusy(true); setError(''); }
    try {
      const { signal } = controller;
      const [chat, offers] = await Promise.all([
        service.messages(booking, undefined, signal), service.quotes(booking, undefined, signal),
      ]);
      const detail = await connectedBookings.detail(booking.id, signal);
      if (detail.customerId !== booking.customerId || detail.providerId !== booking.providerId) throw new Error('Unexpected booking');
      if (signal.aborted) return;
      setMessages(current => combine(current, chat.items));
      setQuotes(current => combine(current, offers.items));
      setRevision(detail.revision === offers.bookingRevision ? offers.bookingRevision : null);
      if (!olderPagesLoaded.current.messages) setMessageCursor(chat.nextCursor);
      if (!olderPagesLoaded.current.quotes) setQuoteCursor(offers.nextVersion);
      if (detail.revision !== booking.revision || detail.state !== booking.state || detail.holdExpiresAt !== booking.holdExpiresAt) onUpdate(detail);
    } catch (issue) {
      if (!controller.signal.aborted && !background) {
        setError(failure(issue));
        setRevision(null);
      }
    } finally {
      if (operation.current?.controller === controller) { operation.current = null; setBusy(false); }
    }
  }, [booking, onUpdate]);

  useEffect(() => {
    void read();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void read(true); }, 15_000);
    return () => { window.clearInterval(timer); operation.current?.controller.abort(); operation.current = null; };
  }, [read]);

  const participant = account && (account.id === booking.customerId || account.id === booking.providerId) ? account : undefined;
  const live = useConversationUpdates('booking', booking.id, participant?.id, participant?.activeRole, () => void read(true));

  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (operation.current && !operation.current.background) return;
    operation.current?.controller.abort();
    const controller = new AbortController();
    operation.current = { controller, background: false };
    setBusy(true);
    setError('');
    setNotice('');
    try { await work(controller.signal); }
    catch (issue) {
      if (controller.signal.aborted) return;
      setError(failure(issue));
      if (issue instanceof ApiError && [0, 409, 410].includes(issue.status)) {
        setRevision(null);
        setConfirmation(null);
      }
    } finally {
      if (operation.current?.controller === controller) { operation.current = null; setBusy(false); }
    }
  }

  const service = connectedBookingConversation;
  const actorId = account?.id;
  const conversationOpen = booking.state !== 'rejected';
  const writable = account?.emailVerified && booking.state === 'accepted' && revision !== null && revision === booking.revision;
  const latest = quotes.reduce<Quote | undefined>((last, quote) => !last || last.version < quote.version ? quote : last, undefined);
  const canOffer = Boolean(writable && (actorId === booking.providerId || latest));
  const canDecide = Boolean(writable && latest?.status === 'pending' && latest.authorId !== actorId);
  const timeline: TimelineItem[] = [
    ...messages.map(item => ({ kind: 'message' as const, item })),
    ...quotes.map(item => ({ kind: 'quote' as const, item })),
  ];
  timeline.sort((a, b) => Date.parse(a.item.createdAt) - Date.parse(b.item.createdAt) ||
    (a.kind === 'message' && b.kind === 'message' ? a.item.id.length - b.item.id.length || a.item.id.localeCompare(b.item.id) : 0));

  if (!service || !actorId || (actorId !== booking.customerId && actorId !== booking.providerId)) return null;
  const author = (id: string) => id === actorId ? 'You' : id === booking.providerId ? 'Provider' : 'Customer';
  const api = service;
  const signedIn = actorId;
  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!conversationOpen || !body || body.length > 4000) return;
    void run(async signal => {
      const pending = sendKey.current?.body === body ? sendKey.current : { body, key: crypto.randomUUID() };
      sendKey.current = pending;
      const sent = await api.send(booking, signedIn, pending.key, body, signal);
      if (signal.aborted) return;
      setMessages(current => combine(current, [sent]));
      setDraft('');
      sendKey.current = null;
      setNotice('Message sent.');
    });
  }

  function sendQuote(lines: QuoteLine[], terms: string) {
    if (!canOffer || revision === null || editor?.revision !== revision) return;
    void run(async signal => {
      const { item, bookingRevision } = await api.offer(booking, signedIn, revision, lines, terms, signal);
      if (signal.aborted) return;
      setQuotes(current => combine(current.map(quote => quote.status === 'pending' ? { ...quote, status: 'superseded' } : quote), [item]));
      setRevision(bookingRevision);
      setEditor(null);
      onUpdate({ ...booking, revision: bookingRevision });
      setNotice('Quotation sent.');
    });
  }

  function decide() {
    if (!confirmation || !canDecide || revision === null || confirmation.revision !== revision || confirmation.quote.id !== latest?.id) return;
    const { quote, decision } = confirmation;
    void run(async signal => {
      const { item, bookingRevision } = await api.decide(booking, quote, signedIn, revision, decision, signal);
      if (signal.aborted) return;
      setQuotes(current => combine(current, [item]));
      setRevision(bookingRevision);
      setConfirmation(null);
      onUpdate({ ...booking, revision: bookingRevision, state: decision === 'accepted' ? 'agreed' : booking.state });
      setNotice(decision === 'accepted' ? 'Quotation accepted.' : 'Quotation declined.');
    });
  }

  function older() {
    void run(async signal => {
      if (messageCursor !== null) {
        const page = await api.messages(booking, messageCursor, signal);
        if (signal.aborted) return;
        olderPagesLoaded.current.messages = true;
        setMessages(current => combine(current, page.items));
        setMessageCursor(page.nextCursor);
      }
      if (quoteCursor !== null) {
        const page = await api.quotes(booking, quoteCursor, signal);
        if (signal.aborted) return;
        olderPagesLoaded.current.quotes = true;
        setQuotes(current => combine(current, page.items));
        setQuoteCursor(page.nextVersion);
      }
    });
  }

  return <section aria-labelledby={heading} className="sl-booking-payments sl-conversation">
    <div className="sl-payment-heading">
      <div>
        <h3 id={heading}>Booking conversation</h3>
        <p className="sl-conversation-meta">{live ? 'Live messages' : 'Checking for new messages periodically'}</p>
      </div>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => void read()}>Refresh conversation</button>
    </div>
    {busy && revision === null && <p role="status">Loading conversation…</p>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {revision !== null && !timeline.length && <p>No messages or quotations yet.</p>}
    {(messageCursor !== null || quoteCursor !== null) && <button type="button" className="btn-ghost" disabled={busy} onClick={older}>Load earlier activity</button>}
    <ol className="sl-conversation-timeline" aria-label="Conversation activity">
      {timeline.map(({ kind, item }) => kind === 'message' ? <li className="sl-chat-message" key={'message:' + item.id}>
        <p className="sl-conversation-meta">{author(item.authorId)} · <time dateTime={item.createdAt}>{time.format(new Date(item.createdAt))}</time></p>
        {item.body && <p className="sl-chat-body">{item.body}</p>}
        {item.attachments.length > 0 && <ul>{item.attachments.map(file => <li key={file.id}>{file.filename}</li>)}</ul>}
      </li> : <li key={'quote:' + item.id}>
        <QuotationCard booking={booking} quote={item} author={author(item.authorId)} actionable={canDecide && !editor && !confirmation && item.id === latest?.id}
          busy={busy} onAccept={() => { if (revision !== null) setConfirmation({ quote: item, decision: 'accepted', revision }); }}
          onDecline={() => { if (revision !== null) setConfirmation({ quote: item, decision: 'declined', revision }); }}
          onCounter={() => { if (revision !== null) setEditor({ initial: item, revision }); }} />
      </li>)}
    </ol>
    {confirmation && <section className="sl-conversation-form" aria-label="Confirm quotation decision">
      <h4>{confirmation.decision === 'accepted' ? 'Confirm acceptance' : 'Confirm decline'}</h4>
      <p>Quotation {confirmation.quote.version} · {money(confirmation.quote.totalMinor)}</p>
      {confirmation.decision === 'accepted' && <p>Acceptance records the booking agreement. The escrow advance is paid separately.</p>}
      {confirmation.revision !== revision && <p role="alert">The quotation changed. Review the latest offer before continuing.</p>}
      <div className="sl-checkout-controls">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => setConfirmation(null)}>Go back</button>
        <button type="button" className="btn-primary" disabled={busy || !canDecide || confirmation.revision !== revision} onClick={decide}>
          {confirmation.decision === 'accepted' ? 'Confirm acceptance' : 'Confirm decline'}
        </button>
      </div>
    </section>}
    {editor && <QuoteComposer initial={editor.initial} busy={busy} canSubmit={canOffer && editor.revision === revision}
      onCancel={() => setEditor(null)} onSubmit={sendQuote} />}
    {editor && editor.revision !== revision && <div className="sl-checkout-controls">
      <p role="status">The booking changed. Review the latest activity before sending this draft.</p>
      {canOffer && revision !== null && <button type="button" className="btn-ghost" disabled={busy}
        onClick={() => setEditor(current => current && { ...current, revision })}>Keep draft for updated booking</button>}
    </div>}
    {!editor && !confirmation && canOffer && <button type="button" className="btn-ghost" disabled={busy}
      onClick={() => { if (revision !== null) setEditor({ revision }); }}>Create quotation</button>}
    {booking.state === 'agreed' && onPayments && <button type="button" className="btn-primary" onClick={onPayments}>Go to payment orders</button>}
    {conversationOpen && <form className="sl-conversation-form" onSubmit={sendMessage}>
      <label className="mg-field">Message<textarea rows={2} required maxLength={4000} value={draft} onChange={e => setDraft(e.target.value)} /></label>
      <button type="submit" className="btn-ghost" disabled={busy || !draft.trim()}>Send message</button>
    </form>}
  </section>;
}
