import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Heart, Music, Package } from 'lucide-react';
import { ApiError } from '../lib/apiTransport';
import { connectedMarketplace, targetKey, type CatalogItem, type CatalogKind, type SavedItem, type Target } from '../lib/connectedMarketplace';
import { Empty, SearchField } from './DashboardUI';
import ConnectedBookingRequest from './ConnectedBookingRequest';
import ConnectedPublicPortfolio from './ConnectedPublicPortfolio';
import ConnectedEnquiryForm from './ConnectedEnquiryForm';
import type { Enquiry } from '../lib/connectedEnquiries';

type View = CatalogKind | 'saved';
type Filter = 'all' | 'artists' | 'rentals' | 'unavailable';
const tabs: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All items' }, { id: 'artists', label: 'Artists & gigs' },
  { id: 'rentals', label: 'Rentals' }, { id: 'unavailable', label: 'Unavailable' },
];
const price = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const failure = (issue: unknown) => issue instanceof ApiError ? issue.message : 'StageLink could not complete the request. Try again.';

type CatalogActions = {
  requestBooking: (item: CatalogItem) => void;
  requestEnquiry?: (item: CatalogItem) => void;
  viewPortfolio: (ownerId: string, name: string) => void;
  save?: { items: Map<string, SavedItem> | null; pending: ReadonlySet<string>; toggle: (item: Target) => void };
};

export function CatalogCards({ items, requestBooking, requestEnquiry, viewPortfolio, save, heading: Heading = 'h2' }: CatalogActions & { items: CatalogItem[]; heading?: 'h2' | 'h3' }) {
  return <div className="m4-saved-grid">{items.map(item => {
    const key = targetKey(item);
    const selected = save?.items?.has(key) ?? false;
    const Glyph = item.kind === 'gig' ? Music : Package;
    const owner = item.ownerId;
    return <article className="pw-panel pw-review m4-saved-card" key={key}>
      <Glyph aria-hidden="true" />
      <Heading>{item.title}</Heading>
      <p>{item.provider}{item.city ? ' · ' + item.city : ''}</p>
      <strong>{price.format(item.priceMinor / 100)}{item.kind === 'rental' ? ' / day' : ' base price'}</strong>
      <div className="pw-actions">
        {owner && <button type="button" className="btn-ghost"
          onClick={() => viewPortfolio(owner, item.provider)}>Artist portfolio</button>}
        <button type="button" className="btn-primary" aria-label={'Request booking · ' + item.title}
          onClick={() => requestBooking(item)}>Request booking</button>
        {requestEnquiry && <button type="button" className="btn-ghost" aria-label={'Send an enquiry · ' + item.title}
          onClick={() => requestEnquiry(item)}>Send an enquiry</button>}
        {save && <button type="button" className="btn-ghost" aria-label={(selected ? 'Remove ' : 'Save ') + item.title}
          disabled={!save.items || save.pending.has(key)} aria-pressed={selected} onClick={() => save.toggle(item)}>
          <Heart className="w-4 h-4" aria-hidden="true" /> {save.pending.has(key) ? 'Saving…' : selected ? 'Saved' : 'Save'}
        </button>}
      </div>
    </article>;
  })}</div>;
}

type CatalogResultsState = { items: CatalogItem[]; loading: boolean; error: string; reload: () => void; more?: () => void };

export function CatalogResults({ kind, query, render, ...actions }: CatalogActions & {
  kind: CatalogKind; query: string; render?: (state: CatalogResultsState) => ReactNode;
}) {
  const [results, setResults] = useState<{ items: CatalogItem[]; cursor: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const active = useRef<AbortController | null>(null);
  async function load(cursor?: string) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setLoading(true);
    setError('');
    try {
      if (!connectedMarketplace) throw new Error('Catalog is not configured.');
      const page = await connectedMarketplace.browse(kind, query, cursor, request.signal);
      if (!request.signal.aborted) {
        setResults(previous => ({ items: [...(cursor ? previous?.items ?? [] : []), ...page.items], cursor: page.nextCursor }));
      }
    } catch (issue) {
      if (!request.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    setResults(null);
    void load();
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [kind, query]);
  if (render) return render({
    items: results?.items ?? [], loading, error,
    reload: () => void load(results?.cursor ?? undefined),
    more: results?.cursor ? () => void load(results.cursor!) : undefined,
  });
  return <>
    {error && <p className="pw-alert" role="alert">{error} <button type="button" className="btn-ghost" onClick={() => void load(results?.cursor ?? undefined)}>Try again</button></p>}
    {loading && <p className="mg-muted" role="status">Loading listings…</p>}
    {results && !results.items.length && <Empty title="No listings found.">{query ? 'Try a different search.' : 'Published listings will appear here.'}</Empty>}
    {results && <CatalogCards items={results.items} {...actions} />}
    {!error && results?.cursor && <button type="button" className="btn-ghost" disabled={loading} onClick={() => void load(results.cursor!)}>Load more</button>}
  </>;
}

export default function ConnectedMarketplace({ view, onBrowse, onViewBookings, onOpenEnquiry }: {
  view: View; onBrowse: () => void; onViewBookings: () => void; onOpenEnquiry?: (thread: Enquiry) => void;
}) {
  const [saved, setSaved] = useState<Map<string, SavedItem> | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const writing = useRef(new Set<string>());
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [query, setQuery] = useState('');
  const [bookingItem, setBookingItem] = useState<CatalogItem | null>(null);
  const [enquiryItem, setEnquiryItem] = useState<CatalogItem | null>(null);
  const [portfolio, setPortfolio] = useState<{ ownerId: string; name: string } | null>(null);
  const bookingAttempts = useRef(new Map<string, string>());
  useEffect(() => {
    if (!connectedMarketplace) {
      setLoadError('Saved items are unavailable. Check the StageLink connection.');
      return;
    }
    const controller = new AbortController();
    setLoadError('');
    connectedMarketplace.shortlist(controller.signal).then(items => {
      if (!controller.signal.aborted) setSaved(items);
    }).catch(issue => {
      if (!controller.signal.aborted) setLoadError(failure(issue));
    });
    return () => controller.abort();
  }, [loadAttempt]);

  async function toggle(item: Target) {
    const key = targetKey(item);
    if (!connectedMarketplace || !saved || writing.current.has(key)) return;
    writing.current.add(key);
    setPending(new Set(writing.current));
    setActionError('');
    setNotice('');
    try {
      const removal = saved.has(key);
      let result: SavedItem | null = null;
      if (removal) await connectedMarketplace.remove(item);
      else result = await connectedMarketplace.save(item);
      setSaved(previous => {
        const next = new Map(previous);
        if (result) next.set(key, result);
        else next.delete(key);
        return next;
      });
      setNotice(removal ? 'Removed from saved items.' : 'Added to saved items.');
    } catch (issue) {
      setActionError(failure(issue));
    } finally {
      writing.current.delete(key);
      setPending(new Set(writing.current));
    }
  }

  const matches = [...(saved?.values() ?? [])].filter(item =>
    (filter === 'all' || (filter === 'rentals' && item.kind === 'rental') ||
      (filter === 'artists' && item.kind !== 'rental') || (filter === 'unavailable' && !item.available)) &&
    (item.title ?? 'Unavailable listing').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const isSaved = view === 'saved';
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>{isSaved ? 'Saved items' : view === 'gig' ? 'Browse artists' : 'Browse rentals'}</h1></div></div>
    {loadError && <p className="pw-alert" role="alert">{loadError} <button type="button" className="btn-ghost" onClick={() => setLoadAttempt(value => value + 1)}>Reload saved items</button></p>}
    {!saved && !loadError && <p className="mg-muted" role="status">Loading saved items…</p>}
    {actionError && <p className="pw-alert" role="alert">{actionError}</p>}
    {notice && <p className="mg-muted" role="status">{notice}</p>}
    {isSaved ? <>
      <div className="mg-toolbar">
        <div className="mg-tabs" aria-label="Saved item categories">
          {tabs.map(tab => <button type="button" key={tab.id} aria-pressed={filter === tab.id} onClick={() => setFilter(tab.id)}>{tab.label}</button>)}
        </div>
        <SearchField label="Search saved items" value={search} onChange={setSearch} />
      </div>
      {saved && <p className="mg-muted" aria-live="polite">{matches.length} matching · {saved.size} saved</p>}
      <div className="m4-saved-grid">
        {matches.map(item => {
          const Glyph = item.kind === 'rental' ? Package : Music;
          const key = targetKey(item);
          const title = item.title ?? 'This listing is no longer available';
          return <article key={key} className="pw-panel pw-review m4-saved-card">
            <Glyph aria-hidden="true" />
            <h2>{title}</h2>
            <p>{item.kind === 'rental' ? 'Rental' : item.kind === 'gig' ? 'Artist gig' : 'Artist'}</p>
            {!item.available && <p className="mg-muted">Unavailable in the catalog</p>}
            <div className="pw-actions"><button type="button" className="pw-text-button" aria-label={'Remove ' + title}
              disabled={pending.has(key)} onClick={() => void toggle(item)}>{pending.has(key) ? 'Removing…' : 'Remove'}</button></div>
          </article>;
        })}
      </div>
      {saved && !matches.length && <Empty title={saved.size ? 'No matching saved items.' : 'Your shortlist is empty.'}>
        <span className="pw-actions">
          <button type="button" className="btn-primary" onClick={onBrowse}>Browse artists</button>
          {saved.size > 0 && <button type="button" className="btn-ghost" onClick={() => { setFilter('all'); setSearch(''); }}>Clear filters</button>}
        </span>
      </Empty>}
    </> : <>
      <form className="mg-toolbar" onSubmit={event => { event.preventDefault(); setQuery(catalogSearch.trim().slice(0, 120)); }}>
        <SearchField label="Search listings" value={catalogSearch} onChange={setCatalogSearch} />
        <button type="submit" className="btn-ghost">Search</button>
      </form>
      <CatalogResults key={view + ':' + query} kind={view} query={query}
        save={{ items: saved, pending, toggle: item => void toggle(item) }} requestBooking={setBookingItem}
        requestEnquiry={onOpenEnquiry ? setEnquiryItem : undefined} viewPortfolio={(ownerId, name) => setPortfolio({ ownerId, name })} />
    </>}
    {portfolio && <ConnectedPublicPortfolio key={portfolio.ownerId} {...portfolio} onClose={() => setPortfolio(null)} />}
    {bookingItem && <ConnectedBookingRequest key={bookingItem.targetId} item={bookingItem} attempts={bookingAttempts.current}
      onClose={() => setBookingItem(null)} onViewBookings={() => { setBookingItem(null); onViewBookings(); }} />}
    {enquiryItem && onOpenEnquiry && <ConnectedEnquiryForm key={enquiryItem.targetId} item={enquiryItem}
      onClose={() => setEnquiryItem(null)} onOpen={thread => { setEnquiryItem(null); onOpenEnquiry(thread); }} />}
  </div>;
}
