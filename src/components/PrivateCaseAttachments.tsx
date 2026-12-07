import { useEffect, useRef, useState } from 'react';
import { supportAttachments, verificationDocuments, type InspectionPhoto } from '../lib/connectedInspectionPhotos';
import { Notice } from './DashboardUI';

const failure = (error: unknown) => error instanceof Error ? error.message : 'Could not load the private attachment.';
type Purpose = 'support' | 'verification';

export function PrivateCaseAttachment({ assetId, label, purpose = 'support', onOpened }: {
  assetId: string; label: string; purpose?: Purpose; onOpened?: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [content, setContent] = useState<{ url: string; pdf: boolean } | null>(null);
  const [error, setError] = useState('');
  const service = purpose === 'verification' ? verificationDocuments : supportAttachments;
  useEffect(() => {
    if (!attempt || !service) return;
    const controller = new AbortController();
    let url = '';
    setError('');
    service.read(assetId, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setContent({ url, pdf: blob.type === 'application/pdf' });
      onOpened?.();
    }).catch(issue => { if (!controller.signal.aborted) setError(failure(issue)); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [assetId, attempt, service, onOpened]);
  return <div className="grid gap-2">
    <Notice error>{error}</Notice>
    {content ? <>
      {content.pdf ? <iframe title={label} src={content.url} className="mg-document-preview" /> :
        <img className="max-h-64 max-w-full rounded-lg object-contain" alt={label} src={content.url} />}
      <a className="btn-ghost justify-self-start" download={purpose + (content.pdf ? '-attachment.pdf' : '-image.webp')} href={content.url}>
        Download {label.toLowerCase()}
      </a>
    </> : <button type="button" className="btn-ghost justify-self-start" disabled={Boolean(attempt && !error)}
      onClick={() => setAttempt(value => value + 1)}>{attempt && !error ? 'Loading attachment…' : 'View ' + label.toLowerCase()}</button>}
  </div>;
}

export default function PrivateCaseAttachments({ selected, onChange, disabled, onUploading, purpose = 'support' }: {
  selected: string[]; onChange: (assets: string[]) => void; disabled: boolean; onUploading: (uploading: boolean) => void;
  purpose?: Purpose;
}) {
  const [files, setFiles] = useState<InspectionPhoto[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choice, setChoice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);
  const service = purpose === 'verification' ? verificationDocuments : supportAttachments;
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!service) return;
    const read = new AbortController();
    setLoading(true);
    service.list(read.signal).then(items => {
      if (!read.signal.aborted) setFiles(items);
    }).catch(issue => { if (!read.signal.aborted) setError(failure(issue)); }).finally(() => {
      if (!read.signal.aborted) setLoading(false);
    });
    return () => read.abort();
  }, [attempt, service]);

  async function upload(file: File) {
    if (!service || controller.current || disabled) return;
    const send = new AbortController();
    controller.current = send;
    setBusy(true);
    onUploading(true);
    setNotice('');
    setError('');
    try {
      await service.upload(file, send.signal);
      if (!send.signal.aborted) setNotice('File uploaded for validation. Refresh attachments to choose it once it is ready.');
    } catch (issue) {
      if (!send.signal.aborted) setError(failure(issue));
    } finally {
      controller.current = null;
      if (!send.signal.aborted) { setBusy(false); onUploading(false); setAttempt(value => value + 1); }
    }
  }

  const options = (files ?? []).filter(file => file.ready && !selected.includes(file.id));
  const pending = files?.filter(file => file.status === 'processing' || file.status === 'uploaded').length ?? 0;
  return <fieldset className="sl-conversation-form" disabled={disabled || busy}>
    <legend>{purpose === 'verification' ? 'Private verification documents' : 'Private attachments (optional)'}</legend>
    <label className="mg-field">{purpose === 'verification' ? 'Upload a verification document' : 'Upload a support attachment'}
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void upload(file);
      }} />
      <small>Up to five JPG, PNG, WebP or PDF files. Maximum 5 MB each.</small>
    </label>
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    {busy && <p role="status">Uploading privately…</p>}
    {pending > 0 && <p>{pending} {pending === 1 ? 'file is' : 'files are'} awaiting validation.</p>}
    {files?.[0]?.status === 'rejected' && <Notice error>{files[0].filename} was rejected. {files[0].reason}</Notice>}
    <button type="button" className="btn-ghost justify-self-start" disabled={loading} onClick={() => {
      setError(''); setNotice(''); setAttempt(value => value + 1);
    }}>Refresh attachments</button>
    {options.length > 0 && selected.length < 5 && <div className="mg-actions">
      <label className="mg-field">Validated attachment
        <select value={choice} onChange={event => setChoice(event.target.value)}>
          <option value="">Choose a file</option>
          {options.map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}
        </select>
      </label>
      <button type="button" className="btn-ghost" disabled={!options.some(file => file.id === choice)}
        onClick={() => { onChange([...selected, choice]); setChoice(''); }}>Attach file</button>
    </div>}
    {selected.length > 0 && <ol className="grid gap-2">{selected.map((id, index) => <li key={id}>
      <span>{files?.find(file => file.id === id)?.filename ?? 'Attachment ' + (index + 1)}</span>{' '}
      <button type="button" className="btn-ghost" onClick={() => onChange(selected.filter(value => value !== id))}>Remove attachment {index + 1}</button>
    </li>)}</ol>}
  </fieldset>;
}
