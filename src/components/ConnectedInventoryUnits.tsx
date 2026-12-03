import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import {
  inventoryDestinations, inventoryStates, inventoryUnits, normalizeSerial,
  type InventoryMovement, type InventoryStatus, type InventoryUnit, type UnitChange,
} from '../lib/connectedInventoryUnits';
import { Badge, Empty, Notice } from './DashboardUI';

const dateTime = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const showTime = (time: string) => dateTime.format(new Date(time));
const errorMessage = (error: unknown) => error instanceof ApiError
  ? error.message : 'StageLink could not complete this request. Refresh to check the saved units.';

function MovementHistory({ unit }: { unit: InventoryUnit }) {
  const [items, setItems] = useState<InventoryMovement[]>([]);
  const [before, setBefore] = useState<string>();
  const [next, setNext] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!inventoryUnits) return;
    const controller = new AbortController();
    setError('');
    setPending(true);
    inventoryUnits.history(unit.id, before, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setItems(current => before ? [...current, ...page.items] : page.items);
      setNext(page.nextCursor);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [unit.id, before, attempt]);

  return <section className="sl-conversation-form" aria-label={'Movement history for ' + unit.serial}>
    <h4>Movement history</h4>
    <Notice error>{error}</Notice>
    {pending && <p role="status">Loading movement history…</p>}
    {!pending && !error && !items.length && <p>No movements are recorded.</p>}
    <ol className="grid gap-2">
      {items.map(item => <li className="mg-notice" key={item.id}>
        <p><strong>{item.fromStatus ? inventoryStates[item.fromStatus] + ' → ' : ''}{inventoryStates[item.toStatus]}</strong> · {showTime(item.createdAt)}</p>
        <p>{item.reason}</p>
        {item.custodyReference && <p>Custody reference {item.custodyReference}</p>}
        {item.dueAt && <p>Expected return {showTime(item.dueAt)} (Sri Lanka time)</p>}
      </li>)}
    </ol>
    {error ? <button className="btn-ghost" type="button" disabled={pending} onClick={() => setAttempt(value => value + 1)}>Retry history</button>
      : next && <button className="btn-ghost" type="button" disabled={pending} onClick={() => setBefore(next)}>Load older movements</button>}
  </section>;
}

function MoveUnit({ unit, published, busy, onMove, onCancel }: {
  unit: InventoryUnit; published: boolean; busy: boolean; onMove: (change: UnitChange) => void; onCancel: () => void;
}) {
  const [status, setStatus] = useState<InventoryStatus | ''>('');
  const [reason, setReason] = useState('');
  const [custodyReference, setCustodyReference] = useState('');
  const [due, setDue] = useState('');
  const [error, setError] = useState('');
  const destinations = inventoryDestinations(unit.status, published);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!status || !destinations.includes(status) || !reason.trim()) return setError('Choose a new status and enter a reason.');
    if (status === 'out') {
      const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(due) ? Date.parse(due + ':00+05:30') : NaN;
      if (!custodyReference.trim() || !Number.isFinite(timestamp) || timestamp <= Date.now()) {
        return setError('Enter a custody reference and a future return time in Sri Lanka time.');
      }
      onMove({ status, reason, custodyReference, dueAt: new Date(timestamp).toISOString() });
    } else {
      onMove({ status, reason });
    }
    setError('');
  };
  return <form className="sl-conversation-form" aria-label={'Change status for ' + unit.serial} onSubmit={submit}>
    <fieldset className="grid gap-3" disabled={busy}>
      <legend>Change unit status</legend>
      <Notice error>{error}</Notice>
      <label className="mg-field">New status<select value={status} required onChange={event => setStatus(event.target.value as InventoryStatus | '')}>
        <option value="">Choose status</option>
        {destinations.map(value => <option key={value} value={value}>{inventoryStates[value]}</option>)}
      </select></label>
      {status === 'out' && <div className="mg-fields">
        <label className="mg-field">Custody reference<input required maxLength={120} value={custodyReference} onChange={event => setCustodyReference(event.target.value)} /></label>
        <label className="mg-field">Expected return (Sri Lanka time)<input type="datetime-local" required value={due} onChange={event => setDue(event.target.value)} /></label>
      </div>}
      <label className="mg-field">Reason<textarea rows={2} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      {status === 'retired' && <p className="mg-muted">Retired units cannot return to rental stock.</p>}
      <div className="mg-actions">
        <button className="btn-primary" type="submit">Save status</button>
        <button className="btn-ghost" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
  </form>;
}

export default function ConnectedInventoryUnits({ listingId, published, disabled }: { listingId: string; published: boolean; disabled: boolean }) {
  const [items, setItems] = useState<InventoryUnit[]>([]);
  const [page, setPage] = useState<{ after?: string }>({});
  const [next, setNext] = useState<string | null>(null);
  const [active, setActive] = useState<{ kind: 'move' | 'history'; id: string } | null>(null);
  const [serial, setSerial] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(() => {
    if (!inventoryUnits) return;
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    inventoryUnits.list(listingId, page.after, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setItems(current => page.after
        ? [...current, ...result.items.filter(row => !current.some(unit => unit.id === row.id))]
        : result.items);
      setNext(result.nextCursor);
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError(errorMessage(issue));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [listingId, page]);

  if (!inventoryUnits) return <Notice error>StageLink could not connect to equipment inventory.</Notice>;
  const api = inventoryUnits;
  const busy = disabled || saving || loading;
  const refresh = () => { setActive(null); setPage({}); };

  const write = async (action: (signal: AbortSignal) => Promise<InventoryUnit>, registering: boolean) => {
    if (busy || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setSaving(true);
    setSaveError('');
    setNotice('');
    try {
      const updated = await action(controller.signal);
      if (controller.signal.aborted) return;
      setItems(current => registering ? [updated, ...current.filter(unit => unit.id !== updated.id)]
        : current.map(unit => unit.id === updated.id ? updated : unit));
      if (registering) setSerial('');
      setActive(null);
      setNotice(registering ? 'Registered ' + updated.serial + '.' : 'Saved status for ' + updated.serial + '.');
    } catch (issue) {
      if (controller.signal.aborted) return;
      setSaveError(errorMessage(issue));
      if (issue instanceof ApiError && (issue.code === 'REVISION_CONFLICT' || issue.code === 'INVENTORY_INSPECTION_ACTIVE' ||
          issue.code === 'INVALID_INVENTORY_TRANSITION' || issue.status === 0 || issue.status >= 500)) refresh();
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
      if (!controller.signal.aborted) setSaving(false);
    }
  };
  const register = (event: FormEvent) => {
    event.preventDefault();
    if (!normalizeSerial(serial)) return setSaveError('Enter a serial using letters, numbers, spaces, or . _ / - after the first character.');
    void write(signal => api.register(listingId, serial, signal), true);
  };
  const show = (kind: 'move' | 'history', id: string) => {
    setSaveError('');
    setActive(current => current?.kind === kind && current.id === id ? null : { kind, id });
  };

  return <div className="grid gap-3">
    <p className="mg-muted">Once you register serials, availability considers eligible units, the listing’s stock limit, and active reservations.</p>
    <form className="sl-conversation-form" onSubmit={register} aria-label="Register an equipment unit">
      <fieldset className="mg-actions" disabled={busy}>
        <label className="mg-field">Serial number<input value={serial} required maxLength={100} onChange={event => setSerial(event.target.value)} /></label>
        <button className="btn-primary" type="submit">Register unit</button>
      </fieldset>
    </form>
    <Notice error>{saveError}</Notice>
    <Notice>{notice}</Notice>
    <div><button className="btn-ghost" type="button" disabled={busy} onClick={refresh}>Refresh equipment units</button></div>
    <Notice error>{loadError}</Notice>
    {loading && <p role="status">Loading equipment units…</p>}
    {!loading && !loadError && !items.length && <Empty title="No serial numbers registered" />}
    {items.map(unit => {
      const open = active?.id === unit.id ? active.kind : null;
      return <article className="mg-suggestion" key={unit.id}>
        <div className="sl-payment-heading"><h3 className="break-all">{unit.serial}</h3>
          <Badge value={unit.overdue ? 'failed' : unit.status === 'available' ? 'live' : unit.status}>
            {inventoryStates[unit.status]}{unit.overdue && ' · Overdue'}
          </Badge></div>
        {unit.custodyReference && <p className="break-all">Custody reference {unit.custodyReference}</p>}
        {unit.dueAt && <p>Expected return {showTime(unit.dueAt)} (Sri Lanka time)</p>}
        <div className="mg-actions">
          {inventoryDestinations(unit.status, published).length > 0 && <button className="btn-ghost" type="button" disabled={busy}
            aria-label={'Change status for ' + unit.serial} aria-expanded={open === 'move'} onClick={() => show('move', unit.id)}>Change status</button>}
          <button className="btn-ghost" type="button" disabled={busy} aria-label={'Movement history for ' + unit.serial}
            aria-expanded={open === 'history'} onClick={() => show('history', unit.id)}>Movement history</button>
        </div>
        {open === 'move' && <MoveUnit unit={unit} published={published} busy={busy} onCancel={() => setActive(null)}
          onMove={change => void write(signal => api.move(unit, change, signal), false)} />}
        {open === 'history' && <MovementHistory unit={unit} />}
      </article>;
    })}
    {next && !loadError && <div><button className="btn-ghost" type="button" disabled={busy} onClick={() => setPage({ after: next })}>Load more equipment units</button></div>}
  </div>;
}
