import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { ApiError } from '../lib/apiTransport';
import {
  campaignScheduleTime, connectedSmsCampaigns, deliveryLabels, validCampaignBody,
  type AudiencePreview, type Campaign,
} from '../lib/connectedSmsCampaigns';
import {
  connectedEmailCampaigns, validEmailBody, validEmailSubject, type EmailCampaign, type EmailDraft,
} from '../lib/connectedEmailCampaigns';
import { Badge, Empty, Modal, Notice, Panel } from './DashboardUI';
import '../reminders.css';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const labels = { draft: 'Draft', scheduled: 'Scheduled', cancelled: 'Cancelled' };

type CampaignConfig<Row> = {
  channel: 'SMS' | 'email';
  enabled: (row: Row) => boolean;
  list: (after: string | undefined, signal: AbortSignal) => Promise<{ items: Row[]; nextCursor: string | null }>;
  create: (draft: EmailDraft, signal: AbortSignal) => Promise<Row>;
  preview: (row: Row, signal: AbortSignal) => Promise<AudiencePreview>;
  schedule: (row: Row, audience: AudiencePreview, scheduledFor: string, signal: AbortSignal) => Promise<Row>;
  cancel: (row: Row, reason: string, signal: AbortSignal) => Promise<Row>;
};

const createSmsDraft = connectedSmsCampaigns?.create;
const smsConfig: CampaignConfig<Campaign> | null = connectedSmsCampaigns && createSmsDraft ? {
  ...connectedSmsCampaigns,
  channel: 'SMS',
  enabled: row => row.enabled,
  create: ({ id, body, recipientLimit }, signal) => createSmsDraft({ id, body, recipientLimit }, signal),
} : null;

function DraftDialog<Row extends Campaign | EmailCampaign>({ config, onClose, onSave }: {
  config: CampaignConfig<Row>; onClose: () => void; onSave: (row: Row) => void;
}) {
  const email = config.channel === 'email';
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [limit, setLimit] = useState('20');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const draft = useRef<EmailDraft | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const text = body.trim();
    const recipientLimit = Number(limit);
    const title = subject.trim();
    const valid = email ? validEmailSubject(title) && validEmailBody(text) : validCampaignBody(text);
    if (!valid || !Number.isInteger(recipientLimit) || recipientLimit < 1 || recipientLimit > 100) {
      setError(email
        ? 'Enter a subject and message, and set a recipient limit from 1 to 100.'
        : 'Use 1 to 100 supported SMS characters and a recipient limit from 1 to 100.');
      return;
    }
    const saved = draft.current;
    const payload = saved?.body === text && saved.subject === title && saved.recipientLimit === recipientLimit
      ? saved : { id: crypto.randomUUID(), body: text, subject: title, recipientLimit };
    draft.current = payload;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const row = await config.create(payload, controller.signal);
      if (!controller.signal.aborted) onSave(row);
    } catch {
      if (!controller.signal.aborted) setError('The draft could not be saved. Try again to recover the same draft.');
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title={'New ' + config.channel + ' campaign draft'} onClose={() => { if (!busy) onClose(); }}>
    <form className="sl-reminder-detail" onSubmit={submit}>
      {email && <label className="mg-field">Subject
        <input value={subject} onChange={event => setSubject(event.target.value)} maxLength={140} required disabled={busy} />
      </label>}
      <label className="mg-field">Message text
        <textarea value={body} onChange={event => setBody(event.target.value)} maxLength={email ? 4000 : 100} required rows={email ? 5 : 3} disabled={busy} />
      </label>
      <small>{body.length}/{email ? 4000 : 100} characters</small>
      <p>{email
        ? 'StageLink adds an unsubscribe link to the final email.'
        : 'Use English letters, numbers and basic punctuation. StageLink includes opt-out instructions in the final message.'}</p>
      <label className="mg-field">Maximum recipients
        <input type="number" min={1} max={100} step={1} required value={limit} disabled={busy} onChange={event => setLimit(event.target.value)} />
      </label>
      <Notice error>{error}</Notice>
      <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving draft…' : 'Save draft'}</button>
    </form>
  </Modal>;
}

function CampaignDialog<Row extends Campaign | EmailCampaign>({ config, row, onUpdate, onClose }: {
  config: CampaignConfig<Row>; row: Row; onUpdate: (row: Row) => void; onClose: () => void;
}) {
  const enabled = config.enabled(row);
  const [preview, setPreview] = useState<AudiencePreview | null>(null);
  const [cancel, setCancel] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);

  async function perform(operation: 'preview' | 'schedule' | 'cancel', value = '') {
    if (active.current) return;
    const scheduledFor = operation === 'schedule' ? campaignScheduleTime(value) : null;
    if (operation === 'schedule' && (!preview || !scheduledFor)) { setError('Review the audience and choose a valid date and time.'); return; }
    if (operation === 'cancel' && (value.length < 10 || value.length > 500)) { setError('Enter a reason with 10 to 500 characters.'); return; }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (operation === 'preview') {
        const audience = await config.preview(row, controller.signal);
        if (!controller.signal.aborted) setPreview(audience);
      } else {
        const result = operation === 'schedule'
          ? await config.schedule(row, preview!, scheduledFor!, controller.signal)
          : await config.cancel(row, value, controller.signal);
        if (!controller.signal.aborted) {
          onUpdate(result);
          setNotice(operation === 'schedule' ? 'Campaign scheduled.' : 'Campaign cancelled.');
          setPreview(null);
          setCancel(false);
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && ['SMS_CAMPAIGN_AUDIENCE_CHANGED', 'CAMPAIGN_AUDIENCE_CHANGED', 'CAMPAIGN_NO_RECIPIENTS'].includes(cause.code)) {
          setPreview(null);
          setError('Consent changed while you were reviewing. Preview the current audience again.');
        } else {
          setError(cause instanceof ApiError && cause.code === 'INVALID_CAMPAIGN_SCHEDULE'
            ? 'Choose a future time within the next 30 days.' : 'The campaign could not be updated. Try again.');
        }
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title={'Promotional ' + config.channel + ' campaign'} onClose={() => { if (!busy) onClose(); }}>
    <div className="sl-reminder-detail">
      <Badge value={row.state}>{labels[row.state]}</Badge>
      <div className="sl-campaign-message">
        <h3>{'subject' in row ? row.subject : 'Final message'}</h3>
        <p>{'message' in row ? row.message : row.body}</p>
      </div>
      {!enabled && <p>Promotional {config.channel} delivery is paused or unavailable.</p>}
      {row.scheduledFor && <p>Scheduled for {date.format(new Date(row.scheduledFor))} (Sri Lanka time).</p>}
      {row.cancelledAt && <p>Cancelled {date.format(new Date(row.cancelledAt))} (Sri Lanka time). {row.cancellationReason}</p>}
      {row.state === 'draft' ? <div className="sl-reminder-detail">
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => void perform('preview')}>Review opted-in audience</button>
        {preview && <p role="status">{preview.recipientCount} opted-in recipients · maximum {row.recipientLimit}</p>}
        {preview && preview.recipientCount > 0 && enabled && <form className="sl-reminder-detail" onSubmit={event => {
          event.preventDefault();
          void perform('schedule', String(new FormData(event.currentTarget).get('scheduledFor') ?? ''));
        }}>
          <label className="mg-field">Send date and time (Sri Lanka)
            <input type="datetime-local" name="scheduledFor" required disabled={busy} />
          </label>
          <button type="submit" className="btn-primary" disabled={busy}>Schedule {config.channel} campaign</button>
        </form>}
      </div> : <dl className="sl-reminder-counts" aria-label="Campaign delivery counts">{row.deliveryCounts.map(item => <div key={item.status}>
        <dt>{config.channel === 'email' && item.status === 'accepted' ? 'Accepted by mail relay' : deliveryLabels[item.status]}</dt><dd>{item.count}</dd>
      </div>)}</dl>}
      {row.state !== 'cancelled' && !cancel && <button type="button" className="btn-ghost" disabled={busy} onClick={() => setCancel(true)}>Cancel campaign</button>}
      {cancel && <form className="sl-reminder-detail" onSubmit={event => {
        event.preventDefault();
        void perform('cancel', String(new FormData(event.currentTarget).get('reason') ?? '').trim());
      }}>
        <p>Cancellation skips recipients who are still waiting to send. Previously submitted messages may still arrive.</p>
        <label className="mg-field">Reason for cancellation<textarea name="reason" rows={3} minLength={10} maxLength={500} required disabled={busy} /></label>
        <div className="sl-reminder-tools">
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setCancel(false)}>Go back</button>
          <button type="submit" className="btn-primary" disabled={busy}>Confirm cancellation</button>
        </div>
      </form>}
      {busy && <p role="status">Updating campaign…</p>}
      <Notice>{notice}</Notice><Notice error>{error}</Notice>
    </div>
  </Modal>;
}

function CampaignList<Row extends Campaign | EmailCampaign>({ config }: { config: CampaignConfig<Row> }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const active = useRef<AbortController | null>(null);
  const current = rows?.find(row => row.id === selected);

  function store(row: Row) {
    setRows(previous => [row, ...(previous ?? []).filter(item => item.id !== row.id)]);
  }

  async function load(after?: string) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true); setError('');
    try {
      const result = await config.list(after, controller.signal);
      if (!controller.signal.aborted) {
        setRows(previous => after && previous ? [...previous, ...result.items.filter(row => !previous.some(item => item.id === row.id))] : result.items);
        setCursor(result.nextCursor);
      }
    } catch {
      if (!controller.signal.aborted) setError('Campaigns could not be loaded. Refresh to try again.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  useEffect(() => { void load(); return () => { active.current?.abort(); active.current = null; }; }, []);

  return <>
    <div className="sl-reminder-tools">
      <button type="button" className="btn-primary" disabled={busy} onClick={() => setCreating(true)}>New {config.channel} draft</button>
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => void load()}>Refresh campaigns</button>
    </div>
    {busy && <p role="status">Loading campaigns…</p>}
    <Notice error>{error}</Notice>
    {!busy && rows?.length === 0 && <Empty title={'No ' + config.channel + ' campaigns yet.'}>Create a draft to review your first campaign.</Empty>}
    <ul className="sl-reminder-list sl-campaign-list">{[...(rows ?? [])].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).map(row =>
      <li className="sl-reminder-row" key={row.id}>
        <div><strong>{labels[row.state]}</strong><time dateTime={row.createdAt}>{date.format(new Date(row.createdAt))}</time></div>
        <div><strong>{'subject' in row ? row.subject : row.body}</strong><span>{row.state === 'draft' ? 'Maximum ' + row.recipientLimit : row.recipientCount} recipients</span></div>
        <div><button type="button" className="btn-ghost" onClick={() => setSelected(row.id)}>Review campaign</button></div>
      </li>)}</ul>
    {cursor && <button type="button" className="btn-ghost sl-reminder-load" disabled={busy} onClick={() => void load(cursor)}>Load more campaigns</button>}
    {creating && <DraftDialog config={config} onClose={() => setCreating(false)} onSave={row => { store(row); setCreating(false); setSelected(row.id); }} />}
    {current && <CampaignDialog config={config} key={current.id} row={current} onUpdate={store} onClose={() => setSelected(null)} />}
  </>;
}

function ConnectedCampaigns<Row extends Campaign | EmailCampaign>({ config }: { config: CampaignConfig<Row> }) {
  const { account } = useBackendAccount();
  return <Panel title={'Promotional ' + config.channel + ' campaigns'} className="sl-reminder-panel">
    {account?.activeRole === 'admin' && account.emailVerified
      ? <CampaignList config={config} key={account.id} />
      : <Notice>Verify your administrator email to manage {config.channel} campaigns.</Notice>}
  </Panel>;
}

export function ConnectedSmsCampaigns() {
  return smsConfig && <ConnectedCampaigns config={smsConfig} />;
}

export function ConnectedEmailCampaigns({ enabled }: { enabled: boolean }) {
  return connectedEmailCampaigns && <ConnectedCampaigns config={{ ...connectedEmailCampaigns, channel: 'email', enabled: () => enabled }} />;
}
