import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { ApiError } from '../lib/apiTransport';
import { parseQuotePrice } from '../lib/connectedBookingConversation';
import {
  connectedRentals, rentalCategories, rentalKinds, rentalStatuses, type RentalDeposit, type RentalDetails,
  type RentalKind, type RentalListing, type RentalSpecs,
} from '../lib/connectedRentals';
import { equipmentErrors, specFields } from '../lib/equipmentSpecs';
import ConfirmDialog from './ConfirmDialog';
import ConnectedEquipmentReference from './ConnectedEquipmentReference';
import ConnectedInventoryUnits from './ConnectedInventoryUnits';
import ListingPhotosPicker from './ListingPhotosPicker';
import { BackButton, Badge, Empty, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';

const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const money = (minor: number) => currency.format(minor / 100);
const decimal = (minor: number | null | undefined) => minor == null ? '' : (minor / 100).toFixed(2);
const failure = (issue: unknown) => issue instanceof ApiError && issue.status > 0
  ? issue.message : issue instanceof Error && !(issue instanceof ApiError) ? issue.message : 'StageLink could not complete this request. Refresh to check the saved listing.';
type Form = Pick<RentalDetails, 'title' | 'description' | 'category' | 'specs'> & {
  daily: string; hourly: string; weekly: string; stock: string; guests: string;
  bundle: Record<string, string>;
};
type PolicyForm = { mode: RentalDeposit['mode']; value: string; terms: string };

function fields(record: RentalListing | null): Form {
  return {
    title: record?.title ?? '', description: record?.description ?? '', category: record?.category ?? 'Sound',
    daily: decimal(record?.dailyRateMinor), hourly: decimal(record?.hourlyRateMinor), weekly: decimal(record?.weeklyRateMinor),
    stock: String(record?.stockQuantity ?? 0), guests: record?.venueCapacity ? String(record.venueCapacity) : '',
    specs: record?.specs ?? {}, bundle: Object.fromEntries(record?.bundleItems.map(item => [item.listingId, String(item.quantity)]) ?? []),
  };
}

function policyFields(policy?: RentalDeposit): PolicyForm {
  if (!policy || policy.mode === 'none') return { mode: 'none', value: '', terms: '' };
  return { mode: policy.mode, value: decimal(policy.mode === 'fixed' ? policy.amountMinor : policy.basisPoints), terms: policy.terms };
}

function positiveMinor(value: string) {
  const minor = parseQuotePrice(value);
  if (minor === null || minor <= 0) throw Error('Enter a positive LKR rate with up to two decimal places.');
  return minor;
}
function quantity(value: string, min: number, label: string) {
  const units = Number(value);
  if (!/^\d+$/.test(value) || !Number.isInteger(units) || units < min || units > 100_000) {
    throw Error('Enter a whole ' + label + ' from ' + min + ' to 100,000.');
  }
  return units;
}

function listingDetails(kind: RentalKind, form: Form): RentalDetails {
  const title = form.title.trim(), description = form.description.trim();
  if (!title || !description) throw Error('Enter a listing name and description.');
  const invalidSpec = Object.values(equipmentErrors(form.specs))[0];
  if (invalidSpec) throw Error(invalidSpec);
  const bundleItems = Object.entries(form.bundle).map(([listingId, count]) => ({ listingId, quantity: quantity(count, 1, 'quantity') }));
  if (kind === 'bundle' && (!bundleItems.length || bundleItems.length > 12)) throw Error('Select 1 to 12 equipment listings for the bundle.');
  return {
    title, description, category: form.category,
    dailyRateMinor: positiveMinor(form.daily), hourlyRateMinor: form.hourly.trim() ? positiveMinor(form.hourly) : null,
    weeklyRateMinor: form.weekly.trim() ? positiveMinor(form.weekly) : null,
    stockQuantity: kind === 'equipment' ? quantity(form.stock, 0, 'stock quantity') : kind === 'venue' ? 1 : 0,
    venueCapacity: kind === 'venue' ? quantity(form.guests, 1, 'guest capacity') : null,
    bundleItems: kind === 'bundle' ? bundleItems : [], specs: form.specs,
  };
}

function policyValue(form: PolicyForm): RentalDeposit {
  if (form.mode === 'none') return { mode: 'none', currency: 'LKR' };
  const value = parseQuotePrice(form.value);
  const terms = form.terms.trim();
  if (terms.length < 20 || terms.length > 1000) throw Error('Enter refundable deposit terms between 20 and 1,000 characters.');
  if (form.mode === 'fixed' && value) return { mode: 'fixed', currency: 'LKR', amountMinor: value, terms };
  if (form.mode === 'percentage' && value && value <= 10_000) return {
    mode: 'percentage', currency: 'LKR', basis: 'rental_subtotal', basisPoints: value, terms,
  };
  throw Error(form.mode === 'percentage' ? 'Enter a deposit from 0.01% to 100%.' : 'Enter a positive LKR deposit with up to two decimal places.');
}

function RentalEditor({ initial, inventory, verified, onChange, onClose }: {
  initial: RentalListing | null; inventory: RentalListing[]; verified: boolean;
  onChange: (listing: RentalListing) => void; onClose: () => void;
}) {
  const [manageUnits, setManageUnits] = useState(false);
  const api = connectedRentals;
  const [record, setRecord] = useState(initial);
  const [kind, setKind] = useState<RentalKind>(initial?.kind ?? 'equipment');
  const [form, setForm] = useState(() => fields(initial));
  const [photoItemIds, setPhotoItemIds] = useState(initial?.photoItemIds ?? []);
  const [deposit, setDeposit] = useState(() => policyFields(initial?.depositPolicy));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmArchive, setConfirmArchive] = useState(false);
  const active = useRef<AbortController | null>(null);
  const referenceId = useId();
  const photosChanged = photoItemIds.join(',') !== (record?.photoItemIds ?? []).join(',');
  const detailsDirty = JSON.stringify(form) !== JSON.stringify(fields(record)) || photosChanged || (!record && kind !== 'equipment');
  const policyDirty = JSON.stringify(deposit) !== JSON.stringify(policyFields(record?.depositPolicy));
  const dirty = detailsDirty || policyDirty;
  const guard = useDraftGuard(dirty, 'Your latest edits are unsaved. Return to save them or discard them to leave the listing.');
  useEffect(() => () => active.current?.abort(), []);

  function change<K extends keyof Form>(key: K, value: Form[K]) {
    setForm(current => ({ ...current, [key]: value }));
    setError('');
  }

  async function write(action: (signal: AbortSignal) => Promise<RentalListing>, receive: (listing: RentalListing) => void) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await action(controller.signal);
      if (controller.signal.aborted) return;
      setRecord(result);
      onChange(result);
      receive(result);
    } catch (issue) {
      if (!controller.signal.aborted) setError(failure(issue));
    } finally {
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api) return;
    let value: RentalDetails;
    try { value = { ...listingDetails(kind, form), ...(photosChanged ? { photoItemIds } : {}) }; }
    catch (issue) { setError(failure(issue)); return; }
    void write(signal => record ? api.save(record, value, signal) : api.create(kind, value, signal), result => {
      setForm(fields(result));
      setPhotoItemIds(result.photoItemIds);
      setNotice(record ? 'Listing draft updated.' : 'Listing draft saved.');
    });
  }

  function saveDeposit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!api || !record) return;
    let value: RentalDeposit;
    try { value = policyValue(deposit); }
    catch (issue) { setError(failure(issue)); return; }
    void write(signal => api.setDeposit(record, value, signal), result => {
      setDeposit(policyFields(result.depositPolicy));
      setNotice('Refundable deposit policy saved to the draft.');
    });
  }

  function transition(action: 'publish' | 'pause' | 'archive') {
    if (!api || !record || dirty) return;
    setConfirmArchive(false);
    void write(signal => api.transition(record, action, signal), () => {
      if (action === 'archive') onClose();
      else setNotice(action === 'publish' ? 'Current listing draft published.' : 'Listing paused.');
    });
  }

  const eligible = inventory.filter(row => row.kind === 'equipment' && row.status === 'published');
  const unavailable = Object.keys(form.bundle).filter(id => !eligible.some(row => row.id === id));
  const setBundle = (id: string, count: string | null) => {
    const selected = { ...form.bundle };
    if (count === null) delete selected[id];
    else selected[id] = count;
    change('bundle', selected);
  };
  const hasNewDraft = record?.status === 'published' && record.version !== record.publishedVersion;

  return <div className="mg-page">
    <BackButton onClick={() => requestDashboardNavigation(onClose)}>Back to inventory</BackButton>
    <header className="sl-intro"><div><h1>{record ? 'Edit rental listing' : 'New rental listing'}</h1>
      {record && <p>{rentalStatuses[record.status]}{hasNewDraft ? ' · Unpublished draft changes' : ''}</p>}</div></header>
    <Notice error>{error}</Notice><Notice>{notice}</Notice>
    <Panel title="Listing details">
      <form aria-label="Rental listing details" onSubmit={save}>
        <fieldset disabled={busy} className="grid gap-4">
          {!record && <label className="mg-field">Listing type<select value={kind} onChange={event => {
            setKind(event.target.value as RentalKind); change('bundle', {}); change('specs', {});
          }}>
            {Object.entries(rentalKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
          <label className="mg-field">Listing name<input required value={form.title} maxLength={120}
            onChange={event => change('title', event.target.value)} /></label>
          <label className="mg-field">Category<select value={form.category} onChange={event => change('category', event.target.value as Form['category'])}>
            {rentalCategories.map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="mg-field">Description<textarea value={form.description} rows={4} maxLength={2000} required
            onChange={event => change('description', event.target.value)} /></label>
          <div className="mg-fields">
            {([['daily', 'Daily rate (LKR)'], ['hourly', 'Hourly rate (LKR, optional)'], ['weekly', 'Weekly rate (LKR, optional)']] as const).map(([key, label]) =>
              <label className="mg-field" key={key}>{label}<input value={form[key]} inputMode="decimal" maxLength={10} required={key === 'daily'}
                onChange={event => change(key, event.target.value)} /></label>)}
          </div>
          {kind === 'equipment' && <>
            <label className="mg-field">Stock quantity<input type="number" value={form.stock} min={0} max={100_000} required
              onChange={event => change('stock', event.target.value)} /></label>
            <ConnectedEquipmentReference key={referenceId} title={form.title} specs={form.specs} verified={verified} disabled={busy}
              onApply={updated => change('specs', updated)} />
            <fieldset className="sl-conversation-form"><legend>Specifications and inclusions</legend>
              {specFields.map(([key, label]) => <label className="mg-field" key={key}>{label}
                {key === 'packageInclusions' ? <textarea rows={3} value={form.specs[key] ?? ''} maxLength={1000}
                  onChange={event => change('specs', { ...form.specs, [key]: event.target.value })} />
                  : <input value={form.specs[key] ?? ''} maxLength={key === 'specFrequency' ? 120 : 16}
                    inputMode={key === 'specFrequency' ? 'text' : 'decimal'}
                    onChange={event => change('specs', { ...form.specs, [key]: event.target.value })} />}
              </label>)}
            </fieldset>
          </>}
          {kind === 'venue' && <label className="mg-field">Guest capacity<input type="number" value={form.guests} min={1} max={100_000} required
            onChange={event => change('guests', event.target.value)} /></label>}
          {kind === 'bundle' && <fieldset className="sl-conversation-form"><legend>Equipment in this bundle</legend>
            {!eligible.length && <p>Publish equipment from your inventory before creating a bundle.</p>}
            {eligible.map(item => <div className="mg-actions" key={item.id}>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.bundle[item.id] !== undefined}
                onChange={event => setBundle(item.id, event.target.checked ? '1' : null)} />{item.title}</label>
              {form.bundle[item.id] !== undefined && <label className="mg-field">Quantity for {item.title}
                <input type="number" min={1} max={100_000} value={form.bundle[item.id]} required onChange={event => setBundle(item.id, event.target.value)} /></label>}
            </div>)}
            {unavailable.map(id => <div className="mg-actions" key={id}>
              <p>{record?.bundleItems.find(item => item.listingId === id)?.title ?? 'Equipment item'} is no longer published.</p>
              <button type="button" className="btn-ghost" onClick={() => setBundle(id, null)}>Remove unavailable item</button>
            </div>)}
          </fieldset>}
          <ListingPhotosPicker ids={photoItemIds} kind="renter" onChange={ids => { setPhotoItemIds(ids); setError(''); }} />
          <button className="btn-primary justify-self-start" type="submit" disabled={Boolean(record && !detailsDirty)}>{record ? 'Save draft changes' : 'Save listing draft'}</button>
        </fieldset>
      </form>
    </Panel>
    {record?.kind === 'equipment' && record.status !== 'archived' && <Panel title="Serial-number inventory" action={
      <button className="btn-ghost" type="button" aria-expanded={manageUnits} disabled={busy}
        onClick={() => setManageUnits(current => !current)}>{manageUnits ? 'Hide serial numbers' : 'Manage serial numbers'}</button>
    }>
      {manageUnits ? <ConnectedInventoryUnits key={record.id} listingId={record.id} published={record.status === 'published'} disabled={busy} />
        : <p className="mg-muted">Register physical units and review their custody, return, and maintenance history.</p>}
    </Panel>}
    <Panel title="Refundable security deposit">
      {record ? <form aria-label="Security deposit policy" onSubmit={saveDeposit}>
        <fieldset disabled={busy} className="grid gap-4">
          <label className="mg-field">Deposit type<select value={deposit.mode} onChange={event => {
            setDeposit(current => ({ mode: event.target.value as PolicyForm['mode'], value: '', terms: current.terms })); setError('');
          }}><option value="none">No deposit</option><option value="fixed">Fixed amount</option><option value="percentage">Percentage of rental subtotal</option></select></label>
          {deposit.mode !== 'none' && <>
            <label className="mg-field">{deposit.mode === 'fixed' ? 'Refundable amount (LKR)' : 'Refundable percentage (%)'}
              <input inputMode="decimal" required maxLength={10} value={deposit.value}
                onChange={event => setDeposit(current => ({ ...current, value: event.target.value }))} /></label>
            <label className="mg-field">Refund terms<textarea rows={3} value={deposit.terms} minLength={20} maxLength={1000} required
              onChange={event => setDeposit(current => ({ ...current, terms: event.target.value }))} /></label>
          </>}
          <button className="btn-primary justify-self-start" type="submit" disabled={!policyDirty}>Save deposit policy</button>
        </fieldset>
      </form> : <p>Save the listing draft to configure its deposit.</p>}
    </Panel>
    {record && <Panel title="Catalog visibility">
      <div className="mg-actions">
        {(record.status !== 'published' || hasNewDraft) && <button className="btn-primary" type="button"
          disabled={busy || dirty || !verified} onClick={() => transition('publish')}>Publish draft</button>}
        {record.status === 'published' && <button className="btn-ghost" type="button" disabled={busy || dirty}
          onClick={() => transition('pause')}>Pause listing</button>}
        <button className="btn-ghost" type="button" disabled={busy || dirty} onClick={() => setConfirmArchive(true)}>Archive listing</button>
      </div>
      {dirty && <p className="mg-muted">Save your draft changes to update catalog visibility.</p>}
      {!verified && <p className="mg-muted">Verify your email before publishing to the catalog.</p>}
    </Panel>}
    {confirmArchive && <ConfirmDialog title="Archive this listing?" confirm="Archive listing" onClose={() => setConfirmArchive(false)}
      onConfirm={() => transition('archive')}>The listing will leave your active inventory. Published bundles using this equipment may be paused.</ConfirmDialog>}
    {guard}
  </div>;
}

export default function ConnectedRentalListings({ initiallyNew = false }: { initiallyNew?: boolean }) {
  const { account } = useBackendAccount();
  const [inventory, setInventory] = useState<RentalListing[] | null>(null);
  const [editor, setEditor] = useState<RentalListing | 'new' | null>(initiallyNew ? 'new' : null);
  const [filter, setFilter] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const catalogRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!connectedRentals) return;
    const controller = new AbortController();
    catalogRequest.current = controller;
    setError('');
    connectedRentals.list(controller.signal).then(rows => {
      if (!controller.signal.aborted) setInventory(rows);
    }).catch(issue => { if (!controller.signal.aborted) setError(failure(issue)); });
    return () => controller.abort();
  }, [attempt]);

  const close = () => { setEditor(null); setAttempt(current => current + 1); };
  if (editor) return <RentalEditor key={editor === 'new' ? 'new' : editor.id}
    initial={editor === 'new' ? null : editor} inventory={inventory ?? []} verified={Boolean(account?.emailVerified)}
    onClose={close} onChange={listing => {
      catalogRequest.current?.abort();
      setInventory(current => [
        ...(listing.status === 'archived' ? [] : [listing]), ...(current ?? []).filter(row => row.id !== listing.id),
      ]);
    }} />;

  const rows = inventory?.filter(row => !filter || row.status === filter);
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Rental inventory</h1>
      <p>Manage equipment, venues, and bundles in your StageLink storefront.</p></div>
      <button className="btn-primary" type="button" onClick={() => setEditor('new')}><Plus size={16} /> Add rental listing</button></header>
    <Panel title="Your listings">
      <div className="mg-actions">
        <label className="mg-field">Listing status<select value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="">All active listings</option><option value="draft">Draft</option>
          <option value="published">Published</option><option value="paused">Paused</option></select></label>
        <button className="btn-ghost" type="button" onClick={() => setAttempt(current => current + 1)}>Refresh inventory</button>
      </div>
      <Notice error>{error}</Notice>
      {!inventory && !error && <p role="status">Loading your rental inventory…</p>}
      {rows?.length === 0 && <Empty title="No listings match this view" />}
      {rows?.map(listing => <article className="mg-suggestion" key={listing.id}>
        <div className="sl-payment-heading"><h3>{listing.title}</h3><Badge value={listing.status === 'published' ? 'live' : listing.status}>
          {rentalStatuses[listing.status]}</Badge></div>
        <p>{rentalKinds[listing.kind]} · {listing.category} · {money(listing.dailyRateMinor)} / day</p>
        {listing.kind === 'equipment' && <p>{listing.stockQuantity} units in this draft</p>}
        {listing.status === 'published' && listing.version !== listing.publishedVersion && <p>Unpublished draft changes</p>}
        <button className="btn-ghost" type="button" aria-label={'Edit ' + listing.title} onClick={() => setEditor(listing)}>Edit listing</button>
      </article>)}
    </Panel>
  </div>;
}
