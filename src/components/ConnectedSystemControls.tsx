import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { auditLabels, colomboDateTime, connectedSystem, publicSystem, systemId,
  type AdminAnnouncement, type AuditEntry, type MaintenanceStatus, type SystemAction } from '../lib/connectedSystem';
import ConnectedReminderQueue from './ConnectedReminderQueue';
import { ConnectedEmailCampaigns, ConnectedSmsCampaigns } from './ConnectedCampaigns';
import CommunicationReadiness from './CommunicationReadiness';
import { Badge, Modal, Notice, Panel } from './DashboardUI';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const formatDate = (value: string) => date.format(new Date(value));
const message = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not complete this system action.';
const headings = {
  maintenance: 'Change maintenance mode', publish: 'Publish announcement', unpublish: 'Withdraw announcement',
  cache: 'Refresh public announcement cache', sessions: 'Revoke sessions',
} as const;
type Page<T> = { items: T[]; nextCursor: string | null };
type Command =
  | { kind: 'maintenance'; current: MaintenanceStatus }
  | { kind: 'publish'; id: string }
  | { kind: 'unpublish'; current: AdminAnnouncement }
  | { kind: 'cache' | 'sessions' };

function actionInput(command: Command, values: FormData): SystemAction {
  const field = (name: string) => String(values.get(name) ?? '').trim();
  switch (command.kind) {
    case 'maintenance':
      return { kind: 'maintenance', revision: command.current.revision, enabled: !command.current.maintenance, message: field('notice') };
    case 'publish': {
      const startsAt = field('starts') ? colomboDateTime(field('starts')) : new Date().toISOString();
      const endsAt = field('ends') ? colomboDateTime(field('ends')) : null;
      if (!field('title') || !field('body')) throw Error('Enter the announcement title and message.');
      if (!startsAt || field('ends') && !endsAt || endsAt && endsAt <= startsAt) throw Error('Enter a valid start and an end after it.');
      return { kind: 'publish', announcement: { id: command.id, title: field('title'), body: field('body'), startsAt, endsAt } };
    }
    case 'unpublish':
      return { kind: 'unpublish', id: command.current.id };
    case 'sessions': {
      const userId = field('userId').toLowerCase();
      const sessionId = field('sessionId').toLowerCase();
      if (!systemId(userId) || sessionId && !systemId(sessionId)) throw Error('Enter a valid user ID and, if needed, a session ID.');
      return { kind: 'sessions', userId, ...(sessionId ? { sessionId } : {}) };
    }
    case 'cache':
      return { kind: 'cache' };
  }
}

function CommandForm({ command, busy, error, onClose, onSubmit }: {
  command: Command; busy: boolean; error: string; onClose: () => void; onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <Modal title={headings[command.kind]} onClose={onClose}>
    <form className="grid gap-3" onSubmit={onSubmit}>
      <fieldset className="grid gap-3" disabled={busy}>
        {command.kind === 'maintenance' && (command.current.maintenance
          ? <p>Resume normal booking and account changes.</p>
          : <><p>StageLink will reject most new writes while maintenance is enabled. Reading, sign-in, safe opt-outs, and eligible recovery actions remain available.</p>
            <label className="mg-field">Public maintenance message <textarea name="notice" rows={3} maxLength={500} /></label></>)}
        {command.kind === 'publish' && <>
          <label className="mg-field">Announcement title<input name="title" required maxLength={120} /></label>
          <label className="mg-field">Public message<textarea name="body" required rows={4} maxLength={1000} /></label>
          <label className="mg-field">Start time (Sri Lanka time)<input type="datetime-local" name="starts" /><small>Leave blank to start now.</small></label>
          <label className="mg-field">End time (Sri Lanka time)<input type="datetime-local" name="ends" /><small>Leave blank to keep it visible until withdrawn.</small></label>
        </>}
        {command.kind === 'unpublish' && <p>Withdraw “{command.current.title}” from the public announcements?</p>}
        {command.kind === 'cache' && <p>Refresh the cached public announcements. This action applies to announcement reads.</p>}
        {command.kind === 'sessions' && <>
          <p>The selected sessions will end immediately. Leave the session ID blank to end every active session for this user.</p>
          <label className="mg-field">User ID<input name="userId" required maxLength={36} autoComplete="off" spellCheck={false} /></label>
          <label className="mg-field">Session ID (optional)<input name="sessionId" maxLength={36} autoComplete="off" spellCheck={false} /></label>
        </>}
        <label className="mg-field">Reason<textarea name="reason" rows={3} required minLength={10} maxLength={500} /></label>
      </fieldset>
      <Notice error>{error}</Notice>
      <div className="mg-actions">
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : headings[command.kind]}</button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>Cancel</button>
      </div>
    </form>
  </Modal>;
}

export default function ConnectedSystemControls() {
  const [promotionalEmailEnabled, setPromotionalEmailEnabled] = useState(false);
  const [current, setCurrent] = useState<MaintenanceStatus | null>(null);
  const [health, setHealth] = useState<'checking' | 'ready' | 'unavailable'>('checking');
  const [announcements, setAnnouncements] = useState<Page<AdminAnnouncement> | null>(null);
  const [audit, setAudit] = useState<Page<AuditEntry> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [command, setCommand] = useState<Command | null>(null);
  const [commandError, setCommandError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const publishRetry = useRef<Extract<SystemAction, {kind:'publish'}> | null>(null);
  const api = connectedSystem;
  const statusApi = publicSystem;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!api || !statusApi) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError('');
    setHealth('checking');
    statusApi.readiness(signal).then(() => { if (!signal.aborted) setHealth('ready'); })
      .catch(() => { if (!signal.aborted) setHealth('unavailable'); });
    Promise.allSettled([statusApi.status(signal), api.announcements(undefined, signal), api.audit(undefined, signal)]).then(([status, rows, events]) => {
      if (signal.aborted) return;
      setCurrent(status.status === 'fulfilled' ? status.value : null);
      setAnnouncements(rows.status === 'fulfilled' ? rows.value : null);
      setAudit(events.status === 'fulfilled' ? events.value : null);
      if ([status, rows, events].some(item => item.status === 'rejected')) setError('Some system information could not be loaded. Refresh to try again.');
      setLoading(false);
    });
    return () => controller.abort();
  }, [api, statusApi, attempt]);

  if (!api) return null;
  const service = api;
  const refresh = () => setAttempt(n => n + 1);
  function start(next: Command) {
    setCommandError('');
    publishRetry.current = null;
    setCommand(next);
  }
  async function loadMore<T extends { id: string }>(page: Page<T> | null,
    fetchPage: (cursor: string, signal: AbortSignal) => Promise<Page<T>>, apply: (rows: Page<T>) => void) {
    if (!page?.nextCursor || active.current || loading) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const next = await fetchPage(page.nextCursor, controller.signal);
      if (next.nextCursor === page.nextCursor) throw Error('The list could not advance. Refresh and try again.');
      const previous = new Set(page.items.map(row => row.id));
      if (!controller.signal.aborted) apply({ items: [...page.items, ...next.items.filter(row => !previous.has(row.id))], nextCursor: next.nextCursor });
    } catch (issue) {
      if (!controller.signal.aborted) setError(message(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command || active.current) return;
    const values = new FormData(event.currentTarget);
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setCommandError('');
    try {
      const action = actionInput(command, values);
      if (action.kind === 'publish' && !values.get('starts')) {
        const previous = publishRetry.current?.announcement;
        if (previous) action.announcement.startsAt = previous.startsAt;
        publishRetry.current = action;
      }
      const result = await service.run(action, String(values.get('reason') ?? '').trim(), controller.signal);
      if (controller.signal.aborted) return;
      setNotice(result);
      setCommand(null);
      refresh();
      window.dispatchEvent(new Event('stagelink:system-updated'));
    } catch (issue) {
      if (controller.signal.aborted) return;
      if (issue instanceof ApiError && issue.code === 'SYSTEM_SETTINGS_CHANGED') {
        setCommand(null);
        setNotice('Another administrator changed maintenance mode. Review the refreshed setting before trying again.');
        refresh();
      } else setCommandError(message(issue));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const blocked = loading || busy;
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>System</h1></div><button className="btn-ghost" type="button" disabled={blocked} onClick={refresh}>Refresh system status</button></div>
    <Notice error>{error}</Notice><Notice>{notice}</Notice>
    <div className="mg-system-health">
      <Panel title="Backend readiness"><Badge value={health === 'ready' ? 'live' : 'pending'}>{health === 'ready' ? 'Ready · PostgreSQL and Redis' : health === 'checking' ? 'Checking…' : 'Unavailable'}</Badge></Panel>
      <Panel title="Booking and account writes"><Badge value={current?.maintenance ? 'paused' : 'live'}>{current ? current.maintenance ? 'Read-only maintenance' : 'Available' : 'Unknown'}</Badge></Panel>
    </div>
    <CommunicationReadiness onPromotionalEmailStatus={setPromotionalEmailEnabled} />
    <ConnectedReminderQueue />
    <ConnectedSmsCampaigns />
    <ConnectedEmailCampaigns enabled={promotionalEmailEnabled} />
    <div className="mg-split">
      <Panel title="Workspace controls">
        <div className="mg-control"><div><h3>Maintenance mode</h3><p>{current?.message ?? 'Control read-only maintenance for StageLink.'}</p></div>
          <button type="button" className="btn-ghost" disabled={blocked || !current} onClick={() => current && start({ kind: 'maintenance', current })}>{current?.maintenance ? 'End maintenance' : 'Enable maintenance'}</button></div>
        <div className="mg-control"><div><h3>Announcement cache</h3><p>Refresh the public announcement feed.</p></div>
          <button type="button" className="btn-ghost" disabled={blocked} onClick={() => start({ kind: 'cache' })}>Refresh announcement cache</button></div>
        <div className="mg-control"><div><h3>User sessions</h3><p>End sessions for a specific account.</p></div>
          <button type="button" className="btn-ghost" disabled={blocked} onClick={() => start({ kind: 'sessions' })}>Revoke sessions</button></div>
      </Panel>
      <Panel title="Public announcements" action={<button type="button" className="btn-primary" disabled={blocked} onClick={() => start({ kind: 'publish', id: crypto.randomUUID() })}>New announcement</button>}>
        {announcements?.items.length === 0 && <p>No announcements have been published.</p>}
        {announcements?.items.map(item => <article className="mg-notice" key={item.id}>
          <Badge value={item.publishedAt ? 'live' : 'paused'}>{item.publishedAt ? 'Published to schedule' : 'Withdrawn'}</Badge>
          <h3 className="break-words">{item.title}</h3><p className="whitespace-pre-wrap break-words">{item.body}</p>
          <p>{formatDate(item.startsAt)}{item.endsAt ? ' to ' + formatDate(item.endsAt) : ' · No end time'} (Sri Lanka time)</p>
          {item.publishedAt && <button type="button" className="btn-ghost" disabled={blocked} onClick={() => start({ kind: 'unpublish', current: item })}>Withdraw</button>}
        </article>)}
        {announcements?.nextCursor && <button type="button" className="btn-ghost" disabled={blocked} onClick={() => void loadMore(announcements, service.announcements, setAnnouncements)}>Load more announcements</button>}
      </Panel>
    </div>
    <Panel title="Operations log">
      {audit?.items.length === 0 && <p>No system changes have been recorded.</p>}
      {audit && <ol className="mg-audit">{audit.items.map(item => <li key={item.id}><span /><div>
        <strong>{auditLabels[item.action]}</strong><p className="break-words">{item.reason}</p>
        <time dateTime={item.createdAt}>{formatDate(item.createdAt)} (Sri Lanka time)</time>
        <p className="break-all">Administrator {item.actorId}{item.targetId && ' · Target ' + item.targetId}</p>
      </div></li>)}</ol>}
      {audit?.nextCursor && <button type="button" className="btn-ghost" disabled={blocked} onClick={() => void loadMore(audit, service.audit, setAudit)}>Load more operations</button>}
    </Panel>
    {command && <CommandForm command={command} busy={busy} error={commandError} onSubmit={submit} onClose={() => {
      if (!busy) setCommand(null);
    }} />}
  </div>;
}
