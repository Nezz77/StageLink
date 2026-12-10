import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { configuredSessionApi, type ApiAccount } from '../lib/apiSession';
import { ApiError } from '../lib/apiTransport';
import {
  connectedEventBriefs, type EventBrief, type EventBriefInput, type EventRecommendation, type EventRecommendationProvider,
  type EventRentalRecommendationItem,
} from '../lib/connectedEventBriefs';
import { connectedMarketplace, type CatalogItem } from '../lib/connectedMarketplace';
import { Empty, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';
import ConfirmDialog from './ConfirmDialog';
import ConnectedBookingRequest from './ConnectedBookingRequest';

const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const calendar = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'UTC' });
const formatBudget = (minor: number) => currency.format(minor / 100);
const formatDate = (date: string) => calendar.format(new Date(date + 'T00:00:00Z'));
const api = connectedEventBriefs;
const providerNames: Record<EventRecommendationProvider, string> = { gemini: 'Google Gemini', openai: 'OpenAI' };

type Requirement = EventBriefInput['requirements'][number];
type RequirementRow = Omit<Requirement, 'quantity'> & { key: string; quantity: string };
type BriefForm = {
  title: string; description: string; eventDate: string; eventType: string; eventTime: string; city: string; budget: string;
  requirements: RequirementRow[]; useRadius: boolean; latitude: string; longitude: string; radiusKm: string;
};
type Match = EventRecommendation['items'][number];
type Recommendations = { run: EventRecommendation; listings: Map<string, CatalogItem> };

function formFor(brief?: EventBrief): BriefForm {
  return {
    title: brief?.title ?? '', description: brief?.description ?? '', city: brief?.city ?? '',
    eventDate: brief?.eventDate ?? '', budget: brief ? (brief.budgetMinor / 100).toFixed(2) : '',
    eventType: brief?.eventType ?? '', eventTime: brief?.eventTime ?? '',
    requirements: brief?.requirements.map(item => ({ ...item, key: crypto.randomUUID(), quantity: String(item.quantity) })) ?? [],
    useRadius: Boolean(brief?.location), latitude: String(brief?.location?.latitude ?? ''),
    longitude: String(brief?.location?.longitude ?? ''), radiusKm: String(brief?.location?.radiusKm ?? ''),
  };
}

function inputFor(form: BriefForm, initial: BriefForm): EventBriefInput {
  const amount = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(form.budget.trim());
  const budgetMinor = amount ? Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0')) : 0;
  if (budgetMinor < 1 || budgetMinor > 2_147_483_647) {
    throw new Error('Enter an LKR budget from 0.01 to 21,474,836.47 using up to two decimal places.');
  }
  const title = form.title.trim(), description = form.description.trim(), city = form.city.trim();
  if (!title || !description || !city || !form.eventDate) throw new Error('Enter an event title, description, city and date.');
  const eventType = form.eventType.trim();
  const eventTime = form.eventTime;
  const requirements = form.requirements.map(({ category, description: text, quantity: raw }) => {
    const description = text.trim(), quantity = Number(raw);
    if (!description || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      throw new Error('Add a description and a whole quantity from 1 to 1,000 for each requirement.');
    }
    return { category, description, quantity };
  });
  let location: EventBriefInput['location'] = null;
  if (form.useRadius) {
    const { latitude: lat, longitude: lon, radiusKm: radius } = form;
    const latitude = Number(lat), longitude = Number(lon), radiusKm = Number(radius);
    if (!/^-?\d{1,3}(?:\.\d{1,6})?$/.test(lat) || !/^-?\d{1,3}(?:\.\d{1,6})?$/.test(lon) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || !Number.isInteger(radiusKm) || radiusKm < 1 || radiusKm > 500) {
      throw new Error('Enter valid coordinates with up to six decimal places and a radius from 1 to 500 km.');
    }
    location = { latitude, longitude, radiusKm };
  }
  return {
    title, description, city, eventDate: form.eventDate, budgetMinor, requirements, location,
    ...(eventType !== initial.eventType ? { eventType: eventType || null } : {}),
    ...(eventTime !== initial.eventTime ? { eventTime: eventTime || null } : {}),
  };
}

const categories: Record<Requirement['category'], string> = { artist: 'Artist', equipment: 'Equipment', venue: 'Venue' };

function BriefEditor({ form, setForm, busy, revision, dirty, error, onSave, onCancel, onReload }: {
  form: BriefForm; setForm: (form: BriefForm) => void; busy: boolean; revision?: number; dirty: boolean;
  error?: string;
  onSave: (event: FormEvent<HTMLFormElement>) => void; onCancel: () => void; onReload?: () => void;
}) {
  const field = <K extends keyof BriefForm>(name: K, value: BriefForm[K]) => setForm({ ...form, [name]: value });
  const changeRequirement = (key: string, change: Partial<RequirementRow>) =>
    field('requirements', form.requirements.map(row => row.key === key ? { ...row, ...change } : row));
  const title = useRef<HTMLInputElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  return <Panel title={revision === undefined ? 'New event brief' : 'Edit event brief'}>
    <form onSubmit={onSave}>
      <fieldset className="min-w-0" disabled={busy}>
        <label className="mg-field">Event title<input ref={title} required maxLength={120} value={form.title} onChange={event => field('title', event.target.value)} /></label>
        <label className="mg-field">Event type (optional)<input maxLength={80} value={form.eventType} onChange={event => field('eventType', event.target.value)} /></label>
        <label className="mg-field">Description<textarea required maxLength={2000} rows={4} value={form.description} onChange={event => field('description', event.target.value)} /></label>
        <label className="mg-field">Event date<input type="date" required value={form.eventDate} onChange={event => field('eventDate', event.target.value)} /></label>
        <label className="mg-field">Start time (Sri Lanka, optional)<input type="time" value={form.eventTime} onChange={event => field('eventTime', event.target.value)} /></label>
        <label className="mg-field">City<input required maxLength={100} value={form.city} onChange={event => field('city', event.target.value)} /></label>
        <label className="mg-field">Budget (LKR)<input required inputMode="decimal" maxLength={11} value={form.budget} onChange={event => field('budget', event.target.value)} /></label>
        <fieldset>
          <legend>Requirements</legend>
          {form.requirements.map((row, index) => <fieldset className="mg-panel min-w-0" key={row.key}>
            <legend>Requirement {index + 1}</legend>
            <label className="mg-field">Category<select value={row.category} onChange={event =>
              changeRequirement(row.key, { category: event.target.value as Requirement['category'] })}>
              {Object.entries(categories).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>
            <label className="mg-field">Description<input required maxLength={300} value={row.description} onChange={event =>
              changeRequirement(row.key, { description: event.target.value })} /></label>
            <label className="mg-field">Quantity<input type="number" required min={1} max={1000} value={row.quantity} onChange={event =>
              changeRequirement(row.key, { quantity: event.target.value })} /></label>
            <button type="button" className="btn-ghost" aria-label={'Remove requirement ' + (index + 1)} onClick={() =>
              field('requirements', form.requirements.filter(item => item.key !== row.key))}>Remove requirement</button>
          </fieldset>)}
          <button type="button" className="btn-ghost" disabled={form.requirements.length >= 25} onClick={() =>
            field('requirements', [...form.requirements, { key: crypto.randomUUID(), category: 'artist', description: '', quantity: '1' }])}>Add requirement</button>
        </fieldset>
        <fieldset>
          <legend>Location matching</legend>
          <label className="pw-check"><input type="checkbox" checked={form.useRadius} onChange={event => field('useRadius', event.target.checked)} /> Match by coordinates and radius</label>
          {form.useRadius && <>
            <label className="mg-field">Latitude<input inputMode="decimal" required maxLength={11} value={form.latitude} onChange={event => field('latitude', event.target.value)} /></label>
            <label className="mg-field">Longitude<input inputMode="decimal" required maxLength={11} value={form.longitude} onChange={event => field('longitude', event.target.value)} /></label>
            <label className="mg-field">Radius (km)<input type="number" required min={1} max={500} value={form.radiusKm} onChange={event => field('radiusKm', event.target.value)} /></label>
          </>}
        </fieldset>
        <Notice error>{error}</Notice>
        <div className="mg-actions">
          <button type="submit" className="btn-primary" disabled={revision !== undefined && !dirty}>{busy ? 'Saving…' : 'Save brief'}</button>
          <button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
          {onReload && <button type="button" className="btn-ghost" onClick={onReload}>Reload latest brief</button>}
        </div>
      </fieldset>
    </form>
  </Panel>;
}

function MatchedListing({ match, listing, onBook }: { match: Match; listing?: CatalogItem; onBook: (item: CatalogItem) => void }) {
  return <article className="pw-panel pw-review m4-saved-card">
    <h4>{listing?.title ?? 'Listing unavailable'}</h4>
    {listing ? <>
      <p>{listing.provider}{match.city ? ' · ' + match.city : ''}</p>
      <p>{formatBudget(match.priceMinor)} base price · Score {match.score.toFixed(1)} of 100</p>
      <p>{match.rating === null ? 'No ratings yet' : match.rating.toFixed(1) + ' / 5'} · {match.reviewCount} {match.reviewCount === 1 ? 'review' : 'reviews'}</p>
      <button type="button" className="btn-ghost" aria-label={'Request booking · ' + listing.title} onClick={() => onBook(listing)}>Request booking</button>
    </> : <p>Run recommendations again to check for current listings.</p>}
  </article>;
}

function MatchedRental({ match, disabled, onBook }: {
  match: EventRentalRecommendationItem; disabled: boolean; onBook: () => void;
}) {
  const label = match.kind === 'bundle' ? 'Equipment package' : 'Equipment rental';
  const count = match.matchedRequirements;
  const unit = match.kind === 'bundle' ? 'package' : 'unit';
  return <article className="pw-panel pw-review m4-saved-card">
    <h4>{match.title}</h4>
    {match.currentVersion ? <>
      <p>{label}{match.city ? ' · ' + match.city : ''} · {count} matching {count === 1 ? 'requirement' : 'requirements'}</p>
      <p>{formatBudget(match.priceMinor)} for {match.quantity} {unit}{match.quantity === 1 ? '' : 's'} · Score {match.score.toFixed(1)} of 100</p>
      <p>{match.rating === null ? 'No ratings yet' : match.rating.toFixed(1) + ' / 5'} · {match.reviewCount} {match.reviewCount === 1 ? 'review' : 'reviews'}</p>
      <button type="button" className="btn-ghost" disabled={disabled}
        aria-label={'Check rental availability · ' + match.title} onClick={onBook}>Check rental availability</button>
    </> : <p>This listing has changed or is unavailable. Run recommendations again for current listings.</p>}
  </article>;
}

export default function ConnectedEventBriefs({ account, onViewBookings }: { account: ApiAccount; onViewBookings: () => void }) {
  const [page, setPage] = useState<{ items: EventBrief[]; nextCursor: string | null } | null>(null);
  const [selected, setSelected] = useState<EventBrief | null>(null);
  const [editor, setEditor] = useState<{ target: EventBrief | null; initial: BriefForm; form: BriefForm } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EventBrief | null>(null);
  const [genres, setGenres] = useState('');
  const [semanticProvider, setSemanticProvider] = useState<EventRecommendationProvider | null>(null);
  const [semanticConsent, setSemanticConsent] = useState<{
    briefId: string; revision: number; provider: EventRecommendationProvider;
  } | null>(null);
  const [capabilityRefresh, setCapabilityRefresh] = useState(0);
  const [recommendations, setRecommendations] = useState<Recommendations | null>(null);
  const [booking, setBooking] = useState<{ listing: CatalogItem; version: number; rentalQuantity?: number } | null>(null);
  const [busy, setBusy] = useState<'list' | 'detail' | 'save' | 'delete' | 'recommend' | 'rental' | null>(null);
  const [issue, setIssue] = useState<{ message: string; conflict?: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const operation = useRef<AbortController | null>(null);
  const recommendationAttempt = useRef<{ query: string; key: string } | null>(null);
  const bookingAttempts = useRef(new Map<string, string>());
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const disclosureId = useId();
  const dirty = Boolean(editor && JSON.stringify(editor.initial) !== JSON.stringify(editor.form));
  const guard = useDraftGuard(dirty, 'Save your changes to this brief or discard them before continuing.');
  const hasEquipment = selected?.requirements.some(item => item.category === 'equipment');
  const confirmedProvider = selected && semanticConsent?.briefId === selected.id &&
    semanticConsent.revision === selected.revision && semanticConsent.provider === semanticProvider ? semanticProvider : null;

  const perform = useCallback(async <T,>(kind: NonNullable<typeof busy>, request: (signal: AbortSignal) => Promise<T>, provide: (result: T) => void) => {
    const current = () => {
      const user = configuredSessionApi?.snapshot()?.user;
      return user?.id === account.id && user.activeRole === 'customer';
    };
    if (!current() || operation.current) return;
    const abort = new AbortController();
    operation.current = abort;
    setBusy(kind);
    setIssue(null);
    setNotice('');
    try {
      const result = await request(abort.signal);
      if (!abort.signal.aborted && current()) provide(result);
    } catch (error) {
      if (!abort.signal.aborted && current()) setIssue({
        message: error instanceof ApiError ? error.message : 'StageLink could not complete the request. Try again.',
        conflict: error instanceof ApiError && error.code === 'REVISION_CONFLICT',
      });
    } finally {
      if (operation.current === abort) { operation.current = null; setBusy(null); }
    }
  }, [account.id]);

  const load = useCallback((cursor?: string) => {
    if (!api) return;
    void perform('list', signal => api.list(cursor, signal), result => setPage(previous => ({
      items: [...new Map([...(cursor ? previous?.items ?? [] : []), ...result.items].map(item => [item.id, item])).values()],
      nextCursor: result.nextCursor,
    })));
  }, [perform]);

  useEffect(() => {
    load();
    return () => { operation.current?.abort(); operation.current = null; };
  }, [load]);
  useEffect(() => {
    if (!api || !account.emailVerified || account.activeRole !== 'customer') return;
    const abort = new AbortController();
    void api.recommendationProvider(abort.signal).then(provider => {
      const user = configuredSessionApi?.snapshot()?.user;
      if (abort.signal.aborted || user?.id !== account.id || user.activeRole !== 'customer' || !user.emailVerified) return;
      setSemanticProvider(provider);
      setSemanticConsent(previous => previous?.provider === provider ? previous : null);
    });
    return () => abort.abort();
  }, [account.id, account.emailVerified, account.activeRole, selected?.id, selected?.revision, capabilityRefresh]);
  useEffect(() => {
    if (selected && !editor) detailHeading.current?.focus();
  }, [selected?.id, selected?.revision, Boolean(editor)]);

  function resetRecommendations() {
    setRecommendations(null);
    recommendationAttempt.current = null;
  }
  function select(brief: EventBrief) {
    setSelected(brief);
    setSemanticConsent(null);
    setEditor(null);
    resetRecommendations();
    setGenres('');
  }
  function openBrief(id: string, edit = false) {
    if (!api) return;
    void perform('detail', signal => api.get(id, signal), brief => {
      setPage(previous => previous && { ...previous, items: previous.items.map(item => item.id === brief.id ? brief : item) });
      select(brief);
      if (edit) editBrief(brief);
    });
  }
  function editBrief(target: EventBrief | null) {
    const initial = formFor(target ?? undefined);
    setSemanticConsent(null);
    setIssue(null);
    setNotice('');
    setEditor({ target, initial, form: initial });
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || !editor) return;
    let input: EventBriefInput;
    try { input = inputFor(editor.form, editor.initial); }
    catch (error) { setIssue({ message: error instanceof Error ? error.message : 'Check your event details.' }); return; }
    const target = editor.target;
    void perform('save', signal => target ? api.update(target.id, target.revision, input, signal) : api.create(input, signal), brief => {
      setPage(previous => ({
        nextCursor: previous?.nextCursor ?? null,
        items: [brief, ...(previous?.items ?? []).filter(item => item.id !== brief.id)],
      }));
      select(brief);
      setNotice(target ? 'Event brief updated.' : 'Event brief saved.');
    });
  }
  function remove(brief: EventBrief) {
    if (!api) return;
    setDeleteTarget(null);
    void perform('delete', signal => api.remove(brief.id, brief.revision, signal), () => {
      setPage(previous => previous && { ...previous, items: previous.items.filter(item => item.id !== brief.id) });
      setSelected(null);
      setSemanticConsent(null);
      resetRecommendations();
      setNotice('Event brief deleted.');
      newButton.current?.focus();
    });
  }
  function recommend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || !selected || !account.emailVerified) return;
    const brief = selected;
    const preferences = [...new Set(genres.split(',').map(genre => genre.trim().toLowerCase()).filter(Boolean))];
    if (preferences.length > 10 || preferences.some(genre => genre.length > 40)) {
      setIssue({ message: 'Use up to ten comma-separated genres with no more than 40 characters each.' });
      return;
    }
    const provider = confirmedProvider ?? undefined;
    const query = JSON.stringify([brief.id, brief.revision, preferences, provider]);
    const key = recommendationAttempt.current?.query === query ? recommendationAttempt.current.key : crypto.randomUUID();
    recommendationAttempt.current = { query, key };
    void perform('recommend', async signal => {
      let run: EventRecommendation;
      try {
        run = await api.recommend(brief.id, brief.revision, key, preferences, signal, provider);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'SEMANTIC_PROVIDER_CONFIRMATION_REQUIRED') {
          return { status: 'provider-changed' } as const;
        }
        if (error instanceof ApiError && error.code === 'RECOMMENDATION_PROCESSING') {
          return { status: 'processing' } as const;
        }
        throw error;
      }
      const marketplace = connectedMarketplace;
      const usable = marketplace ? run.items.filter(item => item.currentVersion) : [];
      const found = await Promise.allSettled(usable.map(item => marketplace!.gig(item.gigId, item.version, signal)));
      const listings = new Map<string, CatalogItem>();
      for (const result of found) if (result.status === 'fulfilled') listings.set(result.value.targetId, result.value);
      return { status: 'ready' as const, run, listings };
    }, result => {
      if (result.status === 'processing') {
        setNotice('This recommendation is still being prepared. Try again to check the same request.');
        return;
      }
      if (result.status === 'provider-changed') {
        resetRecommendations();
        setSemanticConsent(null);
        setSemanticProvider(null);
        setCapabilityRefresh(value => value + 1);
        setNotice('The AI provider changed. You can use standard ranking or confirm the new provider before trying again.');
        return;
      }
      recommendationAttempt.current = null;
      setRecommendations({ run: result.run, listings: result.listings });
      const summary = result.run.rentalItems?.length ? 'Recommendations ready.'
        : result.run.items.length ? 'Artist recommendations ready.' : 'No published artists matched this brief.';
      const ranking = provider && result.run.method === 'weighted_catalog_v1' ? ' This run used standard catalog ranking.'
        : result.run.method === 'semantic_hybrid_v1' ? ' AI-assisted artist ranking was used.' : '';
      setNotice(summary + ranking);
    });
  }

  function openRental(match: EventRentalRecommendationItem) {
    const marketplace = connectedMarketplace;
    if (!api || !marketplace || !selected || !match.currentVersion || !account.emailVerified ||
      recommendations?.run.briefId !== selected.id || recommendations.run.briefRevision !== selected.revision) return;
    const brief = selected;
    void perform('rental', async signal => {
      const latest = await api.get(brief.id, signal);
      if (latest.revision !== brief.revision) {
        throw new ApiError(409, 'REVISION_CONFLICT', 'Reload the event brief before opening this rental.');
      }
      const listing = await marketplace.rental(match.listingId, match.version, signal);
      if (listing.rental?.kind !== match.kind || listing.priceMinor * match.quantity !== match.priceMinor) {
        throw new ApiError(409, 'LISTING_VERSION_CHANGED', 'The listing changed. Find updated recommendations.');
      }
      return listing;
    }, listing => setBooking({ listing, version: match.version, rentalQuantity: match.quantity }));
  }

  if (!api) return <div className="mg-page"><Notice error>Event briefs are unavailable. Check the StageLink connection.</Notice></div>;
  return <div className="mg-page">
    <div className="sl-intro"><div><h1>Event briefs</h1></div></div>
    <Notice>{notice}</Notice>
    {issue && !editor && <div className="mg-actions">
      <Notice error>{issue.message}</Notice>
      {issue.conflict && selected && !editor && <button type="button" className="btn-ghost" disabled={busy !== null}
        onClick={() => openBrief(selected.id)}>Reload latest brief</button>}
    </div>}
    <div className="mg-review-layout">
      <Panel title="Your briefs" action={<button type="button" ref={newButton} className="btn-primary" disabled={busy !== null}
        onClick={() => requestDashboardNavigation(() => editBrief(null))}>New brief</button>}>
        {busy === 'list' && <p role="status">Loading event briefs…</p>}
        {page?.items.length === 0 && <Empty title="No event briefs yet." />}
        <div className="mg-case-list">{page?.items.map(brief => <button type="button" key={brief.id} disabled={busy !== null}
          className={selected?.id === brief.id && !editor ? 'selected' : ''} aria-pressed={selected?.id === brief.id && !editor}
          onClick={() => requestDashboardNavigation(() => openBrief(brief.id))}>
          <h3 className="break-words">{brief.title}</h3>
          <p>{formatDate(brief.eventDate)} · {brief.city}</p><small>{formatBudget(brief.budgetMinor)}</small>
        </button>)}</div>
        <div className="mg-actions">
          {page?.nextCursor && <button type="button" className="btn-ghost" disabled={busy !== null}
            onClick={() => load(page.nextCursor!)}>Load more briefs</button>}
          <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => load()}>Refresh briefs</button>
        </div>
      </Panel>
      {editor ? <BriefEditor key={editor.target?.id ?? 'new'} form={editor.form} busy={busy !== null} revision={editor.target?.revision} error={issue?.message}
        dirty={dirty} setForm={form => setEditor({ ...editor, form })} onSave={save}
        onCancel={() => requestDashboardNavigation(() => {
          setEditor(null); setIssue(null);
          if (!selected) newButton.current?.focus();
        })} onReload={issue?.conflict && editor.target ? () => requestDashboardNavigation(() => openBrief(editor.target!.id, true)) : undefined}
      /> : selected ? <Panel className="mg-case-detail">
        <h2 tabIndex={-1} ref={detailHeading} className="break-words">{selected.title}</h2>
        <p>{formatDate(selected.eventDate)}{selected.eventTime ? ' · ' + selected.eventTime + ' Sri Lanka time' : ''} · {selected.city} · {formatBudget(selected.budgetMinor)}</p>
        {selected.eventType && <p className="break-words">{selected.eventType}</p>}
        <p>{selected.description}</p>
        {selected.location && <p>Location preference · {selected.location.radiusKm} km from {selected.location.latitude}, {selected.location.longitude}.</p>}
        {!!selected.requirements.length && <>
          <h3>Requirements</h3>
          <ul>{selected.requirements.map((item, index) => <li key={index}>{categories[item.category]} · {item.quantity} · {item.description}</li>)}</ul>
        </>}
        <div className="mg-actions">
          <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => editBrief(selected)}>Edit brief</button>
          <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => setDeleteTarget(selected)}>Delete brief</button>
        </div>
        <h3>Artist recommendations</h3>
        <p>Rank published artist listings using your event date, budget, location, genres and reviews.</p>
        <form onSubmit={recommend}>
          <label className="mg-field">Preferred genres (optional)<input value={genres} maxLength={420} disabled={busy !== null}
            placeholder="Jazz, acoustic" onChange={event => { setGenres(event.target.value); resetRecommendations(); }} /></label>
          {account.emailVerified && semanticProvider && <div className="my-3">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 shrink-0 accent-violet-500" checked={confirmedProvider !== null}
                disabled={busy !== null} aria-describedby={disclosureId}
                onChange={event => {
                  setSemanticConsent(event.target.checked
                    ? { briefId: selected.id, revision: selected.revision, provider: semanticProvider } : null);
                  setNotice('');
                }} />
              Use AI to rank artists (optional)
            </label>
            <p id={disclosureId}>If you check this box and request recommendations, StageLink may send only this brief’s title and
              description to {providerNames[semanticProvider]} to rank artist listings.</p>
          </div>}
          {!account.emailVerified && <p>Verify your email to request recommendations.</p>}
          <button type="submit" className="btn-primary" disabled={busy !== null || !account.emailVerified}>
            {hasEquipment ? busy === 'recommend' ? 'Finding matches…' : 'Find matches'
              : busy === 'recommend' ? 'Finding artists…' : 'Find artists'}
          </button>
        </form>
        {recommendations && <div className="mg-case-list">
          {recommendations.run.items.map(match => <MatchedListing key={match.gigId} match={match}
            listing={recommendations.listings.get(match.gigId)} onBook={listing => setBooking({ listing, version: match.version })} />)}
        </div>}
        {hasEquipment && recommendations?.run.rentalItems && <section aria-label="Rental recommendations">
          <h3>Rental recommendations</h3>
          {recommendations.run.rentalItems.length ? <>
            <p>One-day estimates exclude security deposits. Check exact times and stock before requesting a booking.</p>
            {busy === 'rental' && <p role="status">Checking the rental listing…</p>}
            <div className="mg-case-list">{recommendations.run.rentalItems.map(match => <MatchedRental key={match.listingId}
              match={match} disabled={busy !== null || !account.emailVerified || !connectedMarketplace} onBook={() => openRental(match)} />)}</div>
          </> : <p>No equipment or packages matched the requirements, date and budget.</p>}
        </section>}
      </Panel> : <Panel><Empty title="Select a brief or create one." /></Panel>}
    </div>
    {deleteTarget && <ConfirmDialog title="Delete this event brief?" confirm="Delete brief" onClose={() => setDeleteTarget(null)}
      onConfirm={() => remove(deleteTarget)}>Delete “{deleteTarget.title}” and its recommendation history.</ConfirmDialog>}
    {booking && <ConnectedBookingRequest key={booking.listing.targetId + ':' + booking.version}
      item={booking.listing} expectedGigVersion={booking.listing.kind === 'gig' ? booking.version : undefined}
      initialRentalQuantity={booking.rentalQuantity} attempts={bookingAttempts.current}
      onClose={() => setBooking(null)} onViewBookings={() => { setBooking(null); onViewBookings(); }} />}
    {guard}
  </div>;
}
