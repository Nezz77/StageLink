import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Sparkles } from 'lucide-react';
import { ApiError } from '../lib/apiTransport';
import { connectedArtistGigs, type WritingFields, type WritingJob, type WritingKind, type WritingSuggestion } from '../lib/connectedArtistGigs';
import { Notice, Panel } from './DashboardUI';

const writingMessages = {
  failed: 'A suggestion could not be generated. Try again or keep writing your draft.',
  refused: 'Try describing your performance and event in different words.',
  unavailable: 'Writing suggestions are temporarily unavailable. You can keep editing your draft.',
};

export default function ConnectedArtistWriting({ kind, artistName, genres, verified, disabled, onApply }: {
  kind: WritingKind; artistName: string; genres?: string; verified: boolean; disabled: boolean;
  onApply: (suggestion: WritingSuggestion) => void;
}) {
  const [job, setJob] = useState<WritingJob | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [applied, setApplied] = useState(false);
  const [edited, setEdited] = useState(false);
  const prior = useRef<{ input: string; requestKey: string } | null>(null);
  const active = useRef<AbortController | null>(null);
  const bio = kind === 'bio';

  useEffect(() => () => { active.current?.abort(); }, []);

  async function run(command: (api: NonNullable<typeof connectedArtistGigs>, signal: AbortSignal) => Promise<WritingJob>) {
    if (!connectedArtistGigs || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setWorking(true);
    setError('');
    try {
      const result = await command(connectedArtistGigs, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status !== 'processing') prior.current = null;
      setJob(result);
    } catch (issue) {
      if (controller.signal.aborted) return;
      if (issue instanceof ApiError && issue.status > 0 && issue.status < 500) prior.current = null;
      setError(issue instanceof ApiError ? issue.message : 'The suggestion could not be loaded. Try again.');
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setWorking(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !verified || active.current) return;
    const form = new FormData(event.currentTarget);
    const read = (field: string) => String(form.get(field) ?? '').trim();
    const common = { artist_name: read('artistName'), event_type: read('eventType') };
    const fields: WritingFields = bio ? { ...common, genres: read('genres') } : { ...common, performance: read('performance') };
    if (Object.values(fields).some(value => !value)) { setError('Complete each field before requesting a suggestion.'); return; }
    const input = JSON.stringify(fields);
    const requestKey = prior.current?.input === input ? prior.current.requestKey : crypto.randomUUID();
    prior.current = { input, requestKey };
    setJob(null);
    setApplied(false);
    setEdited(false);
    void run((api, signal) => api.suggest(kind, requestKey, fields, signal));
  }

  const suggestion = job?.suggestion;
  return <Panel title={bio ? 'AI biography draft' : 'AI gig post draft'}>
    {verified ? <form onSubmit={submit} onChange={() => { setEdited(true); setError(''); }}>
      <fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled || working}>
        <div className="mg-fields">
          <label className="mg-field">Artist name<input required name="artistName" defaultValue={artistName} maxLength={120} /></label>
          <label className="mg-field">{bio ? 'Events you perform at' : 'Event type'}<input required name="eventType" maxLength={160} /></label>
        </div>
        {bio
          ? <label className="mg-field">Sound and genres<input required name="genres" defaultValue={genres} maxLength={160} /></label>
          : <label className="mg-field">Performance details<textarea required name="performance" maxLength={500} rows={3} /></label>}
        <button type="submit" className="btn-ghost" disabled={job?.status === 'processing' && !edited}><Sparkles size={16} /> Generate {bio ? 'biography' : 'gig post'}</button>
      </fieldset>
    </form> : <p>Verify your email to generate writing suggestions.</p>}
    <Notice error>{error}</Notice>
    {working && <p role="status">Generating your suggestion…</p>}
    {job?.status === 'processing' && !working && <div className="mg-actions">
      <p role="status">Your suggestion is still being prepared.</p>
      <button type="button" className="btn-ghost" disabled={disabled}
        onClick={() => void run((api, signal) => api.getSuggestion(kind, job.id, signal))}>Refresh suggestion</button>
    </div>}
    {job && job.status in writingMessages && <Notice>{writingMessages[job.status as keyof typeof writingMessages]}</Notice>}
    {suggestion && <article className="mg-suggestion">
      <h3>{'title' in suggestion ? suggestion.title : 'Suggested biography'}</h3>
      <p className="whitespace-pre-wrap break-words">{'bio' in suggestion ? suggestion.bio : suggestion.description}</p>
      <p>{edited ? 'This suggestion uses your earlier inputs.' : 'Review the details before adding this text to your draft.'}</p>
      <button type="button" className="btn-primary" disabled={disabled || applied} onClick={() => { onApply(suggestion); setApplied(true); }}>
        {applied ? 'Added to draft' : bio ? 'Use biography in draft' : 'Use title and description in draft'}
      </button>
    </article>}
  </Panel>;
}
