import { useEffect, useId, useRef, useState } from 'react';
import { connectedDocuments, type ConnectedDocument } from '../lib/connectedBookingDocuments';

const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'Asia/Colombo' });
const renderStatus = { pending: 'PDF pending', ready: 'PDF ready', failed: 'PDF generation failed' };

function DocumentPreview({ record, onClose }: { record: ConnectedDocument; onClose: () => void }) {
  const heading = useId();
  const panel = useRef<HTMLElement>(null);
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { panel.current?.focus(); }, []);
  useEffect(() => {
    if (!connectedDocuments) return;
    const controller = new AbortController();
    let url: string | undefined;
    setState({});
    connectedDocuments.pdf(record.id, controller.signal).then(file => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(file);
      setState({ url });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ failed: true });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [record.id, attempt]);
  return <section className="sl-document-preview" aria-labelledby={heading} ref={panel} tabIndex={-1}>
    <div className="sl-payment-heading">
      <h4 id={heading}>{record.title} preview</h4>
      <button type="button" className="btn-ghost" onClick={onClose}>Close preview</button>
    </div>
    {state.url ? <>
      <div className="sl-checkout-controls">
        <a className="btn-ghost" href={state.url} target="_blank" rel="noopener noreferrer">Open PDF in new tab</a>
        <a className="btn-primary" href={state.url} download={record.number + '.pdf'}>Download PDF</a>
      </div>
      <iframe title={record.title + ' PDF'} src={state.url} />
    </> : state.failed
      ? <p role="alert">The PDF could not be loaded. <button type="button" className="btn-ghost" onClick={() => setAttempt(value => value + 1)}>Retry preview</button></p>
      : <p role="status">Loading the private PDF…</p>}
  </section>;
}

export default function ConnectedBookingDocuments({ bookingId }: { bookingId: string }) {
  const heading = useId();
  const [items, setItems] = useState<ConnectedDocument[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const previewButton = useRef<HTMLButtonElement | null>(null);

  async function read(cursor?: string) {
    if (!connectedDocuments || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setBusy(true);
    try {
      const page = await connectedDocuments.list(bookingId, cursor, controller.signal);
      if (!controller.signal.aborted) {
        setItems(other => cursor ? [...(other ?? []), ...page.items.filter(item => !other?.some(row => row.id === item.id))] : page.items);
        setNextCursor(page.nextCursor);
      }
    } catch {
      if (!controller.signal.aborted) setError('Booking documents could not be loaded. Refresh to try again.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  async function retry(record: ConnectedDocument) {
    if (!connectedDocuments || active.current || record.status !== 'failed') return;
    const controller = new AbortController();
    active.current = controller;
    setError('');
    setBusy(true);
    try {
      const item = await connectedDocuments.retry(bookingId, record.id, controller.signal);
      if (!controller.signal.aborted) setItems(rows => rows?.map(row => row.id === item.id ? item : row) ?? null);
    } catch {
      if (!controller.signal.aborted) setError('PDF generation could not be retried. Refresh to check its status.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  useEffect(() => {
    void read();
    return () => { active.current?.abort(); active.current = null; };
  }, [bookingId]);

  function closePreview() {
    setSelected(null);
    requestAnimationFrame(() => previewButton.current?.focus());
  }

  const documents = [...(items ?? [])].sort((a, b) => Date.parse(b.issuedAt) - Date.parse(a.issuedAt));
  return <section className="sl-booking-payments sl-booking-documents" aria-labelledby={heading} aria-busy={busy}>
    <div className="sl-payment-heading">
      <h3 id={heading}>Booking documents</h3>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => void read()}>Refresh documents</button>
    </div>
    <p>Sandbox invoices and receipts for this booking.</p>
    {busy && <p role="status">Checking booking documents…</p>}
    {error && <p role="alert">{error}</p>}
    {items?.length === 0 && !busy && <p>No documents have been issued yet.</p>}
    <ul className="sl-payment-orders">{documents.map(record => <li key={record.id} className="sl-payment-order">
      <div className="sl-payment-order-summary">
        <div>
          <strong>{record.title}</strong>
          <p>{money.format(record.amountMinor / 100)} · <time dateTime={record.issuedAt}>{date.format(new Date(record.issuedAt))}</time></p>
          <p>{renderStatus[record.status]}</p>
        </div>
        {record.status === 'ready' &&
          <button type="button" className="btn-ghost" aria-expanded={selected === record.id} disabled={selected === record.id} onClick={event => {
            previewButton.current = event.currentTarget;
            setSelected(record.id);
          }}>View {record.title.toLowerCase()} PDF</button>}
        {record.status === 'failed' && <button type="button" className="btn-ghost" disabled={busy} onClick={() => void retry(record)}>Retry PDF generation</button>}
      </div>
      {record.status === 'ready' && selected === record.id && <DocumentPreview key={record.id} record={record} onClose={closePreview} />}
    </li>)}</ul>
    {nextCursor && <button type="button" className="btn-ghost" disabled={busy} onClick={() => void read(nextCursor)}>Load more documents</button>}
  </section>;
}
