import { useEffect, useRef, useState, type FormEvent } from 'react';
import { connectedPortfolio, portfolioVariant } from '../lib/connectedPortfolio';
import { Notice, Panel } from './DashboardUI';

export function useArtistAvatar(accountId?: string) {
  const [attempt, setAttempt] = useState(0);
  const [photo, setPhoto] = useState<{ accountId: string; url: string } | null>(null);
  useEffect(() => {
    const api = connectedPortfolio;
    if (!api || !accountId) return;
    const request = new AbortController();
    let url: string | undefined;
    setPhoto(null);
    void (async () => {
      const { avatarAssetId } = await api.avatarLibrary(request.signal);
      if (!avatarAssetId) return;
      const blob = await api.photoPreview(avatarAssetId, request.signal);
      if (!request.signal.aborted) {
        url = URL.createObjectURL(blob);
        setPhoto({ accountId, url });
      }
    })().catch(() => {});
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [accountId, attempt]);
  return { url: photo?.accountId === accountId ? photo?.url : undefined, refresh: () => setAttempt(value => value + 1) };
}

export default function ArtistProfilePicture({ url, refresh, verified }: {
  url?: string; refresh: () => void; verified: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [waitingId, setWaitingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);

  async function update(action: 'upload' | 'finish' | 'remove', file?: File) {
    const api = connectedPortfolio;
    if (!api || operation.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    operation.current = controller;
    setBusy(true);
    setError('');
    setMessage(action === 'remove' ? 'Removing profile picture…' : 'Preparing your profile picture…');
    try {
      if (action === 'remove') {
        await api.setAvatar(null, signal);
        signal.throwIfAborted();
        setMessage('Profile picture removed.');
      } else {
        const id = file ? await api.upload(file, signal, 'avatar') : waitingId;
        if (!id) throw Error('Choose a profile picture.');
        signal.throwIfAborted();
        setWaitingId(id);
        let ready = false;
        for (let attempt = 0; attempt < 20; attempt++) {
          const { assets } = await api.avatarLibrary(signal);
          signal.throwIfAborted();
          const image = assets.find(asset => asset.id === id);
          if (!image || image.status === 'rejected') {
            setWaitingId(null);
            throw Error(image?.reason || 'This image could not be processed. Choose another photo.');
          }
          if (portfolioVariant(image) === 'display') {
            ready = true;
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 1500));
          signal.throwIfAborted();
        }
        if (!ready) throw Error('Your photo is still processing. Use Finish saving to check again.');
        await api.setAvatar(id, signal);
        signal.throwIfAborted();
        setWaitingId(null);
        setMessage('Profile picture saved.');
      }
      refresh();
    } catch (issue) {
      if (!signal.aborted) {
        setMessage('');
        setError(issue instanceof Error ? issue.message : 'Could not update your profile picture.');
      }
    } finally {
      operation.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get('avatar');
    if (verified && file instanceof File && file.size) void update('upload', file);
  }

  return <Panel title="Profile picture" className="mb-5">
    {url && <img src={url} alt="Your profile picture" className="mb-4 size-24 rounded-full object-cover" />}
    <Notice error>{error}</Notice>
    <Notice>{message}</Notice>
    {!verified && <p>Verify your email before uploading a profile picture.</p>}
    <form onSubmit={upload}>
      <fieldset disabled={busy || !verified}>
        <label className="mg-field">Choose a photo
          <input type="file" name="avatar" accept="image/jpeg,image/png,image/webp" required />
        </label>
        <p>JPG, PNG or WebP up to 8 MB.</p>
        <div className="mg-actions">
          <button type="submit" className="btn-primary">Upload profile picture</button>
          {waitingId && <button type="button" className="btn-ghost" onClick={() => void update('finish')}>Finish saving</button>}
          {url && <button type="button" className="btn-ghost" onClick={() => void update('remove')}>Remove profile picture</button>}
        </div>
      </fieldset>
    </form>
  </Panel>;
}
