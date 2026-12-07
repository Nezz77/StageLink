import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { connectedEnquiries, type Enquiry } from '../lib/connectedEnquiries';
import type { CatalogItem } from '../lib/connectedMarketplace';
import { Modal, Notice } from './DashboardUI';

export default function ConnectedEnquiryForm({ item, onClose, onOpen }: {
  item: CatalogItem; onClose: () => void; onOpen: (thread: Enquiry) => void;
}) {
  const { account } = useBackendAccount();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [thread, setThread] = useState<Enquiry | null>(null);
  const [busy, setBusy] = useState(false);
  const send = useRef<AbortController | null>(null);
  const attempt = useRef<{ body: string; key: string } | null>(null);
  useEffect(() => () => send.current?.abort(), []);
  const canSend = account?.activeRole === 'customer' && account.emailVerified;

  async function submit() {
    const body = text.trim();
    if (!connectedEnquiries || !account || !canSend || !body || send.current || thread) return;
    const key = attempt.current?.body === body ? attempt.current.key : crypto.randomUUID();
    attempt.current = { body, key };
    const controller = new AbortController();
    send.current = controller;
    setBusy(true);
    setError('');
    try {
      const created = await connectedEnquiries.open(item, account.id, key, body, controller.signal);
      if (!controller.signal.aborted) setThread(created);
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof ApiError ? issue.message : 'Could not send the enquiry. Try again.');
    } finally {
      send.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title={'Send an enquiry · ' + item.title} onClose={() => { if (!send.current) onClose(); }}>
    {thread ? <>
      <Notice>Enquiry sent.</Notice>
      <button type="button" className="btn-primary" onClick={() => onOpen(thread)}>Open enquiry</button>
    </> : !canSend ? <Notice>Verify your customer email to send an enquiry.</Notice> :
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <p className="mg-muted">Ask about the listing before requesting a booking.</p>
        <label className="mg-field">Enquiry message
          <textarea rows={4} value={text} maxLength={4000} disabled={busy} required onChange={event => setText(event.target.value)} />
        </label>
        <Notice error>{error}</Notice>
        <div className="mg-actions"><button type="submit" className="btn-primary" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send enquiry'}</button></div>
      </form>}
  </Modal>;
}
