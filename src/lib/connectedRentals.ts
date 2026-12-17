import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { equipmentErrors, specFields, type SpecKey } from './equipmentSpecs.ts';

export const rentalCategories = ['Sound', 'Lighting', 'Instruments', 'Power', 'Stage', 'Other'] as const;
export const rentalKinds = { equipment: 'Equipment', venue: 'Venue', bundle: 'Equipment bundle' } as const;
export const rentalStatuses = { draft: 'Draft', published: 'Published', paused: 'Paused', archived: 'Archived' } as const;
export type RentalKind = keyof typeof rentalKinds;
export type RentalStatus = keyof typeof rentalStatuses;
export type RentalSpecs = Partial<Record<SpecKey, string>>;
export type RentalDeposit =
  | { mode: 'none'; currency: 'LKR' }
  | { mode: 'fixed'; currency: 'LKR'; amountMinor: number; terms: string }
  | { mode: 'percentage'; currency: 'LKR'; basis: 'rental_subtotal'; basisPoints: number; terms: string };
export type RentalDetails = {
  title: string;
  description: string;
  category: typeof rentalCategories[number];
  stockQuantity: number;
  dailyRateMinor: number;
  hourlyRateMinor: number | null;
  weeklyRateMinor: number | null;
  venueCapacity: number | null;
  specs: RentalSpecs;
  bundleItems: { listingId: string; quantity: number }[];
  photoItemIds?: string[];
};
export type RentalListing = Omit<RentalDetails, 'bundleItems'> & {
  id: string; kind: RentalKind; status: RentalStatus; revision: number; version: number; publishedVersion: number | null;
  bundleItems: { listingId: string; quantity: number; title: string; version: number }[];
  depositPolicy: RentalDeposit;
  photoItemIds: string[];
};

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const maxRevision = 2_147_483_647;
const maxRate = 100_000_000;
const rate = (value: unknown): value is number => integer(value, 1, maxRate);
const isText = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max && !value.includes('\0');
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected rental information.');
function named<T extends object>(options: T, value: unknown): value is Extract<keyof T, string> {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value);
}

function specs(value: unknown, sourced = false): RentalSpecs {
  const row = apiObject(value);
  const entries: [SpecKey, string][] = [];
  for (const [key, val] of Object.entries(row)) {
    const field = specFields.find(([name]) => name === key);
    if (!field || !isText(val, sourced ? 1 : 0, 1000) || (sourced && key === 'packageInclusions')) throw invalid();
    entries.push([field[0], val]);
  }
  const result = Object.fromEntries(entries) as RentalSpecs;
  if (Object.keys(equipmentErrors(result)).length) throw invalid();
  return result;
}

function deposit(value: unknown): RentalDeposit {
  const row = apiObject(value);
  if (row.currency !== 'LKR') throw invalid();
  if (row.mode === 'none') return { mode: 'none', currency: 'LKR' };
  if (!isText(row.terms, 20, 1000)) throw invalid();
  if (row.mode === 'fixed' && rate(row.amountMinor)) return { mode: 'fixed', currency: 'LKR', amountMinor: row.amountMinor, terms: row.terms };
  if (row.mode === 'percentage' && row.basis === 'rental_subtotal' && integer(row.basisPoints, 1, 10_000)) return {
    mode: 'percentage', currency: 'LKR', basis: 'rental_subtotal', basisPoints: row.basisPoints, terms: row.terms,
  };
  throw invalid();
}

function listing(value: unknown): RentalListing {
  const row = apiObject(value);
  const { photoItemIds = [] } = row;
  const category = rentalCategories.find(name => name === row.category);
  if (!isId(row.id) || !named(rentalKinds, row.kind) || !named(rentalStatuses, row.status) || row.currency !== 'LKR' ||
      !isText(row.title, 1, 120) || !isText(row.description, 1, 2000) || !category ||
      !integer(row.revision, 1, maxRevision) || !integer(row.version, 1, row.revision) ||
      (row.publishedVersion !== null && !integer(row.publishedVersion, 1, row.version)) ||
      !rate(row.dailyRateMinor) || (row.hourlyRateMinor !== null && !rate(row.hourlyRateMinor)) ||
      (row.weeklyRateMinor !== null && !rate(row.weeklyRateMinor)) || !integer(row.stockQuantity, 0, 100_000) ||
      (row.kind === 'venue' ? !integer(row.venueCapacity, 1, 100_000) : row.venueCapacity !== null) ||
      !Array.isArray(row.bundleItems) || row.bundleItems.length > 12 || (row.kind === 'bundle') !== (row.bundleItems.length > 0) ||
      !Array.isArray(photoItemIds) || photoItemIds.length > 5 || !photoItemIds.every(isId) ||
      new Set(photoItemIds).size !== photoItemIds.length) throw invalid();
  const bundleItems = row.bundleItems.map((value: unknown) => {
    const item = apiObject(value);
    if (!isId(item.listingId) || !isText(item.title, 1, 120) || !integer(item.version, 1, maxRevision) ||
        !integer(item.quantity, 1, 100_000)) throw invalid();
    return { listingId: item.listingId, title: item.title, version: item.version, quantity: item.quantity };
  });
  if (new Set(bundleItems.map(item => item.listingId)).size !== bundleItems.length) throw invalid();
  return {
    id: row.id, kind: row.kind, status: row.status, revision: row.revision, version: row.version, publishedVersion: row.publishedVersion,
    title: row.title, description: row.description, category, stockQuantity: row.stockQuantity, dailyRateMinor: row.dailyRateMinor,
    hourlyRateMinor: row.hourlyRateMinor, weeklyRateMinor: row.weeklyRateMinor, venueCapacity: row.venueCapacity as number | null,
    bundleItems, specs: specs(row.specs), depositPolicy: deposit(row.depositPolicy), photoItemIds,
  };
}

export type EquipmentReference = {
  id: string;
  match: 'matched' | 'unknown' | 'ambiguous' | 'withdrawn';
  manufacturer: string | null;
  model: string;
  specs: RentalSpecs;
  source: { id: string; url: string; title: string; locator: string | null } | null;
};

function reference(value: unknown): EquipmentReference {
  const row = apiObject(value);
  const suggestion = apiObject(row.suggestion);
  const { match, model, manufacturer } = suggestion;
  if (!isId(row.id) || row.kind !== 'equipment-specs' || row.status !== 'succeeded' ||
      !isText(model, 1, 120) || (manufacturer !== null && !isText(manufacturer, 1, 120)) ||
      (match !== 'matched' && match !== 'unknown' && match !== 'ambiguous' && match !== 'withdrawn')) throw invalid();
  const facts = specs(suggestion.specs, true);
  const hasFacts = Object.keys(facts).length > 0;
  const sourcedMatch = match === 'matched' || match === 'withdrawn';
  if (hasFacts !== (match === 'matched') || sourcedMatch !== (suggestion.source !== null)) throw invalid();
  const source = sourcedMatch ? apiObject(suggestion.source) : null;
  let citation: EquipmentReference['source'] = null;
  if (source) {
    if (!isId(source.id) || !isText(source.url, 1, 2048) || !isText(source.title, 1, 200) ||
        (source.locator !== null && !isText(source.locator, 1, 160))) throw invalid();
    let url: URL;
    try { url = new URL(source.url); }
    catch { throw invalid(); }
    if (url.protocol !== 'https:' || url.username || url.password) throw invalid();
    citation = { id: source.id, url: source.url, title: source.title, locator: source.locator };
  }
  return { id: row.id, match, model, manufacturer, specs: facts, source: citation };
}

type RentalTransition = 'publish' | 'pause' | 'archive';
const transitionStatus = { publish: 'published', pause: 'paused', archive: 'archived' } as const;

export function makeConnectedRentals(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  const base = 'me/rentals';
  async function mutate(current: RentalListing, path: string, method: 'POST' | 'PUT' | 'PATCH', body: object, signal: AbortSignal) {
    if (!isId(current.id) || current.status === 'archived') throw invalid();
    const result = listing(await request(base + '/' + current.id + path, {
      method, body: { ...body, revision: current.revision }, signal,
    }));
    if (result.id !== current.id || result.kind !== current.kind || result.revision <= current.revision) throw invalid();
    return result;
  }
  return {
    async list(signal: AbortSignal) {
      const rows = await request(base, { signal });
      if (!Array.isArray(rows)) throw invalid();
      const listings = rows.map(listing);
      if (new Set(listings.map(row => row.id)).size !== listings.length || listings.some(row => row.status === 'archived')) throw invalid();
      return listings;
    },
    async create(kind: RentalKind, details: RentalDetails, signal: AbortSignal) {
      const result = listing(await request(base, { method: 'POST', body: { ...details, kind }, signal }));
      if (result.kind !== kind || result.status !== 'draft' || result.publishedVersion !== null) throw invalid();
      if (details.photoItemIds && details.photoItemIds.join(',') !== result.photoItemIds.join(',')) throw invalid();
      return result;
    },
    async save(current: RentalListing, details: RentalDetails, signal: AbortSignal) {
      const result = await mutate(current, '', 'PATCH', details, signal);
      if (details.photoItemIds && details.photoItemIds.join(',') !== result.photoItemIds.join(',')) throw invalid();
      return result;
    },
    setDeposit(current: RentalListing, policy: RentalDeposit, signal: AbortSignal) {
      return mutate(current, '/deposit-policy', 'PUT', { depositPolicy: deposit(policy) }, signal);
    },
    async transition(current: RentalListing, action: RentalTransition, signal: AbortSignal) {
      const result = await mutate(current, '/status', 'POST', { action }, signal);
      if (result.status !== transitionStatus[action] || (action === 'publish' && result.publishedVersion !== result.version)) throw invalid();
      return result;
    },
    async equipment(model: string, manufacturer: string, requestKey: string, signal: AbortSignal) {
      const query = model.trim();
      const maker = manufacturer.trim();
      if (!isText(query, 1, 120) || !isText(maker, 0, 120) || !isId(requestKey)) throw invalid();
      return reference(await request('ai/generations/equipment-specs', {
        method: 'POST', body: { requestKey, model: query, ...(maker ? { manufacturer: maker } : {}) }, signal,
      }));
    },
    async savedReference(id: string, signal: AbortSignal) {
      if (!isId(id)) throw invalid();
      const result = reference(await request('ai/generations/' + id, { signal }));
      if (result.id !== id) throw invalid();
      return result;
    },
  };
}

export const connectedRentals = configuredSessionApi ? makeConnectedRentals(configuredSessionApi.request) : null;
