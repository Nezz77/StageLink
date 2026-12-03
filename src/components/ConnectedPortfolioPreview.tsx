import { useEffect, useState } from 'react';
import { connectedPortfolio, type PortfolioItem } from '../lib/connectedPortfolio';
import { reelLink, type MediaItem } from '../lib/portfolioMedia';
import { AudioAudition, PerformanceReel } from './ArtistAudition';
import { Modal, Notice } from './DashboardUI';

export default function ConnectedPortfolioPreview({ item, publicView = false, onClose }: {
  item: PortfolioItem; publicView?: boolean; onClose: () => void;
}) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const mediaType = item.asset?.mime.startsWith('audio/') ? 'audio' : item.asset?.mime.startsWith('image/') ? 'image' : 'video';
  useEffect(() => {
    if (!connectedPortfolio || item.embedUrl) return;
    const controller = new AbortController();
    let objectUrl = '';
    setError('');
    setSrc('');
    connectedPortfolio.preview(item, publicView, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : 'This preview is unavailable.');
    });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [item, publicView, attempt]);

  const input = item.embedUrl ? reelLink(item.embedUrl)?.embed : src;
  const waveform = item.asset?.waveform;
  const preview: MediaItem | null = input ? {
    id: item.id, caption: item.caption, type: item.embedUrl ? 'embed' : mediaType, src: input,
    fileName: item.asset?.filename ?? item.caption, featured: item.featured, transcript: item.transcript,
    duration: item.asset?.previewDuration,
    waveform: waveform?.length ? Array.from({ length: 64 }, (_, index) => waveform[Math.floor(index * waveform.length / 64)]) : undefined,
  } : null;
  if (preview && (preview.type === 'embed' || preview.type === 'video')) return <PerformanceReel item={preview} onClose={onClose} />;
  return <Modal title={item.caption} onClose={onClose}>
    {preview?.type === 'audio' && <div className="sl-audition"><AudioAudition item={preview} /></div>}
    {preview?.type === 'image' && <img className="mg-full-media" src={preview.src} alt={preview.caption} />}
    {!preview && (error ? <><Notice error>{error}</Notice><button className="btn-primary" type="button" onClick={() => setAttempt(count => count + 1)}>Retry preview</button></>
      : <p role="status">Loading preview…</p>)}
  </Modal>;
}
