import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import type { ApiAccount } from '../lib/apiSession';
import { ApiError } from '../lib/apiTransport';
import { parseQuotePrice } from '../lib/connectedBookingConversation';
import {
  connectedArtistGigs, gigTierIds, gigTierLabels, type ArtistGig, type GigAction, type GigInput, type GigTier,
} from '../lib/connectedArtistGigs';
import ConfirmDialog from './ConfirmDialog';
import ConnectedArtistWriting from './ConnectedArtistWriting';
import ListingPhotosPicker from './ListingPhotosPicker';
import { BackButton, Badge, Empty, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';

const lkr = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const statuses = { draft: 'Draft', published: 'Published', paused: 'Paused', archived: 'Archived' };
const decimal = (minor?: number | null) => minor == null ? '' : (minor / 100).toFixed(2);
const failure = (issue: unknown) => issue instanceof ApiError && issue.status === 0
  ? 'StageLink could not confirm the result. Refresh your gigs to check the latest saved version.' :
  issue instanceof Error ? issue.message : 'StageLink could not complete this request.';

function readGig(data: FormData): GigInput {
  const read = (key: string) => String(data.get(key) ?? '').trim();
  const rate = (key: string, label: string, min: number) => {
    const amount = parseQuotePrice(read(key));
    if (amount === null || amount < min) throw Error(`${label} must be between LKR ${(min / 100).toFixed(2)} and LKR 1,000,000.`);
    return amount;
  };
  const title = read('title'), description = read('description');
  if (!title || !description) throw Error('Enter a title and description.');
  const priceMinor = rate('price', 'Starting price', 1);
  const packages = data.has('packages') ? gigTierIds.map((id): GigTier => {
    const label = gigTierLabels[id];
    const text = (field: string, name: string) => {
      const value = read(id + '-' + field);
      if (value.length < 3) throw Error(`${label} ${name} needs at least three characters.`);
      return value;
    };
    const pricing = read(id + '-pricing') === 'custom' ? 'custom' : 'fixed';
    const durationMinutes = Number(read(id + '-duration'));
    const performers = Number(read(id + '-performers'));
    if (!Number.isInteger(durationMinutes) || durationMinutes < 30 || durationMinutes > 720 || durationMinutes % 15) {
      throw Error(label + ' duration must be 30 to 720 minutes in 15-minute steps.');
    }
    if (!Number.isInteger(performers) || performers < 1 || performers > 50) throw Error(label + ' needs between 1 and 50 performers.');
    const basePriceMinor = pricing === 'fixed' ? rate(id + '-price', label + ' base price', 100) : null;
    const addons = data.getAll(id + '-addon-id').map(raw => {
      const addonId = String(raw);
      return { id: addonId, title: text(addonId + '-title', 'add-on title'), priceMinor: rate(id + '-' + addonId + '-price', label + ' add-on', 100) };
    });
    if ((basePriceMinor ?? 0) + addons.reduce((sum, addon) => sum + addon.priceMinor, 0) > 100_000_000) {
      throw Error(label + ' total with add-ons must be LKR 1,000,000 or less.');
    }
    return { id, title: text('title', 'title'), durationMinutes, performers, pricing, basePriceMinor,
      included: text('included', 'inclusions'), excluded: text('excluded', 'exclusions'), addons };
  }) : [];
  return { title, description, priceMinor, packages };
}

function TierFields({ id, initial, onEdit }: { id: GigTier['id']; initial?: GigTier; onEdit: () => void }) {
  const [pricing, setPricing] = useState(initial?.pricing ?? 'fixed');
  const [addons, setAddons] = useState(initial?.addons ?? []);
  const name = (field: string) => id + '-' + field;
  return <fieldset className="mg-suggestion min-w-0">
    <legend>{gigTierLabels[id]} tier</legend>
    <div className="mg-fields">
      <label className="mg-field">Package title<input name={name('title')} required minLength={3} maxLength={60} defaultValue={initial?.title ?? gigTierLabels[id]} /></label>
      <label className="mg-field">Duration in minutes<input type="number" name={name('duration')} min={30} max={720} step={15} required defaultValue={initial?.durationMinutes} /></label>
      <label className="mg-field">Performers<input type="number" name={name('performers')} min={1} max={50} required defaultValue={initial?.performers} /></label>
      {id === 'vip' && <label className="mg-field">VIP pricing<select name={name('pricing')} value={pricing} onChange={event => setPricing(event.target.value as GigTier['pricing'])}>
        <option value="fixed">Fixed price</option><option value="custom">Custom quotation</option>
      </select></label>}
    </div>
    <div className="mg-fields">
      <label className="mg-field">Included<textarea name={name('included')} rows={2} required minLength={3} maxLength={350} defaultValue={initial?.included} /></label>
      <label className="mg-field">Excluded<textarea name={name('excluded')} rows={2} required minLength={3} maxLength={250} defaultValue={initial?.excluded} /></label>
    </div>
    <fieldset className="m-0 min-w-0 border-0 p-0" hidden={pricing === 'custom'} disabled={pricing === 'custom'}>
      <label className="mg-field">Base price (LKR)<input name={name('price')} inputMode="decimal" maxLength={10} required defaultValue={decimal(initial?.basePriceMinor)} /></label>
      {addons.map((addon, index) => <fieldset key={addon.id} className="mb-3 min-w-0">
        <legend>Add-on {index + 1}</legend>
        <input type="hidden" name={name('addon-id')} value={addon.id} />
        <div className="mg-fields">
          <label className="mg-field">Add-on title<input name={name(addon.id + '-title')} required minLength={3} maxLength={60} defaultValue={addon.title} /></label>
          <label className="mg-field">Add-on price (LKR)<input name={name(addon.id + '-price')} inputMode="decimal" maxLength={10} required defaultValue={decimal(addon.priceMinor || null)} /></label>
        </div>
        <button type="button" className="mg-text-link" onClick={() => { setAddons(current => current.filter(item => item.id !== addon.id)); onEdit(); }}>Remove add-on {index + 1}</button>
      </fieldset>)}
      <button type="button" className="btn-ghost" disabled={addons.length >= 3} onClick={() => {
        setAddons(current => [...current, { id: crypto.randomUUID().replace(/-/g, '').slice(0, 24), title: '', priceMinor: 0 }]);
        onEdit();
      }}><Plus size={16} /> Add {gigTierLabels[id]} add-on</button>
    </fieldset>
  </fieldset>;
}

function GigEditor({ initial, account, onBack, onOpenArtistProfile }: {
  initial: ArtistGig | null; account: ApiAccount; onBack: () => void; onOpenArtistProfile: () => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [title, setTitle] = useState(initial?.title ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [withPackages, setWithPackages] = useState(Boolean(initial?.packages.length));
  const [photoItemIds, setPhotoItemIds] = useState(initial?.photoItemIds ?? []);
  const [dirty, setDirty] = useState(false);
  const [operation, setOperation] = useState<'save' | GigAction | null>(null);
  const [error, setError] = useState<{ message: string; needsArtistProfile?: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [askArchive, setAskArchive] = useState(false);
  const active = useRef<AbortController | null>(null);
  const guard = useDraftGuard(dirty, 'Save your changes to this gig before leaving, or discard them here.');
  const unpublished = saved?.status === 'published' && saved.version !== saved.publishedVersion;
  const publishAction = saved?.status === 'paused' ? 'Publish again' : unpublished ? 'Publish latest draft' : 'Publish gig';

  useEffect(() => () => { active.current?.abort(); }, []);

  function markDirty() { setDirty(true); setNotice(''); }
  async function write(command: { action: 'save'; input: GigInput } | { action: GigAction; gig: ArtistGig }) {
    if (!connectedArtistGigs || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setOperation(command.action);
    setError(null);
    setNotice('');
    try {
      const result = command.action === 'save'
        ? await connectedArtistGigs.save(account.id, command.input, saved, controller.signal)
        : await connectedArtistGigs.transition(account.id, command.gig, command.action, controller.signal);
      if (controller.signal.aborted) return;
      if (result.status === 'archived') { onBack(); return; }
      setSaved(result);
      setTitle(result.title);
      setDescription(result.description);
      setPhotoItemIds(result.photoItemIds);
      setDirty(false);
      setNotice({ save: 'Gig draft saved to your account.', publish: 'Your gig is published.', pause: 'Your gig is paused.', archive: '' }[command.action]);
    } catch (issue) {
      if (!controller.signal.aborted) setError({
        message: failure(issue),
        needsArtistProfile: issue instanceof ApiError && issue.code === 'ARTIST_PROFILE_NOT_APPROVED',
      });
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setOperation(null);
    }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || active.current) return;
    try {
      const photosChanged = photoItemIds.join(',') !== (saved?.photoItemIds ?? []).join(',');
      void write({ action: 'save', input: {
        ...readGig(new FormData(event.currentTarget)), ...(photosChanged ? { photoItemIds } : {}),
      } });
    }
    catch (issue) { setError({ message: failure(issue) }); }
  }
  function transition(action: GigAction) {
    setAskArchive(false);
    if (saved && !dirty) void write({ action, gig: saved });
  }

  return <div className="mg-page" aria-busy={operation !== null}>
    <BackButton onClick={() => { if (!active.current) requestDashboardNavigation(onBack); }}>My gigs</BackButton>
    <header className="sl-intro"><div><h1>{saved ? 'Edit gig' : 'Create a gig'}</h1><p>Save the performance, set your rates, and publish when you are ready.</p></div>
      {saved && <Badge value={saved.status === 'published' ? 'live' : saved.status}>{statuses[saved.status]}</Badge>}</header>
    <ConnectedArtistWriting kind="gig" artistName={account.displayName} verified={account.emailVerified} disabled={operation !== null}
      onApply={suggestion => { if ('title' in suggestion) { setTitle(suggestion.title); setDescription(suggestion.description); markDirty(); } }} />
    <Panel title="Gig draft">
      <Notice>{unpublished && 'Your published gig shows the previous version until you publish these changes.'}</Notice>
      <Notice error>{error && !error.needsArtistProfile ? error.message : null}</Notice>
      <Notice>{notice}</Notice>
      <form onSubmit={save} onChange={markDirty}>
        <fieldset disabled={operation !== null} className="m-0 min-w-0 border-0 p-0">
          <label className="mg-field">Gig title<input name="title" required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label className="mg-field">Gig description<textarea name="description" rows={4} required maxLength={2000} value={description} onChange={event => setDescription(event.target.value)} /></label>
          <label className="mg-field">Starting price (LKR)<input name="price" inputMode="decimal" required maxLength={10} defaultValue={decimal(initial?.priceMinor)} /></label>
          <ListingPhotosPicker ids={photoItemIds} kind="artist" onChange={ids => { setPhotoItemIds(ids); markDirty(); }} />
          <label className="flex items-center gap-2 py-3"><input type="checkbox" name="packages" checked={withPackages} onChange={event => setWithPackages(event.target.checked)} /> Offer Standard, Deluxe and VIP packages</label>
          <fieldset className="m-0 min-w-0 border-0 p-0" hidden={!withPackages} disabled={!withPackages}>
            {gigTierIds.map(id => <TierFields key={id} id={id} initial={initial?.packages.find(tier => tier.id === id)} onEdit={markDirty} />)}
          </fieldset>
        </fieldset>
        <button type="submit" className="btn-primary" disabled={!dirty || operation !== null}>{operation === 'save' ? 'Saving…' : 'Save gig draft'}</button>
      </form>
    </Panel>
    {saved && <Panel title="Catalog visibility">
      {!account.emailVerified && <Notice>Verify your email before publishing.</Notice>}
      {error?.needsArtistProfile && <>
        <Notice error>{error.message} Save and submit your artist profile for admin review.</Notice>
        <button type="button" className="btn-ghost" disabled={operation !== null} onClick={onOpenArtistProfile}>Open artist profile</button>
      </>}
      {dirty && <p>Save your draft before changing its visibility.</p>}
      <div className="mg-actions">
        {(saved.status !== 'published' || unpublished) && <button className="btn-primary" disabled={dirty || operation !== null || !account.emailVerified}
          onClick={() => transition('publish')}>{operation === 'publish' ? 'Publishing…' : publishAction}</button>}
        {saved.status === 'published' && <button className="btn-ghost" disabled={dirty || operation !== null}
          onClick={() => transition('pause')}>{operation === 'pause' ? 'Pausing…' : 'Pause gig'}</button>}
        <button className="btn-ghost" disabled={dirty || operation !== null} onClick={() => setAskArchive(true)}>Archive gig</button>
      </div>
    </Panel>}
    {askArchive && <ConfirmDialog title="Archive this gig?" confirm="Archive gig" onClose={() => setAskArchive(false)} onConfirm={() => transition('archive')}>
      The gig will leave your active list and its public catalog page will close.
    </ConfirmDialog>}
    {guard}
  </div>;
}

export default function ConnectedArtistGigs({ account, initiallyNew, onOpenArtistProfile }: {
  account: ApiAccount; initiallyNew: boolean; onOpenArtistProfile: () => void;
}) {
  const [gigs, setGigs] = useState<ArtistGig[] | null>(null);
  const [editing, setEditing] = useState<ArtistGig | 'new' | null>(initiallyNew ? 'new' : null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    if (!connectedArtistGigs || editing) return;
    const controller = new AbortController();
    setError('');
    setLoading(true);
    connectedArtistGigs.list(account.id, controller.signal).then(rows => {
      if (!controller.signal.aborted) setGigs(rows);
    }).catch(issue => {
      if (!controller.signal.aborted) setError(failure(issue));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [account.id, attempt, editing]);

  if (editing) return <GigEditor key={editing === 'new' ? 'new' : editing.id} initial={editing === 'new' ? null : editing}
    account={account} onOpenArtistProfile={onOpenArtistProfile} onBack={() => { setGigs(null); setEditing(null); }} />;

  return <div className="mg-page" aria-busy={loading}>
    <header className="sl-intro"><div><h1>My gigs</h1><p>Manage the performances clients can discover and book.</p></div>
      <button className="btn-primary" type="button" onClick={() => setEditing('new')}><Plus size={16} /> Create a gig</button></header>
    <Panel title="Your gig listings">
      <button type="button" className="btn-ghost" disabled={loading} onClick={() => setAttempt(value => value + 1)}>Refresh gigs</button>
      <Notice error>{error}</Notice>
      {loading && <p role="status">Loading your gigs…</p>}
      {!loading && !error && gigs?.length === 0 && <Empty title="Your first gig starts here.">Create a gig to save your performance details and pricing.</Empty>}
      {gigs?.map(gig => <article className="mg-suggestion" key={gig.id}>
        <div className="sl-payment-heading"><h3>{gig.title}</h3><Badge value={gig.status === 'published' ? 'live' : gig.status}>{statuses[gig.status]}</Badge></div>
        <p>{lkr.format(gig.priceMinor / 100)} starting price{gig.packages.length ? ' · Standard, Deluxe and VIP' : ''}</p>
        {gig.status === 'published' && gig.version !== gig.publishedVersion && <p>Unpublished draft changes</p>}
        <button type="button" className="btn-ghost" aria-label={'Edit ' + gig.title} onClick={() => setEditing(gig)}>Edit gig</button>
      </article>)}
    </Panel>
  </div>;
}
