import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedCommunications, mailSecurity, type CommunicationStatus, type MailCheck } from '../lib/connectedCommunications';
import { Badge, Notice, Panel } from './DashboardUI';

const localDate = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const checked = (value: string) => localDate.format(new Date(value)) + ' (Sri Lanka time)';
const enabled = (value: boolean) => value ? 'Enabled' : 'Off';
const configured = (value: boolean) => value ? 'Configured' : 'Unavailable';
const message = (error: unknown) => error instanceof ApiError ? error.message : 'The connection information is unavailable. Try again.';

function Details({ items }: { items: [string, string][] }) {
  return <dl className="grid gap-2">{items.map(([label, value]) =>
    <div key={label} className="flex flex-wrap justify-between gap-2"><dt>{label}</dt><dd>{value}</dd></div>
  )}</dl>;
}

export default function CommunicationReadiness({ onPromotionalEmailStatus }: { onPromotionalEmailStatus: (enabled: boolean) => void }) {
  const [status, setStatus] = useState<CommunicationStatus | null>(null);
  const [result, setResult] = useState<MailCheck | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [readError, setReadError] = useState('');
  const [testError, setTestError] = useState('');
  const smtp = useRef<AbortController | null>(null);
  useEffect(() => () => smtp.current?.abort(), []);
  useEffect(() => {
    if (!connectedCommunications) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setReadError('');
    onPromotionalEmailStatus(false);
    connectedCommunications.status(signal).then(data => {
      if (!signal.aborted) {
        setStatus(data);
        onPromotionalEmailStatus(data.email.promotionalEnabled);
      }
    }).catch(error => {
      if (!signal.aborted) setReadError(message(error));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt, onPromotionalEmailStatus]);

  async function runCheck() {
    if (!connectedCommunications || smtp.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    smtp.current = controller;
    setChecking(true);
    setResult(null);
    setTestError('');
    try {
      const data = await connectedCommunications.smtp(signal);
      if (!signal.aborted) {
        setResult(data);
        setAttempt(previous => previous + 1);
      }
    } catch (error) {
      if (!signal.aborted) setTestError(message(error));
    } finally {
      if (smtp.current === controller) smtp.current = null;
      if (!signal.aborted) setChecking(false);
    }
  }

  return <Panel title="Delivery readiness" action={
    <button className="btn-ghost" type="button" disabled={loading || checking} onClick={() => setAttempt(previous => previous + 1)}>Refresh delivery status</button>
  }>
    {loading && <p role="status">Checking delivery settings…</p>}
    <Notice error>{readError}</Notice>
    {status && <>
      <p className="mg-muted">Checked {checked(status.checkedAt)}.</p>
      <div className="mg-split">
        <div className="grid gap-2">
          <h3>Email relay</h3>
          <Details items={[
            ['Transport security', mailSecurity[status.email.security]], ['Authentication', configured(status.email.authenticationConfigured)],
            ['Booking email reminders', enabled(status.email.bookingRemindersEnabled)], ['Promotional email', enabled(status.email.promotionalEnabled)],
          ]} />
          <div className="mg-actions"><button className="btn-ghost" type="button" disabled={checking || loading || Boolean(readError)} onClick={() => void runCheck()}>
            {checking ? 'Checking mail connection…' : 'Check mail connection'}
          </button></div>
          <p className="mg-muted">Checks the relay connection without sending email.</p>
          <Notice error>{testError}</Notice>
          {result && <div className="mg-notice" role="status">
            <Badge value={result.connection === 'ready' ? 'live' : 'paused'}>{result.connection === 'ready' ? 'Relay reachable' : 'Relay unavailable'}</Badge>
            <p>{mailSecurity[result.security]} · {result.latencyMs} ms · {checked(result.checkedAt)}</p>
          </div>}
        </div>
        <div className="grid content-start gap-2">
          <h3>SMS delivery</h3>
          <Details items={[
            ['Provider', configured(status.sms.providerConfigured)], ['Number verification', enabled(status.sms.verificationEnabled)],
            ['Booking SMS reminders', enabled(status.sms.bookingRemindersEnabled)], ['Promotional SMS', enabled(status.sms.promotionalEnabled)],
            ['Hourly submission limit', String(status.sms.hourlyLimit)],
          ]} />
        </div>
      </div>
    </>}
  </Panel>;
}
