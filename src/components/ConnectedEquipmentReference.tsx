import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../lib/apiTransport';
import { connectedRentals, type EquipmentReference, type RentalSpecs } from '../lib/connectedRentals';
import { equipmentTitleKey, specFields, type SpecKey } from '../lib/equipmentSpecs';
import { Notice } from './DashboardUI';

const unavailable = {
  unknown: 'No approved reference matches this model. Check the exact model or enter the specs manually.',
  ambiguous: 'More than one model matches. Add the manufacturer and try again.',
  withdrawn: 'This reference was withdrawn. Look up the model again or enter the specs manually.',
} as const;
const message = (issue: unknown) => issue instanceof ApiError && issue.status > 0 ? issue.message : 'The equipment lookup is unavailable. Try again.';
type Review = { result: EquipmentReference; title: string; baseline: RentalSpecs; selected: SpecKey[] };

export default function ConnectedEquipmentReference({ title, specs, verified, disabled, onApply }: {
  title: string; specs: RentalSpecs; verified: boolean; disabled: boolean; onApply: (specs: RentalSpecs) => void;
}) {
  const [model, setModel] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef<AbortController | null>(null);
  const pending = useRef<{ input: string; key: string } | null>(null);
  const current = useRef({ title, specs, disabled });
  current.current = { title, specs, disabled };
  useEffect(() => () => active.current?.abort(), []);

  async function run<T>(request: (signal: AbortSignal) => Promise<T>, receive: (result: T) => void) {
    if (active.current || disabled) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await request(controller.signal);
      if (!controller.signal.aborted) receive(result);
    } catch (issue) {
      if (!controller.signal.aborted) setError(message(issue));
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  function lookup() {
    const service = connectedRentals;
    const query = (model.trim() || title.trim());
    const maker = manufacturer.trim();
    if (!service || !verified || !query) return;
    const input = JSON.stringify([query, maker]);
    const intent = pending.current?.input === input ? pending.current : { input, key: crypto.randomUUID() };
    pending.current = intent;
    setReview(null);
    const baseline = { ...specs };
    void run(signal => service.equipment(query, maker, intent.key, signal), result => {
      pending.current = null;
      const selected = specFields.map(([key]) => key).filter(key => result.specs[key] && !baseline[key]?.trim());
      setReview({ result, title, baseline, selected });
    });
  }

  function apply() {
    const service = connectedRentals;
    if (!service || !review || !review.selected.length || !review.result.source) return;
    const { result, selected, baseline } = review;
    void run(signal => service.savedReference(result.id, signal), latest => {
      if (latest.match !== 'matched') { setReview({ ...review, result: latest, selected: [] }); return; }
      const draft = current.current;
      if (draft.disabled || equipmentTitleKey(draft.title) !== equipmentTitleKey(review.title) ||
          latest.source?.id !== result.source?.id || selected.some(key => !latest.specs[key] || latest.specs[key] !== result.specs[key] ||
            (draft.specs[key] ?? '') !== (baseline[key] ?? ''))) {
        setError('The listing or reference changed during review. Look up the model again before applying its specs.');
        return;
      }
      const patch: RentalSpecs = {};
      for (const key of selected) patch[key] = latest.specs[key];
      onApply({ ...draft.specs, ...patch });
      setReview(null);
      setNotice('Selected specs added to the draft.');
    });
  }

  const editable = !disabled && !busy;
  const result = review?.result;
  function edit(value: string, update: (value: string) => void) {
    update(value);
    setReview(null);
    setError('');
    setNotice('');
  }
  return <section className="sl-conversation-form" aria-label="Approved equipment specs" aria-busy={busy}>
    <h3>Approved equipment specs</h3>
    {!verified && <p className="mg-muted">Verify your StageLink email to look up approved equipment specs.</p>}
    <div className="mg-fields">
      <label className="mg-field">Equipment model<input value={model} maxLength={120} placeholder={title || 'Yamaha DXR15'}
        disabled={!editable} onChange={event => edit(event.target.value, setModel)} /></label>
      <label className="mg-field">Manufacturer (optional)<input value={manufacturer} maxLength={120}
        disabled={!editable} onChange={event => edit(event.target.value, setManufacturer)} /></label>
    </div>
    <button className="btn-ghost" type="button" disabled={!editable || !verified || !(model.trim() || title.trim())}
      onClick={lookup}>{busy && !review ? 'Looking up specs…' : 'Look up equipment specs'}</button>
    <Notice error>{error}</Notice><Notice>{notice}</Notice>
    {result && result.match !== 'matched' && <Notice>{unavailable[result.match]}</Notice>}
    {result?.match === 'matched' && result.source && review && <div className="mg-suggestion">
      <h4>{result.manufacturer} {result.model}</h4>
      <p><a href={result.source.url} target="_blank" rel="noopener noreferrer">{result.source.title}</a>
        {result.source.locator && <> · {result.source.locator}</>}</p>
      <fieldset className="grid gap-2" disabled={!editable}>
        <legend>Choose specs to apply</legend>
        {specFields.filter(([key]) => result.specs[key]).map(([key, label]) => <label key={key} className="flex items-center gap-2">
          <input type="checkbox" checked={review.selected.includes(key)} onChange={event => setReview(current => current && ({
            ...current, selected: event.target.checked ? [...current.selected, key] : current.selected.filter(item => item !== key),
          }))} />
          <span>{label} · {result.specs[key]}</span>
        </label>)}
      </fieldset>
      <button className="btn-primary" type="button" disabled={!editable || !review.selected.length} onClick={apply}>
        {busy ? 'Checking reference…' : 'Apply selected specs'}
      </button>
    </div>}
  </section>;
}
