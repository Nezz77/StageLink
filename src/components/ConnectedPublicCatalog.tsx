import { useEffect, useState } from 'react';
import { connectedMarketplace, type CatalogItem, type CatalogKind, type PublicCatalogFeed } from '../lib/connectedMarketplace';
import { CatalogCards, CatalogResults } from './ConnectedMarketplace';
import ConnectedPublicPortfolio from './ConnectedPublicPortfolio';
import { Empty, SearchField } from './DashboardUI';

type Props = {
  view: 'home' | CatalogKind;
  onBrowse: (kind: CatalogKind) => void;
  onRequest: (item: CatalogItem) => void;
};
const counts = new Intl.NumberFormat('en-LK');
const groups = [
  { kind: 'gig', items: 'gigs', title: 'Artist listings', browse: 'Browse artists' },
  { kind: 'rental', items: 'rentals', title: 'Rental listings', browse: 'Browse rentals' },
] as const;

function Feed({ onBrowse, onRequest, onPortfolio }: Omit<Props, 'view'> & { onPortfolio: (id: string, name: string) => void }) {
  const [feed, setFeed] = useState<PublicCatalogFeed | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!connectedMarketplace) return;
    const controller = new AbortController();
    setError(false);
    connectedMarketplace.feed(controller.signal).then(data => {
      if (!controller.signal.aborted) setFeed(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    });
    return () => controller.abort();
  }, [retry]);

  return <section className="relative z-10 px-6 py-14 bg-[var(--color-bg)]" aria-label="Published StageLink catalog">
    <div className="mx-auto max-w-7xl grid gap-10">
      {!feed && !error && <p role="status">Loading the published catalog…</p>}
      {error && <p className="pw-alert" role="alert">The published catalog is unavailable. <button type="button" className="btn-ghost"
        onClick={() => setRetry(value => value + 1)}>Try again</button></p>}
      {feed && groups.map(group => <section key={group.kind} className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-3xl font-bold">{group.title} <span className="mg-muted text-base font-medium">
            {counts.format(feed.totals[group.items])} published
          </span></h2>
          <button className="btn-ghost" type="button" onClick={() => onBrowse(group.kind)}>{group.browse}</button>
        </div>
        {feed[group.items].length ? <CatalogCards items={feed[group.items].slice(0, 3)} heading="h3" requestBooking={onRequest} viewPortfolio={onPortfolio} /> :
          <Empty title="No published listings yet." />}
      </section>)}
    </div>
  </section>;
}

function SearchCatalog({ kind, onRequest, onPortfolio }: {
  kind: CatalogKind; onRequest: (item: CatalogItem) => void; onPortfolio: (id: string, name: string) => void;
}) {
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  return <section className="relative z-10 min-h-screen px-6 py-14 bg-[var(--color-bg)]">
    <div className="mx-auto max-w-7xl mg-page">
      <h1 className="font-display text-4xl font-bold">{kind === 'gig' ? 'Browse artists' : 'Browse rentals'}</h1>
      <form className="mg-toolbar" onSubmit={event => { event.preventDefault(); setQuery(input.trim().slice(0, 120)); }}>
        <SearchField label="Search published listings" value={input} onChange={setInput} />
        <button type="submit" className="btn-primary">Search</button>
      </form>
      <CatalogResults key={kind + ':' + query} kind={kind} query={query} requestBooking={onRequest} viewPortfolio={onPortfolio} />
    </div>
  </section>;
}

export default function ConnectedPublicCatalog({ view, onBrowse, onRequest }: Props) {
  const [portfolio, setPortfolio] = useState<{ ownerId: string; name: string } | null>(null);
  const openPortfolio = (ownerId: string, name: string) => setPortfolio({ ownerId, name });
  return <>
    {view === 'home' ? <Feed onBrowse={onBrowse} onRequest={onRequest} onPortfolio={openPortfolio} /> :
      <SearchCatalog key={view} kind={view} onRequest={onRequest} onPortfolio={openPortfolio} />}
    {portfolio && <ConnectedPublicPortfolio key={portfolio.ownerId} {...portfolio} onClose={() => setPortfolio(null)} />}
  </>;
}
