import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedEmailCampaigns, type MarketingPreference } from '../lib/connectedEmailCampaigns';
import { Notice } from './DashboardUI';

export default function PromotionalEmailPreference({ canOptIn }: { canOptIn: boolean }) {
  const [saved, setSaved] = useState<MarketingPreference | null>(null);
  const [optIn, setOptIn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);

  async function refresh(next?: boolean) {
    const api = connectedEmailCampaigns;
    if (!api || active.current) return;
    if (next !== undefined && (!saved || (next && !canOptIn))) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const latest = next === undefined || !saved
        ? await api.readPreference(signal)
        : await api.savePreference(saved.revision, next, signal);
      if (signal.aborted) return;
      setSaved(latest);
      setOptIn(latest.emailOptIn);
      if (next !== undefined) setNotice(next ? 'Promotional email enabled.' : 'Promotional email disabled.');
    } catch (cause) {
      if (signal.aborted) return;
      if (cause instanceof ApiError && cause.code === 'MARKETING_PREFERENCES_CHANGED') {
        setSaved(null);
        setError('Your preference changed in another session. Reload the saved setting before making changes.');
      } else setError(cause instanceof ApiError ? cause.message : 'Could not load or save your preference. Try again.');
    } finally {
      if (active.current === controller) active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void refresh();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, []);

  return <section className="grid gap-2 border-t border-white/10 pt-3" aria-label="Promotional email" aria-busy={busy}>
    <h3 className="font-semibold">Promotional email</h3>
    <p className="mg-muted">Choose whether to receive StageLink news and offers at your current email address. Booking and security messages use their own settings.</p>
    {!canOptIn && <p className="mg-muted">Verify your member email to subscribe.</p>}
    {saved ? <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void refresh(optIn); }}>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={optIn} disabled={busy || (!canOptIn && !optIn)} onChange={event => setOptIn(event.target.checked)} />
        Receive promotional email
      </label>
      <button type="submit" className="btn-primary justify-self-start" disabled={busy || optIn === saved.emailOptIn}>Save email preference</button>
    </form> : busy ? <p role="status">Loading email preference…</p> :
      <button type="button" className="btn-ghost justify-self-start" onClick={() => void refresh()}>Reload email preference</button>}
    <Notice>{notice}</Notice>
    <Notice error>{error}</Notice>
  </section>;
}
