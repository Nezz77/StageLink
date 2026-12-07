import { useState, type FormEvent } from 'react';
import { conditions, phaseLabels, type Condition, type Inspection, type InspectionEvidence, type InspectionPhase } from '../lib/connectedRentalInspections';
import ConnectedInspectionPhotos from './ConnectedInspectionPhotos';
import { Notice } from './DashboardUI';

type Observation = { checked: boolean; condition: Condition; notes: string };

export default function ConnectedRentalInspectionForm({ inspection, phase, busy, onSave }: {
  inspection: Inspection; phase: InspectionPhase; busy: boolean;
  onSave: (evidence: InspectionEvidence, complete: boolean) => void;
}) {
  const draft = inspection.draft;
  const [observations, setObservations] = useState<Observation[]>(() => inspection.units.map(unit => {
    const saved = draft?.units.find(item => item.unitId === unit.id);
    return { checked: Boolean(saved), condition: saved?.condition ?? 'good', notes: saved?.notes ?? '' };
  }));
  const [accessories, setAccessories] = useState<boolean[]>(() => draft?.accessories ?? inspection.accessories.map(() => false));
  const [photoIds, setPhotoIds] = useState<string[]>(draft?.photoIds ?? []);
  const [notes, setNotes] = useState(draft?.notes ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const update = (index: number, patch: Partial<Observation>) =>
    setObservations(current => current.map((item, i) => i === index ? { ...item, ...patch } : item));
  const save = (complete: boolean) => {
    if (busy || uploading) return;
    const units = observations.flatMap((item, i) => item.checked
      ? [{ unitId: inspection.units[i].id, condition: item.condition, notes: item.notes.trim() }] : []);
    if (complete && (units.length !== inspection.units.length || !photoIds.length || !confirmed)) {
      return setError('Check every serial, attach a validated photo, and confirm the report.');
    }
    if (complete && phase !== 'return' && (accessories.some(item => !item) || units.some(item => item.condition === 'damaged' || item.condition === 'missing'))) {
      return setError('Resolve any missing or damaged items before completing this checklist.');
    }
    setError('');
    onSave({ units, accessories, photoIds, notes: notes.trim() }, complete);
  };
  const submit = (event: FormEvent) => { event.preventDefault(); save(true); };
  return <form aria-label={phaseLabels[phase] + ' checklist'} onSubmit={submit}>
    <fieldset disabled={busy} className="grid gap-3">
      <legend>{phaseLabels[phase]} checklist</legend>
      {inspection.units.map((unit, i) => <fieldset key={unit.id} className="sl-conversation-form">
        <legend>{unit.serial}</legend>
        <label className="flex items-baseline gap-2">
          <input type="checkbox" checked={observations[i].checked} onChange={event => update(i, { checked: event.target.checked })} />
          I checked the physical serial label for {unit.serial}
        </label>
        {observations[i].checked && <>
          <label className="mg-field">Condition for {unit.serial}<select value={observations[i].condition}
            onChange={event => update(i, { condition: event.target.value as Condition })}>
            {Object.entries(conditions).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select></label>
          <label className="mg-field">Notes for {unit.serial}<textarea rows={2} maxLength={500} value={observations[i].notes}
            onChange={event => update(i, { notes: event.target.value })} /></label>
        </>}
      </fieldset>)}
      {inspection.accessories.length > 0 && <fieldset className="sl-conversation-form">
        <legend>Package inclusions</legend>
        {inspection.accessories.map((name, index) => <label key={index} className="flex items-baseline gap-2">
          <input type="checkbox" checked={accessories[index]} onChange={event => {
            const checked = event.target.checked;
            setAccessories(current => current.map((value, i) => i === index ? checked : value));
          }} />
          {name} present
        </label>)}
      </fieldset>}
      <label className="mg-field">Inspection notes<textarea rows={3} maxLength={2000} value={notes} onChange={event => setNotes(event.target.value)} /></label>
      <ConnectedInspectionPhotos selected={photoIds} disabled={busy} onChange={setPhotoIds} onUploading={setUploading} />
      <label className="flex items-baseline gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
        I confirm the recorded condition and included items.
      </label>
      <Notice error>{error}</Notice>
      <div className="mg-actions">
        <button className="btn-ghost" type="button" disabled={uploading} onClick={() => save(false)}>Save inspection draft</button>
        <button className="btn-primary" type="submit" disabled={uploading}>{phase === 'clearance' ? 'Confirm equipment clearance' : 'Submit ' + phase + ' report'}</button>
      </div>
    </fieldset>
  </form>;
}
