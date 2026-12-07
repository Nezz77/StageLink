import { useEffect, useState } from 'react';
import { connectedPortfolio, type PortfolioItem } from '../lib/connectedPortfolio';
import ConnectedPortfolioPreview from './ConnectedPortfolioPreview';
import { Empty, Modal, Notice } from './DashboardUI';

export default function ConnectedPublicPortfolio({ ownerId, name, onClose }: { ownerId: string; name: string; onClose: () => void }) {
  const [items, setItems] = useState<PortfolioItem[] | null>(null);
  const [selected, setSelected] = useState<PortfolioItem | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!connectedPortfolio) return;
    const controller = new AbortController();
    setError('');
    connectedPortfolio.publicItems(ownerId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setItems(rows);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : 'This artist’s portfolio is unavailable.');
    });
    return () => controller.abort();
  }, [ownerId, attempt]);

  if (selected) return <ConnectedPortfolioPreview key={selected.id} item={selected} publicView onClose={() => setSelected(null)} />;
  return <Modal title={name + ' · Portfolio'} onClose={onClose}>
    {error && <><Notice error>{error}</Notice><button className="btn-ghost" type="button" onClick={() => setAttempt(value => value + 1)}>Reload portfolio</button></>}
    {!items && !error && <p role="status">Loading artist media…</p>}
    {items?.length === 0 && <Empty title="No public media yet." />}
    {items?.map(item => {
      const type = item.asset?.mime.startsWith('audio/') ? 'Audio audition' : item.asset?.mime.startsWith('image/') ? 'Photo' : 'Performance reel';
      return <article className="mg-suggestion" key={item.id}>
        <h3>{item.caption}</h3><p>{type}{item.featured ? ' · Featured' : ''}</p>
        <button className="btn-ghost" type="button" onClick={() => setSelected(item)}>Preview {item.caption}</button>
      </article>;
    })}
  </Modal>;
}
