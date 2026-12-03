import { useEffect, useRef, useState } from 'react';
import { evidencePhotos, inspectionPhotos, type InspectionPhoto } from '../lib/connectedInspectionPhotos';
import { Notice } from './DashboardUI';

const message = (error: unknown) => error instanceof Error ? error.message : 'StageLink could not load the photo.';

export function InspectionPhotoPreview({ id, label }: { id: string; label: string }) {
  const [requested, setRequested] = useState(0);
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (!requested || !inspectionPhotos) return;
    const controller = new AbortController();
    let url = '';
    setError('');
    inspectionPhotos.image(id, controller.signal).then(photo => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(photo);
      setSrc(url);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(message(issue));
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id, requested]);
  if (src) return <img src={src} alt={label} className="max-h-64 max-w-full rounded-lg object-contain" />;
  return <div>
    <Notice error>{error}</Notice>
    <button className="btn-ghost" type="button" disabled={Boolean(requested && !error)}
      onClick={() => setRequested(value => value + 1)}>{requested && !error ? 'Loading photo…' : 'View ' + label.toLowerCase()}</button>
  </div>;
}

export default function ConnectedInspectionPhotos({ selected, disabled, onChange, onUploading, disputeEvidence = false }: {
  selected: string[]; disabled: boolean; onChange: (value: string[]) => void; onUploading: (value: boolean) => void; disputeEvidence?: boolean;
}) {
  const [rows, setRows] = useState<InspectionPhoto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState('');
  const [sending, setSending] = useState(false);
  const upload = useRef<AbortController | null>(null);
  const photos = disputeEvidence ? evidencePhotos : inspectionPhotos;
  useEffect(() => () => upload.current?.abort(), []);
  useEffect(() => {
    if (!photos) return;
    const controller = new AbortController();
    photos.list(controller.signal).then(value => {
      if (!controller.signal.aborted) { setRows(value); setLoadError(''); }
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError(message(issue));
    }).finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, [attempt, photos]);

  const send = async (file: File) => {
    if (!photos || upload.current || disabled) return;
    const controller = new AbortController();
    upload.current = controller;
    setSending(true);
    onUploading(true);
    setNotice('');
    setUploadError('');
    try {
      await photos.upload(file, controller.signal);
      if (!controller.signal.aborted) setNotice('Photo uploaded. Refresh photos after validation to attach it.');
    } catch (issue) {
      if (!controller.signal.aborted) setUploadError(message(issue));
    } finally {
      if (!controller.signal.aborted) {
        setSending(false);
        onUploading(false);
        setAttempt(value => value + 1);
      }
      upload.current = null;
    }
  };

  const options = rows.filter(item => item.ready && !selected.includes(item.id));
  const pending = rows.filter(item => ['uploaded', 'processing'].includes(item.status)).length;
  const latest = rows[0];
  const limit = disputeEvidence ? 5 : 4;
  return <fieldset className="sl-conversation-form" disabled={disabled || sending}>
    <legend>{disputeEvidence ? 'Private photo evidence' : 'Condition and damage photos'}</legend>
    <p>{disputeEvidence ? 'Optional. Attach up to five validated JPG, PNG, or WebP photos.' : 'Attach one to four validated JPG, PNG, or WebP photos.'} Each file can be up to 8 MB.</p>
    <label className="mg-field">{disputeEvidence ? 'Upload evidence photo' : 'Upload condition photo'}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void send(file);
    }} /></label>
    <Notice error>{uploadError}</Notice><Notice error>{loadError}</Notice><Notice>{notice}</Notice>
    {sending && <p role="status">Uploading photo…</p>}
    {pending > 0 && <p>{pending} {pending === 1 ? 'photo awaiting' : 'photos awaiting'} validation.</p>}
    {latest?.status === 'rejected' && <Notice error>{latest.filename} was rejected. {latest.reason}</Notice>}
    <button type="button" className="btn-ghost justify-self-start" onClick={() => setAttempt(value => value + 1)}>Refresh photos</button>
    {!loaded && <p role="status">Loading your photos…</p>}
    {loaded && !loadError && !options.length && !selected.length && <p>No validated photos are available.</p>}
    {options.length > 0 && selected.length < limit && <div className="mg-actions">
      <label className="mg-field">Validated photo<select value={choice} onChange={event => setChoice(event.target.value)}>
        <option value="">Choose photo</option>{options.map(item => <option value={item.id} key={item.id}>{item.filename}</option>)}
      </select></label>
      <button type="button" className="btn-primary" disabled={!options.some(item => item.id === choice)} onClick={() => {
        onChange([...selected, choice]); setChoice('');
      }}>Attach photo</button>
    </div>}
    {selected.length > 0 && <ol className="grid gap-2">
      {selected.map((id, index) => {
        const label = 'Photo ' + (index + 1);
        return <li key={id} className="mg-notice">
          <p>{rows.find(item => item.id === id)?.filename ?? label}</p>
          <div className="mg-actions">
            <InspectionPhotoPreview id={id} label={label} />
            <button type="button" className="btn-ghost" onClick={() => onChange(selected.filter(current => current !== id))}
              aria-label={'Detach ' + label.toLowerCase()}>Detach</button>
          </div>
        </li>;
      })}
    </ol>}
  </fieldset>;
}
