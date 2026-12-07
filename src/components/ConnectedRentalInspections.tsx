import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { useBackendAccount } from '../lib/BackendAccountContext';
import type { BookingSummary, Journey } from '../lib/connectedBookings';
import {
  checklistPhase, conditions, inspectionStages, phaseLabels, rentalInspections,
  type Inspection, type InspectionAction, type InspectionReport,
} from '../lib/connectedRentalInspections';
import ConfirmDialog from './ConfirmDialog';
import { InspectionPhotoPreview } from './ConnectedInspectionPhotos';
import ConnectedRentalInspectionForm from './ConnectedRentalInspectionForm';
import ConnectedDepositClaim from './ConnectedDepositClaim';
import { Badge, Notice } from './DashboardUI';

const showDate = (value: string) => new Intl.DateTimeFormat('en-LK', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo',
}).format(new Date(value));
const errorMessage = (error: unknown) => error instanceof ApiError ? error.message : 'StageLink could not complete this inspection request.';

function Report({ report, inspection }: { report: InspectionReport; inspection: Inspection }) {
  return <details className="sl-conversation-form">
    <summary>{phaseLabels[report.phase]} report · {showDate(report.submittedAt)} ({report.decision === 'acknowledged'
      ? 'Acknowledged' : report.decision === 'correction' ? 'Correction requested' : report.phase === 'clearance' ? 'Cleared' : 'Awaiting acknowledgment'})</summary>
    <ul className="grid gap-1">{inspection.units.map(unit => {
      const observation = report.evidence.units.find(item => item.unitId === unit.id);
      return observation && <li key={unit.id}><strong>{unit.serial}</strong> · {conditions[observation.condition]}
        {observation.notes && <p className="break-words">{observation.notes}</p>}</li>;
    })}</ul>
    {inspection.accessories.length > 0 && <ul className="grid gap-1">
      {inspection.accessories.map((name, i) => <li key={i}>{name} · {report.evidence.accessories[i] ? 'Present' : 'Missing'}</li>)}
    </ul>}
    {report.evidence.notes && <p className="whitespace-pre-wrap break-words">{report.evidence.notes}</p>}
    {report.correctionReason && <Notice>Correction requested. {report.correctionReason}</Notice>}
    <div className="grid gap-2">
      {report.evidence.photoIds.map((id, index) => <InspectionPhotoPreview key={id} id={id} label={phaseLabels[report.phase] + ' photo ' + (index + 1)} />)}
    </div>
  </details>;
}

function Reports({ inspection }: { inspection: Inspection }) {
  const [older, setOlder] = useState<InspectionReport[]>([]);
  const [next, setNext] = useState<number | null>(inspection.reports.length === 3 ? inspection.reports[2].revision : null);
  const [comparison, setComparison] = useState<{ dispatch: InspectionReport; returned: InspectionReport } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyEnd, setHistoryEnd] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);
  const load = async (kind: 'older' | 'comparison') => {
    if (!rentalInspections || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    setError('');
    setBusy(true);
    try {
      if (kind === 'comparison') {
        const result = await rentalInspections.compare(inspection, controller.signal);
        if (!controller.signal.aborted) setComparison(result);
      } else {
        const page = await rentalInspections.reports(inspection, next ?? undefined, controller.signal);
        if (!controller.signal.aborted) {
          setOlder(current => [...current, ...page.reports]);
          setNext(page.nextRevision);
          setHistoryEnd(!page.reports.length);
        }
      }
    } catch (issue) {
      if (!controller.signal.aborted) setError(errorMessage(issue));
    } finally {
      inFlight.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  if (!inspection.reports.length) return null;
  const canCompare = ['return_ack', 'quarantined', 'clearance_draft', 'cleared'].includes(inspection.stage);
  return <section className="grid gap-2" aria-label="Inspection reports">
    <h4>Inspection reports</h4>
    <Notice error>{error}</Notice>
    <div className="mg-actions">
      {next && <button className="btn-ghost" disabled={busy} type="button" onClick={() => void load('older')}>Load older inspection reports</button>}
      {canCompare && <button className="btn-ghost" type="button" disabled={busy} aria-expanded={Boolean(comparison)}
        onClick={() => comparison ? setComparison(null) : void load('comparison')}>{comparison ? 'Hide comparison' : 'Compare dispatch and return'}</button>}
    </div>
    {historyEnd && <p role="status">There are no older inspection reports.</p>}
    {comparison && <section className="sl-conversation-form" aria-label="Dispatch and return comparison">
      <h4>Dispatch and return comparison</h4>
      <ul className="grid gap-2">{inspection.units.map(unit => {
        const before = comparison.dispatch.evidence.units.find(item => item.unitId === unit.id);
        const after = comparison.returned.evidence.units.find(item => item.unitId === unit.id);
        return before && after && <li key={unit.id}><strong>{unit.serial}</strong> · {conditions[before.condition]} → {conditions[after.condition]}</li>;
      })}{inspection.accessories.map((name, index) => <li key={index}><strong>{name}</strong> · {comparison.dispatch.evidence.accessories[index] ? 'Present' : 'Missing'}
        {' → '}{comparison.returned.evidence.accessories[index] ? 'Present' : 'Missing'}</li>)}</ul>
    </section>}
    {[...inspection.reports, ...older].map(report => <Report report={report} inspection={inspection} key={report.revision} />)}
  </section>;
}

function CustomerDecision({ busy, phase, onChange }: { busy: boolean; phase: 'dispatch' | 'return'; onChange: (action: InspectionAction) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [correcting, setCorrecting] = useState(false);
  return <fieldset className="sl-conversation-form" disabled={busy}>
    <legend>{phaseLabels[phase]} acknowledgment</legend>
    <label className="flex items-baseline gap-2">
      <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
      I reviewed the {phase} report and confirm the recorded condition.
    </label>
    <div className="mg-actions">
      <button className="btn-primary" type="button" disabled={!confirmed} onClick={() => onChange({ type: 'acknowledge' })}>Acknowledge {phase}</button>
      <button className="btn-ghost" type="button" aria-expanded={correcting} onClick={() => setCorrecting(value => !value)}>Request correction</button>
    </div>
    {correcting && <>
      <label className="mg-field">What needs correcting?<textarea rows={3} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <button className="btn-primary justify-self-start" type="button" disabled={reason.trim().length < 10}
        onClick={() => onChange({ type: 'corrections', reason })}>Send correction request</button>
    </>}
  </fieldset>;
}

export default function ConnectedRentalInspections({ booking, journey, provider, onRefresh }: {
  booking: BookingSummary; journey: Journey; provider: boolean; onRefresh: () => void;
}) {
  const { account } = useBackendAccount();
  const [inspection, setInspection] = useState<Inspection | null | undefined>();
  const [accessories, setAccessories] = useState('');
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmAbandon, setConfirmAbandon] = useState(false);
  const mutation = useRef<AbortController | null>(null);
  const fetchInspection = useRef<AbortController | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!open || !rentalInspections) return;
    const controller = new AbortController();
    fetchInspection.current = controller;
    setLoadError('');
    rentalInspections.read(booking.id, provider, controller.signal).then(value => {
      if (!controller.signal.aborted) setInspection(value);
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError(errorMessage(issue));
    });
    return () => controller.abort();
  }, [attempt, booking.id, open, provider]);
  if (!rentalInspections) return null;
  const api = rentalInspections;
  const canWrite = Boolean(account?.emailVerified && !journey.cancelledAt && !loadError);
  const ended = Date.parse(booking.endsAt) <= Date.now();
  const phase = inspection && checklistPhase[inspection.stage];
  const awaiting = inspection?.stage === 'dispatch_ack' ? 'dispatch' : inspection?.stage === 'return_ack' ? 'return' : null;
  const refresh = () => setAttempt(value => value + 1);
  const write = async (task: (signal: AbortSignal) => Promise<Inspection>, success: string) => {
    if (!canWrite || mutation.current) return;
    fetchInspection.current?.abort();
    const controller = new AbortController();
    mutation.current = controller;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const saved = await task(controller.signal);
      if (!controller.signal.aborted) { setInspection(saved); setNotice(success); onRefresh(); }
    } catch (issue) {
      if (controller.signal.aborted) return;
      setError(errorMessage(issue));
      if (issue instanceof ApiError && (issue.status === 409 || issue.status === 0 || issue.status >= 500)) refresh();
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const start = (event: FormEvent) => {
    event.preventDefault();
    const lines = accessories.split('\n').map(name => name.trim()).filter(Boolean);
    if (lines.length > 40 || lines.some(name => name.length > 120) || new Set(lines.map(name => name.toLowerCase())).size !== lines.length) {
      return setError('Enter up to 40 distinct inclusions, one per line, with no more than 120 characters per inclusion.');
    }
    void write(signal => api.open(booking.id, lines, signal), 'Dispatch checklist opened.');
  };
  const change = (action: InspectionAction, success: string) => {
    if (inspection) void write(signal => api.change(inspection, action, signal), success);
  };
  return <section className="sl-conversation-form" aria-label="Equipment handover and return inspection">
    <div className="sl-payment-heading">
      <h3>Equipment inspection</h3>
      <button className="btn-ghost" type="button" aria-expanded={open} disabled={busy}
        onClick={() => setOpen(value => !value)}>{open ? 'Hide inspection' : 'Open inspection'}</button>
    </div>
    {open && <>
      <Notice error>{loadError || error}</Notice><Notice>{notice}</Notice>
      <div><button className="btn-ghost" type="button" disabled={busy} onClick={refresh}>Refresh inspection</button></div>
      {inspection === undefined && !loadError && <p role="status">Loading the booking inspection…</p>}
      {inspection === null && <>
        <p>The dispatch report records the allocated serial numbers, included accessories, and equipment condition.</p>
        {provider && journey.advancePaid && !ended && canWrite ? <form className="sl-conversation-form" onSubmit={start}>
          <label className="mg-field">Package inclusions (one per line)<textarea rows={3} value={accessories} maxLength={4840} disabled={busy}
            onChange={event => setAccessories(event.target.value)} /></label>
          <button className="btn-primary justify-self-start" type="submit" disabled={busy}>Start pre-dispatch inspection</button>
        </form> : <p>The renter can open dispatch during the reserved window after the advance is confirmed.</p>}
      </>}
      {inspection && <>
        <Badge value={inspection.stage === 'cleared' ? 'live' : inspection.stage}>{inspectionStages[inspection.stage]}</Badge>
        {inspection.stage === 'quarantined' && <p>The return report shows a discrepancy. The equipment remains out of rentable stock until clearance.</p>}
        {inspection.stage === 'cleared' && <p>The inspection is complete and the allocated equipment is available again.</p>}
        {awaiting && provider && <p>The customer can acknowledge the report or request a correction.</p>}
        <Reports key={'reports:' + inspection.revision} inspection={inspection} />
        {['quarantined', 'clearance_draft', 'cleared'].includes(inspection.stage) &&
          <ConnectedDepositClaim inspection={inspection} provider={provider} verified={Boolean(account?.emailVerified)}
            cancelled={Boolean(journey.cancelledAt)} />}
        {!canWrite && !journey.cancelledAt && !account?.emailVerified && <p>Verify your email to submit or acknowledge an inspection.</p>}
        {!provider && awaiting && canWrite && <CustomerDecision key={'decision:' + inspection.revision} busy={busy} phase={awaiting}
          onChange={action => change(action, action.type === 'acknowledge' ? 'Report acknowledged.' : 'Correction requested.')} />}
        {provider && canWrite && <>
          {phase && !(ended && phase === 'dispatch') && <ConnectedRentalInspectionForm key={'form:' + inspection.revision} inspection={inspection}
            phase={phase} busy={busy} onSave={(evidence, complete) => change({ type: complete ? 'submit' : 'draft', evidence },
              complete ? phase === 'clearance' ? 'Equipment cleared.' : 'Inspection report submitted.' : 'Inspection draft saved.')} />}
          {inspection.stage === 'out' && <button className="btn-primary justify-self-start" type="button" disabled={busy}
            onClick={() => change({ type: 'return' }, 'Return checklist opened.')}>Start return inspection</button>}
          {inspection.stage === 'quarantined' && <button className="btn-primary justify-self-start" type="button" disabled={busy}
            onClick={() => change({ type: 'clearance' }, 'Clearance checklist opened.')}>Start clearance inspection</button>}
          {ended && ['dispatch_draft', 'dispatch_ack'].includes(inspection.stage) && <button className="btn-ghost justify-self-start" type="button" disabled={busy}
            onClick={() => setConfirmAbandon(true)}>Close expired dispatch</button>}
        </>}
      </>}
    </>}
    {confirmAbandon && <ConfirmDialog title="Close expired dispatch?" confirm="Close dispatch" onClose={() => setConfirmAbandon(false)} onConfirm={() => {
      setConfirmAbandon(false);
      change({ type: 'abandon' }, 'Expired dispatch closed.');
    }}>Closing the draft releases the allocated units.</ConfirmDialog>}
  </section>;
}
