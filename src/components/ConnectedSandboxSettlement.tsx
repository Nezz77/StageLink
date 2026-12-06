import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { manualStatuses, type PayoutRecord } from '../lib/connectedAdminPayments';
import {
  sandboxPayouts, settlementReason, settlementReference, type SandboxSettlement, type SettlementCommand,
} from '../lib/connectedSandboxPayouts';
import { Badge, Modal, Notice } from './DashboardUI';

const dates = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const amounts = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const date = (value: string) => dates.format(new Date(value)) + ' (Sri Lanka time)';
const message = (cause: unknown) => cause instanceof ApiError ? cause.message : 'StageLink could not load or update the sandbox settlement. Try again.';
const titles = {
  record: 'Record sandbox settlement',
  correct: 'Record corrected sandbox evidence',
  review: 'Review sandbox settlement',
  reverse: 'Reverse sandbox settlement',
} satisfies Record<SettlementCommand['kind'], string>;
const staleRevision = 'MANUAL_PAYOUT_REVISION_CHANGED';

function Evidence({ evidence, current }: { evidence: SandboxSettlement; current: boolean }) {
  return <article className="mg-notice break-words" aria-label={'Settlement revision ' + evidence.revision}>
    <div className="sl-payment-heading">
      <h5>Revision {evidence.revision}{current ? ' · Current' : ''}</h5>
      <Badge value={evidence.state}>{manualStatuses[evidence.state]}</Badge>
    </div>
    <dl className="sl-quote-totals">
      <div><dt>Sandbox reference</dt><dd>{evidence.testReference}</dd></div>
      <div><dt>Provider amount</dt><dd>{amounts.format(evidence.amountMinor / 100)}</dd></div>
      <div><dt>Destination revision</dt><dd>{evidence.destinationRevision}</dd></div>
    </dl>
    <p>Recorded {date(evidence.createdAt)}</p>
    <p className="break-all">Recorded by {evidence.recordedBy}</p>
    <p>{evidence.recordReason}</p>
    {evidence.reviewedAt && <div className="grid gap-1">
      <h6>Independent review</h6>
      <p>Reviewed {date(evidence.reviewedAt)}</p>
      <p className="break-all">Reviewer {evidence.reviewedBy}</p>
      <p>{evidence.reviewReason}</p>
      {evidence.journalId && <p className="break-all">Settlement journal {evidence.journalId}</p>}
    </div>}
    {evidence.reversal && <div className="grid gap-1">
      <h6>Reversal</h6>
      <p>Recorded {date(evidence.reversal.createdAt)}</p>
      <p className="break-all">Recorded by {evidence.reversal.actorId}</p>
      <p>{evidence.reversal.reason}</p>
      <p className="break-all">Reversal journal {evidence.reversal.journalId}</p>
    </div>}
  </article>;
}

function SettlementAction({ kind, record, settlement, close, onSuccess, onStale }: {
  kind: SettlementCommand['kind']; record: PayoutRecord; settlement: SandboxSettlement | null;
  close: () => void; onSuccess: (result: SandboxSettlement) => void; onStale: (notice: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ reason: string; key: string } | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const needsReference = kind === 'record' || kind === 'correct';
  const destination = kind === 'correct' && settlement?.state === 'review_required'
    ? settlement.destinationRevision : record.destinationRevision;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current || !sandboxPayouts) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get('reason') ?? '').trim();
    const testReference = String(form.get('testReference') ?? '').trim().toUpperCase();
    if (!settlementReason(reason) || (needsReference && !settlementReference(testReference))) {
      setError('Use a sandbox reference beginning SBX- and a reason with 10 to 500 characters.');
      return;
    }
    let command: SettlementCommand;
    if (kind === 'record') command = { kind, testReference, reason };
    else {
      if (!settlement) return;
      const revision = settlement.revision;
      if (kind === 'correct') command = { kind, testReference, reason, revision, destinationRevision: destination };
      else if (kind === 'review') {
        const decision = form.get('decision');
        if (decision !== 'confirm' && decision !== 'flag') return;
        command = { kind, decision, reason, revision };
      } else {
        const previous = retry.current;
        const requestKey = previous?.reason === reason ? previous.key : crypto.randomUUID();
        retry.current = { reason, key: requestKey };
        command = { kind, requestKey, reason, revision };
      }
    }
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const result = await sandboxPayouts.write(record, command, controller.signal);
      if (!controller.signal.aborted) onSuccess(result);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.code === staleRevision) onStale('The settlement changed during review. Check the refreshed history.');
      else setError(message(cause));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <Modal title={titles[kind]} onClose={() => { if (!busy) close(); }}>
    <form className="sl-conversation-form" onSubmit={submit}>
      <p>Sandbox ledger · {amounts.format(record.netMinor / 100)} · Destination revision {destination}</p>
      {settlement && <p>Settlement revision {settlement.revision} · {settlement.testReference}</p>}
      {kind === 'record' && <p>Enter the reference from the simulated settlement. A different administrator must review it.</p>}
      {kind === 'correct' && <p>The new reference will be saved as a separate revision for independent review.</p>}
      {kind === 'reverse' && <p>This posts a reversing entry in the sandbox ledger and restores the payout reservation.</p>}
      {needsReference && <label className="mg-field">Sandbox reference
        <input name="testReference" placeholder="SBX-EXAMPLE-001" minLength={8} maxLength={80} required disabled={busy} />
      </label>}
      {kind === 'review' && <label className="mg-field">Decision
        <select name="decision" defaultValue="" required disabled={busy}>
          <option value="" disabled>Choose a decision</option>
          <option value="confirm">Confirm and post to sandbox ledger</option>
          <option value="flag">Flag for correction</option>
        </select>
      </label>}
      <label className="mg-field">Reason
        <textarea name="reason" rows={3} minLength={10} maxLength={500} required disabled={busy} />
      </label>
      <Notice error>{error}</Notice>
      <button type="submit" className="btn-primary justify-self-start" disabled={busy}>{busy ? 'Saving…' : titles[kind]}</button>
    </form>
  </Modal>;
}

export default function ConnectedSandboxSettlement({ record, onStatus }: {
  record: PayoutRecord; onStatus: (value: PayoutRecord['manualSandboxPayoutStatus']) => void;
}) {
  const { account } = useBackendAccount();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [items, setItems] = useState<SandboxSettlement[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [command, setCommand] = useState<SettlementCommand['kind'] | null>(null);
  const active = useRef<AbortController | null>(null);
  const current = items?.[0] ?? null;

  const load = useCallback(async (before?: number) => {
    if (!sandboxPayouts || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const [result, capability] = await Promise.all([
        sandboxPayouts.history(record, before, controller.signal),
        before === undefined ? sandboxPayouts.canReconcile(controller.signal).catch(() => null) : Promise.resolve(null),
      ]);
      if (controller.signal.aborted) return;
      if (before === undefined) setEnabled(capability);
      setItems(previous => before === undefined ? result.items : [...(previous ?? []), ...result.items]);
      setNext(result.nextBeforeRevision);
      if (before === undefined) onStatus(result.items[0]?.state ?? null);
    } catch (cause) {
      if (!controller.signal.aborted) setError(message(cause));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, [record, onStatus]);

  useEffect(() => {
    void load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [load]);

  function saved(result: SandboxSettlement) {
    setCommand(null);
    setNotice('Sandbox settlement record updated.');
    setItems(previous => [result, ...(previous ?? []).filter(entry => entry.revision !== result.revision)]);
    onStatus(result.state);
    void load();
  }

  const administrator = account?.activeRole === 'admin' && account.emailVerified;
  const canStart = items?.length === 0 && record.status === 'reserved' && record.stripeTransferStatus === null && record.netMinor > 0;
  const canReview = current?.state === 'awaiting_review' && current.recordedBy !== account?.id;
  const canCorrect = (current?.state === 'reversed' || current?.state === 'review_required') && record.status === 'reserved';
  const canReverse = current?.state === 'settled' && current.reviewedBy !== account?.id;
  const actions = [
    canStart && 'record', canReview && 'review', canCorrect && 'correct', canReverse && 'reverse',
  ].filter((item): item is SettlementCommand['kind'] => typeof item === 'string');

  return <section className="sl-conversation-form" aria-label="Manual sandbox settlement history">
    <h5>Manual sandbox settlement history</h5>
    <p>Records and journals here use the StageLink sandbox ledger.</p>
    <div className="mg-actions">
      <button type="button" className="btn-ghost" disabled={busy} onClick={() => { setNotice(''); void load(); }}>Refresh settlement history</button>
      {administrator && enabled === true && !error && actions.map(kind =>
        <button type="button" className="btn-primary" key={kind} disabled={busy} onClick={() => setCommand(kind)}>{titles[kind]}</button>)}
    </div>
    {busy && <p role="status">Loading settlement history…</p>}
    <Notice>{notice}</Notice>
    <Notice error>{error}</Notice>
    {!busy && administrator && enabled === false && <p>Manual sandbox updates are disabled.</p>}
    {!busy && administrator && enabled === null && !error && <p>Manual sandbox update settings are unavailable.</p>}
    {items?.length === 0 && <p>No sandbox settlement evidence has been recorded.</p>}
    {current?.state === 'awaiting_review' && current.recordedBy === account?.id && <p>A different administrator must review your evidence.</p>}
    {current?.state === 'settled' && current.reviewedBy === account?.id && <p>A different administrator must record the reversal.</p>}
    {items?.map((evidence, index) => <Evidence evidence={evidence} current={index === 0} key={evidence.id} />)}
    {next !== null && <button type="button" className="btn-ghost justify-self-start" disabled={busy}
      onClick={() => void load(next)}>Load earlier revisions</button>}
    {command && <SettlementAction kind={command} record={record} settlement={current} close={() => setCommand(null)}
      onSuccess={saved} onStale={note => { setCommand(null); setNotice(note); void load(); }} />}
  </section>;
}
