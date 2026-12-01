import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import {
  connectedReminderOperations, reminderStatus, reminderStatuses,
  type ConnectedReminder, type ReminderAction, type ReminderChannel, type ReminderFilters, type ReminderStatus,
} from '../lib/connectedReminderOperations';
import { Empty, Modal, Notice, Panel } from './DashboardUI';
import '../reminders.css';

type Snapshot = Awaited<ReturnType<NonNullable<typeof connectedReminderOperations>['list']>>;
type Command = { reminder: ConnectedReminder; action: ReminderAction };
const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });

function QueueResults({ channel, filters }: { channel: ReminderChannel; filters: ReminderFilters }) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(true);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [command, setCommand] = useState<Command | null>(null);
  const [changing, setChanging] = useState(false);
  const active = useRef<AbortController | null>(null);

  async function load(cursor?: string) {
    if (active.current || !connectedReminderOperations) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setProblem('');
    try {
      const next = await connectedReminderOperations.list(channel, filters, cursor, controller.signal);
      if (!controller.signal.aborted) setSnapshot(previous => ({
        ...next,
        items: cursor && previous ? [...previous.items, ...next.items.filter(item => !previous.items.some(row => row.id === item.id))] : next.items,
      }));
    } catch {
      if (!controller.signal.aborted) setProblem('The reminder queue could not be loaded. Refresh to try again.');
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  useEffect(() => {
    void load();
    return () => { active.current?.abort(); active.current = null; };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!command || !connectedReminderOperations || active.current) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (reason.length < 10 || reason.length > 500) { setProblem('Enter a reason with 10 to 500 characters.'); return; }
    const controller = new AbortController();
    active.current = controller;
    setChanging(true);
    setProblem('');
    setNotice('');
    try {
      await connectedReminderOperations.change(channel, command.reminder, command.action, reason, controller.signal);
      if (controller.signal.aborted) return;
      setNotice(command.action === 'cancel' ? 'Reminder cancelled.' : 'Email reminder scheduled for retry.');
      setCommand(null);
      active.current = null;
      void load();
    } catch {
      if (!controller.signal.aborted) setProblem('The reminder could not be updated. If its delivery status changed, refresh the queue and review it again.');
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setChanging(false);
    }
  }

  return <>
    <div className="sl-reminder-health">
      <span>{snapshot ? snapshot.enabled ? 'Delivery scheduling enabled' : 'Delivery scheduling paused' : 'Delivery scheduling status unavailable'}</span>
      {snapshot?.hourlyLimit && <span>Shared SMS limit · {snapshot.hourlyLimit} per hour</span>}
      <button type="button" className="btn-ghost" onClick={() => { setNotice(''); void load(); }} disabled={busy || changing}>Refresh queue</button>
    </div>
    <Notice>{notice}</Notice>
    {!command && <Notice error>{problem}</Notice>}
    {busy && <p role="status" className="sl-reminder-copy">Checking reminders…</p>}
    {snapshot && <>
      <dl className="sl-reminder-counts" aria-label="Reminder counts">{snapshot.counts.map(({ status, count }) =>
        <div key={status}><dt>{reminderStatus[status]}</dt><dd>{count}</dd></div>)}</dl>
      <p className="sl-reminder-note">Counts cover the selected reminder window. The status filter applies to the job list.</p>
      <div className="sl-reminder-list" role="list" aria-label="Reminder jobs">{snapshot.items.map(row =>
        <article className="sl-reminder-row" role="listitem" key={row.id}>
          <div><span className={`sl-reminder-status sl-reminder-${row.status}`}>{reminderStatus[row.status]}</span><strong>{row.offsetHours}-hour {channel === 'sms' ? 'SMS' : 'email'}</strong></div>
          <div><strong>Booking</strong><span>{row.bookingId}</span><span>Event starts · {date.format(new Date(row.startsAt))}</span></div>
          <div><strong>Scheduled for</strong><time dateTime={row.dueAt}>{date.format(new Date(row.dueAt))}</time>{row.attempts !== null && <span>{row.attempts} of 3 attempts</span>}</div>
          <div>
            {row.lastCode && <span>{row.lastCode.replace(/_/g, ' ')}</span>}
            {row.cancellation && <span>Cancelled {date.format(new Date(row.cancellation.createdAt))} · {row.cancellation.reason}</span>}
            {row.canRetry && <button type="button" className="btn-ghost" disabled={busy || Boolean(problem)} onClick={() => setCommand({ reminder: row, action: 'retry' })}>Retry email</button>}
            {row.canCancel && <button type="button" className="btn-ghost" disabled={busy || Boolean(problem)} onClick={() => setCommand({ reminder: row, action: 'cancel' })}>Cancel reminder</button>}
          </div>
        </article>)}</div>
      {!busy && !snapshot.items.length && <Empty title="No reminders match.">Change the status or reminder window to see other bookings.</Empty>}
      {snapshot.nextCursor && <button type="button" className="btn-ghost sl-reminder-load" disabled={busy} onClick={() => void load(snapshot.nextCursor ?? undefined)}>Load more reminders</button>}
    </>}
    {command && <Modal title={command.action === 'cancel' ? 'Cancel this reminder?' : 'Retry this email reminder?'}
      onClose={() => { if (!changing) { setCommand(null); setProblem(''); } }}>
      <form onSubmit={submit} className="sl-reminder-detail">
        <p>Booking {command.reminder.bookingId} · {command.reminder.offsetHours}-hour reminder</p>
        <label className="mg-field">Reason for the operations log<textarea name="reason" rows={3} minLength={10} maxLength={500} required disabled={changing} /></label>
        <Notice error>{problem}</Notice>
        <div className="sl-reminder-tools"><button type="button" className="btn-ghost" disabled={changing} onClick={() => { setCommand(null); setProblem(''); }}>Go back</button>
          <button type="submit" className="btn-primary" disabled={changing}>{changing ? 'Updating…' : command.action === 'cancel' ? 'Confirm cancellation' : 'Confirm retry'}</button></div>
      </form>
    </Modal>}
  </>;
}

export default function ConnectedReminderQueue() {
  const { account } = useBackendAccount();
  const [channel, setChannel] = useState<ReminderChannel>('email');
  const [filters, setFilters] = useState<ReminderFilters>({ status: '', offsetHours: '' });
  return <Panel title="Automated reminders queue" className="sl-reminder-panel sl-connected-reminder-panel">
    {account?.activeRole !== 'admin' || !account.emailVerified ? <Notice>Verify your administrator email to view booking reminders.</Notice> : <>
      <p className="sl-reminder-copy">Review the email and SMS reminders StageLink schedules two or 24 hours before bookings. Times use Sri Lanka time.</p>
      <div className="sl-reminder-filters">
        <label className="mg-field">Channel<select value={channel} onChange={event => {
          setChannel(event.target.value as ReminderChannel);
          setFilters(previous => ({ ...previous, status: '' }));
        }}><option value="email">Email</option><option value="sms">SMS</option></select></label>
        <label className="mg-field">Status<select value={filters.status} onChange={event => setFilters(previous => ({ ...previous, status: event.target.value as ReminderStatus | '' }))}>
          <option value="">All statuses</option>{reminderStatuses(channel).map(status => <option key={status} value={status}>{reminderStatus[status]}</option>)}
        </select></label>
        <label className="mg-field">Reminder window<select value={filters.offsetHours} onChange={event => setFilters(previous => ({ ...previous,
          offsetHours: event.target.value === '2' ? 2 : event.target.value === '24' ? 24 : '',
        }))}><option value="">All reminders</option><option value="24">24 hours before</option><option value="2">2 hours before</option></select></label>
      </div>
      <QueueResults key={channel + ':' + filters.status + ':' + filters.offsetHours} channel={channel} filters={filters} />
    </>}
  </Panel>;
}
