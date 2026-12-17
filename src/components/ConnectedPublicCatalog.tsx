import { useEffect, useState } from 'react';
import { connectedMarketplace, type CatalogItem, type CatalogKind, type PublicCatalogFeed } from '../lib/connectedMarketplace';
import { CatalogCards, CatalogResults } from './ConnectedMarketplace';
import CollectionBrowsePage from './CollectionBrowsePage';
import type { CollectionListing } from './CollectionDetailPage';
import ConnectedPublicPortfolio from './ConnectedPublicPortfolio';
import { Empty, Modal, SearchField } from './DashboardUI';
import type { ListingPhoto } from '../lib/connectedPortfolio';
import { useListingPhotoSources } from '../lib/useListingPhotoSources';

type Props = {
  view: 'home' | 'search' | CatalogKind;
  onBrowse: (kind: CatalogKind, query?: string) => void;
  onRequest: (item: CatalogItem) => void;
  initialQuery?: string;
};
type CatalogNavigation = Pick<Props, 'onBrowse' | 'onRequest'> & {
  onPortfolio: (id: string, name: string) => void;
};
const counts = new Intl.NumberFormat('en-LK');
const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const groups = [
  { kind: 'gig', items: 'gigs', title: 'Artist listings', browse: 'Browse artists' },
  { kind: 'rental', items: 'rentals', title: 'Rental listings', browse: 'Browse rentals' },
] as const;

function PublicListingPhotos({ photos }: { photos?: ListingPhoto[] }) {
  const sources = useListingPhotoSources(photos);
  if (!sources.length) return null;
  return <div className="mb-4 grid grid-cols-2 gap-2" aria-label="Listing photos">
    {sources.map((photo, index) => <img key={photo.itemId} src={photo.url} alt={photo.caption}
      className={index === 0 ? 'col-span-2 w-full max-h-72 rounded-lg object-cover' : 'h-32 w-full rounded-lg object-cover'} />)}
  </div>;
}

function Feed({ onBrowse, onRequest, onPortfolio }: CatalogNavigation) {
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

function SearchResults({ initialQuery, onBrowse, onRequest, onPortfolio }: CatalogNavigation & { initialQuery: string }) {
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  return <section className="mg-page">
    <div className="sl-intro"><h1>Search results</h1></div>
    <form className="mg-toolbar" role="search" aria-label="Search the catalog"
      onSubmit={event => { event.preventDefault(); setQuery(input.trim().slice(0, 120)); }}>
      <SearchField label="Search artists and equipment" value={input} onChange={setInput} />
      <button className="btn-ghost" type="submit">Search</button>
    </form>
    {groups.map(group => (
      <section className="mt-8 grid gap-3" key={group.kind} aria-label={group.title}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-2xl font-bold">{group.title}</h2>
          <button className="btn-ghost" type="button" onClick={() => onBrowse(group.kind, query)}>{group.browse}</button>
        </div>
        <CatalogResults key={query} kind={group.kind} query={query} requestBooking={onRequest} viewPortfolio={onPortfolio} />
      </section>
    ))}
  </section>;
}

function SearchCatalog({ kind, initialQuery, onRequest, onPortfolio }: {
  kind: CatalogKind; onRequest: (item: CatalogItem) => void; onPortfolio: (id: string, name: string) => void;
  initialQuery: string;
}) {
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [selected, setSelected] = useState<CatalogItem | null>(null);
  const artist = kind === 'gig';
  const type = artist ? 'artist' : 'equipment';
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(input.trim().slice(0, 120)), 250);
    return () => window.clearTimeout(timer);
  }, [input]);

  return <>
    <CatalogResults kind={kind} query={query} requestBooking={onRequest} viewPortfolio={onPortfolio} render={({ items, loading, error, reload, more }) => {
      const collections: CollectionListing[] = items.map(item => ({
        id: item.targetId, name: item.title,
        description: [item.provider, item.city, money.format(item.priceMinor / 100) + (artist ? ' base price' : ' / day')].filter(Boolean).join(' · '),
        type, images: ['/dashboard-stage-fallback.svg'], portfolioPhotos: item.photos,
      }));
      return <CollectionBrowsePage
        type={type} title={artist ? 'Browse Collections' : 'Rent Equipment'}
        description={artist ? 'Curated artist portfolios and recent drops' : 'Top-tier audio, lighting, and stage gear for your events'}
        listings={collections} initialQuery={initialQuery} onSearch={setInput}
        onOpenCollection={listing => setSelected(items.find(item => item.targetId === listing.id) ?? null)}
        status={error ? <p className="pw-alert" role="alert">{error} <button type="button" className="btn-ghost" onClick={reload}>Try again</button></p> :
          loading ? <p className="mt-6 text-slate-400" role="status">Loading published listings…</p> :
          !items.length && !query ? <p className="mt-6 text-slate-400" role="status">No published {artist ? 'artist' : 'rental'} listings yet.</p> : undefined}
        more={more && !error && <button className="btn-ghost mt-4" type="button" onClick={more} disabled={loading}>Load more published listings</button>}
      />;
    }} />
    {selected && <Modal title={selected.title} onClose={() => setSelected(null)}>
      <PublicListingPhotos photos={selected.photos} />
      <p>{[selected.provider, selected.city].filter(Boolean).join(' · ')}</p>
      <p>{money.format(selected.priceMinor / 100)}{artist ? ' base price' : ' / day'}</p>
      <div className="pw-actions">
        {selected.ownerId && <button className="btn-ghost" type="button" onClick={() => {
          onPortfolio(selected.ownerId!, selected.provider);
          setSelected(null);
        }}>Artist portfolio</button>}
        <button className="btn-primary" type="button" onClick={() => { onRequest(selected); setSelected(null); }}>Request booking</button>
      </div>
    </Modal>}
  </>;
}

export default function ConnectedPublicCatalog({ view, onBrowse, onRequest, initialQuery = '' }: Props) {
  const [portfolio, setPortfolio] = useState<{ ownerId: string; name: string } | null>(null);
  const openPortfolio = (ownerId: string, name: string) => setPortfolio({ ownerId, name });
  return <>
    {view === 'home' ? <Feed onBrowse={onBrowse} onRequest={onRequest} onPortfolio={openPortfolio} /> :
      view === 'search' ? <SearchResults initialQuery={initialQuery} onBrowse={onBrowse} onRequest={onRequest} onPortfolio={openPortfolio} /> :
      <SearchCatalog key={view} kind={view} initialQuery={initialQuery}
        onRequest={onRequest} onPortfolio={openPortfolio} />}
    {portfolio && <ConnectedPublicPortfolio key={portfolio.ownerId} {...portfolio} onClose={() => setPortfolio(null)} />}
  </>;
}
