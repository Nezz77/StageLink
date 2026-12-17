import { useEffect, useMemo, useState } from 'react';
import { connectedPortfolio, isReadyPhoto, type PortfolioItem, type PortfolioKind } from '../lib/connectedPortfolio';
import { useListingPhotoSources } from '../lib/useListingPhotoSources';
import { Notice } from './DashboardUI';

export default function ListingPhotosPicker({ ids, onChange, kind }: {
  ids: string[]; onChange: (ids: string[]) => void; kind: PortfolioKind;
}) {
  const [items, setItems] = useState<PortfolioItem[] | null>(null);
  const [candidate, setCandidate] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    const api = connectedPortfolio;
    const request = new AbortController();
    setError('');
    if (!api) {
      setError('Your portfolio is unavailable.');
      return;
    }
    api.list(request.signal, kind).then(rows => {
      if (!request.signal.aborted) setItems(rows.filter(isReadyPhoto));
    }).catch(issue => {
      if (!request.signal.aborted) setError(issue instanceof Error ? issue.message : 'Could not load your portfolio.');
    });
    return () => request.abort();
  }, [attempt, kind]);
  const available = items?.filter(item => !ids.includes(item.id)) ?? [];
  const candidatePhotos = useMemo(() => {
    const item = items?.find(entry => entry.id === candidate);
    return item?.asset ? [{ itemId: item.id, assetId: item.asset.id, caption: item.caption }] : undefined;
  }, [items, candidate]);
  const [preview] = useListingPhotoSources(candidatePhotos, false);

  return <fieldset className="mg-suggestion">
    <legend>{kind === 'artist' ? 'Gig photos' : 'Listing photos'}</legend>
    <p>{kind === 'artist'
      ? 'Choose two to five approved photos before publishing. The first photo is the cover.'
      : 'The first photo is the cover. Add up to five approved portfolio photos in total.'}</p>
    {ids.length > 0 && <ul className="grid gap-2">
      {ids.map((id, index) => {
        const item = items?.find(entry => entry.id === id);
        const label = item?.caption ?? (items ? 'Photo no longer approved or available' : 'Portfolio photo');
        return <li key={id} className="mg-actions">
          <span>{index === 0 ? 'Cover · ' : ''}{label}</span>
          {index > 0 && item && <button type="button" className="btn-ghost" aria-label={'Make cover: ' + label}
            onClick={() => onChange([id, ...ids.filter(value => value !== id)])}>Make cover</button>}
          <button type="button" className="btn-ghost" aria-label={'Remove photo: ' + label}
            onClick={() => onChange(ids.filter(value => value !== id))}>Remove</button>
        </li>;
      })}
    </ul>}
    {!items && !error && <p role="status">Loading approved photos…</p>}
    {error && <>
      <Notice error>{error}</Notice>
      <button type="button" className="btn-ghost" onClick={() => setAttempt(value => value + 1)}>Reload approved photos</button>
    </>}
    {items?.length === 0 && <p>Upload a photo in Portfolio and submit it for review to use it here.</p>}
    {available.length > 0 && ids.length < 5 && <div className="mt-3">
      <label className="mg-field">Approved portfolio photo
        <select value={candidate} onChange={event => { event.stopPropagation(); setCandidate(event.target.value); }}>
          <option value="">Choose a photo</option>
          {available.map(item => <option key={item.id} value={item.id}>{item.caption}</option>)}
        </select>
      </label>
      {preview && <img className="mb-3 h-28 w-32 rounded-lg object-cover" src={preview.url} alt={preview.caption} />}
      <button type="button" className="btn-ghost" disabled={!available.some(item => item.id === candidate)} onClick={() => {
        onChange([...ids, candidate]);
        setCandidate('');
      }}>{ids.length ? 'Add photo' : 'Set cover photo'}</button>
    </div>}
  </fieldset>;
}
