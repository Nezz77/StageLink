import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, ImagePlus } from 'lucide-react';
import { connectedPortfolio, portfolioSource, portfolioVariant, type PortfolioAsset, type PortfolioInput, type PortfolioItem, type PortfolioKind } from '../lib/connectedPortfolio';
import ConfirmDialog from './ConfirmDialog';
import ConnectedPortfolioPreview from './ConnectedPortfolioPreview';
import { Badge, Empty, Notice, Panel } from './DashboardUI';

const failure = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not update this portfolio.';
const labels = { draft: 'Draft', pending: 'Under review', approved: 'Approved', rejected: 'Changes requested' };
const inProgress = (asset: PortfolioAsset) => ['pending', 'uploading', 'staged', 'uploaded', 'processing'].includes(asset.status);

export default function ConnectedPortfolioManager({ verified, kind = 'artist' }: { verified: boolean; kind?: PortfolioKind }) {
  const artist = kind === 'artist';
  const [items, setItems] = useState<PortfolioItem[] | null>(null);
  const [files, setFiles] = useState<PortfolioAsset[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<PortfolioItem | 'file' | 'link' | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<PortfolioItem | null>(null);
  const [removing, setRemoving] = useState<PortfolioItem | null>(null);
  const active = useRef<AbortController | null>(null);
  const pending = files.some(file => file.status === 'uploaded' || file.status === 'processing');

  useEffect(() => {
    if (!connectedPortfolio) return;
    const controller = new AbortController();
    Promise.all([connectedPortfolio.list(controller.signal, kind), connectedPortfolio.assets(controller.signal, kind)]).then(([portfolio, assets]) => {
      if (controller.signal.aborted) return;
      setItems(portfolio);
      setFiles(assets);
    }).catch(issue => { if (!controller.signal.aborted) setError(failure(issue)); });
    return () => controller.abort();
  }, [reload, kind]);

  useEffect(() => {
    if (!pending || !connectedPortfolio) return;
    const controller = new AbortController();
    const api = connectedPortfolio;
    let timer: ReturnType<typeof setTimeout>;
    let remaining = 16;
    async function check() {
      try {
        const available = await api.assets(controller.signal, kind);
        if (controller.signal.aborted) return;
        setFiles(available);
        if (--remaining > 0 && available.some(file => file.status === 'uploaded' || file.status === 'processing')) timer = setTimeout(check, 2500);
      } catch (issue) {
        if (!controller.signal.aborted) setError(failure(issue));
      }
    }
    timer = setTimeout(check, 2500);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [pending, kind]);
  useEffect(() => () => { active.current?.abort(); }, []);

  async function run(command: (api: NonNullable<typeof connectedPortfolio>, signal: AbortSignal) => Promise<void>, message: string) {
    if (!connectedPortfolio || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await command(connectedPortfolio, controller.signal);
      if (!controller.signal.aborted) setNotice(message);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const close = () => { setEditing(null); setChosen(null); setError(''); };
  const editItem = typeof editing === 'object' ? editing : null;
  const link = editing === 'link' || Boolean(editItem?.embedUrl);
  const selected = files.find(entry => entry.id === chosen);
  const fileChoices = files.filter(file => portfolioVariant(file));

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get('media');
    if (!(file instanceof File) || file.size === 0) { setError(artist ? 'Choose a photo, audio track or video.' : 'Choose a photo.'); return; }
    const form = event.currentTarget;
    void run(async (api, signal) => {
      const id = await api.upload(file, signal, artist ? 'portfolio' : 'equipment');
      const library = await api.assets(signal, kind);
      if (signal.aborted) return;
      setFiles(library);
      setEditing('file');
      setChosen(id);
      form.reset();
    }, 'Upload received. StageLink is preparing your private preview.');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editing) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    try {
      if (!text('caption')) throw Error('Enter a caption for this portfolio item.');
      const input: PortfolioInput = { caption: text('caption'), transcript: text('transcript'), featured: data.has('featured'),
        assetId: link ? null : chosen ?? editItem?.assetId ?? null, embedUrl: link ? portfolioSource(text('videoLink')) : null };
      if (!input.assetId && !input.embedUrl) throw Error('Choose a file with a ready preview.');
      void run(async (api, signal) => {
        const result = await api.save(input, editItem, signal, kind);
        if (!signal.aborted) { setItems(result); close(); }
      }, 'Portfolio draft saved.');
    } catch (issue) { setError(failure(issue)); }
  }

  function change(item: PortfolioItem, action: 'submit' | 'remove') {
    setRemoving(null);
    void run(async (api, signal) => {
      const result = await api.change(item, action, signal, kind);
      if (!signal.aborted) setItems(result);
    }, action === 'submit' ? 'Portfolio item sent for review.' : 'Portfolio item removed.');
  }

  return <div className="mg-page" aria-busy={busy}>
    <header className="sl-intro"><div><h1>{artist ? 'Artist portfolio' : 'Equipment portfolio'}</h1>
      <p>{artist ? 'Share photos, audio auditions and performance reels with potential clients.' : 'Upload photos and submit them for review before using them in your rental listings.'}</p></div></header>
    <Notice error>{error}</Notice>
    <Notice>{notice}</Notice>
    <Panel title="Add media">
      <form onSubmit={upload}>
        <label className="mg-field">{artist ? 'Photo, audio or video' : 'Photo'}<input type="file" name="media" required disabled={busy}
          accept={artist ? 'image/jpeg,image/png,image/webp,audio/mpeg,audio/wav,audio/x-wav,video/mp4,video/webm' : 'image/jpeg,image/png,image/webp'} /></label>
        <p>{artist ? 'Photos up to 8 MB, audio up to 20 MB, and videos up to 40 MB.' : 'JPG, PNG or WebP up to 8 MB.'}</p>
        <div className="mg-actions">
          <button className="btn-primary" type="submit" disabled={busy}><ImagePlus size={16} /> Upload media</button>
          {artist && <button className="btn-ghost" type="button" disabled={busy} onClick={() => { setChosen(null); setEditing('link'); setError(''); }}>
            <ExternalLink size={16} /> Add YouTube or Vimeo reel
          </button>}
        </div>
      </form>
    </Panel>
    {files.length > 0 && <Panel title="Uploaded files">
      {files.map(file => <article className="mg-suggestion" key={file.id}>
        <div className="sl-payment-heading"><h3>{file.filename}</h3><Badge value={file.status === 'ready' ? 'live' : file.status}>
          {inProgress(file) ? 'Preparing preview' : file.status === 'ready' ? 'Ready to use' : file.status}</Badge></div>
        {file.reason && <p>{file.reason}</p>}
        {portfolioVariant(file) && <button type="button" className="btn-ghost" disabled={busy}
          onClick={() => { setEditing('file'); setChosen(file.id); setError(''); }}>Use this file</button>}
      </article>)}
    </Panel>}
    {editing && <Panel title={editItem ? 'Edit portfolio draft' : link ? 'Performance reel draft' : 'Portfolio media draft'}>
      <form key={editItem?.id ?? (link ? 'link' : 'file')} onSubmit={save}>
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
          {link ? <label className="mg-field">YouTube or Vimeo link<input name="videoLink" type="url" required maxLength={500} defaultValue={editItem?.embedUrl ?? ''} /></label> :
            <label className="mg-field">Saved media file<select value={chosen ?? editItem?.assetId ?? ''} required onChange={event => setChosen(event.target.value)}>
              <option value="">Select a ready file</option>
              {selected && !portfolioVariant(selected) && <option value={selected.id} disabled>{selected.filename} · {selected.status}</option>}
              {editItem?.asset && !files.some(file => file.id === editItem.assetId) && <option value={editItem.asset.id}>{editItem.asset.filename}</option>}
              {fileChoices.map(file => <option key={file.id} value={file.id}>{file.filename}</option>)}
            </select></label>}
          <label className="mg-field">Caption<input name="caption" required maxLength={240} defaultValue={editItem?.caption ?? ''} /></label>
          <label className="mg-field">Description or transcript<textarea name="transcript" rows={3} maxLength={4000} defaultValue={editItem?.transcript ?? ''} /></label>
          <label className="flex items-center gap-2"><input type="checkbox" name="featured" defaultChecked={editItem?.featured} /> Feature this item</label>
        </fieldset>
        {editItem?.status === 'approved' && <Notice>Saving edits returns this item to draft. Submit it again to make it public.</Notice>}
        <div className="mg-actions">
          <button className="btn-primary" type="submit" disabled={busy || Boolean(selected && !portfolioVariant(selected))}>Save portfolio draft</button>
          <button className="btn-ghost" type="button" disabled={busy} onClick={close}>Cancel draft</button>
        </div>
      </form>
    </Panel>}
    <Panel title="Your portfolio items">
      <button className="btn-ghost" type="button" disabled={busy} onClick={() => { setError(''); setReload(value => value + 1); }}>Refresh portfolio</button>
      {!items && !error && <p role="status">Loading your portfolio…</p>}
      {items?.length === 0 && <Empty title="Your portfolio is empty.">Add a media draft and submit it for review to share it publicly.</Empty>}
      {items?.map(item => <article className="mg-suggestion" key={item.id}>
        <div className="sl-payment-heading"><h3>{item.caption}</h3><Badge value={item.status === 'approved' ? 'live' : item.status}>{labels[item.status]}</Badge></div>
        <p>{item.featured ? 'Featured · ' : ''}{item.asset?.filename ?? 'Performance reel'}</p>
        {item.status === 'rejected' && item.reason && <Notice>{item.reason}</Notice>}
        <div className="mg-actions">
          <button className="btn-ghost" type="button" onClick={() => setPreviewing(item)}>Preview {item.caption}</button>
          <button className="btn-ghost" type="button" disabled={busy} onClick={() => { setEditing(item); setChosen(item.assetId); setError(''); }}>Edit details</button>
          {(item.status === 'draft' || item.status === 'rejected') && <button className="btn-primary" type="button" disabled={busy || !verified}
            onClick={() => change(item, 'submit')}>Submit {item.caption} for review</button>}
          <button className="btn-ghost" type="button" disabled={busy} onClick={() => setRemoving(item)}>Remove {item.caption}</button>
        </div>
      </article>)}
      {!verified && <Notice>Verify your email before submitting portfolio media for review.</Notice>}
    </Panel>
    {previewing && <ConnectedPortfolioPreview key={previewing.id} item={previewing} onClose={() => setPreviewing(null)} />}
    {removing && <ConfirmDialog title="Remove this portfolio item?" confirm="Remove item" onClose={() => setRemoving(null)} onConfirm={() => change(removing, 'remove')}>
      The item will leave your public portfolio and the portfolio list. Its uploaded file stays in your media library.
    </ConfirmDialog>}
  </div>;
}
