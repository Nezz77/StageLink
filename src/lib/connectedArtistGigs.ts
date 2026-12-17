import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const gigTierIds = ['standard', 'deluxe', 'vip'] as const;
export const gigTierLabels = { standard: 'Standard', deluxe: 'Deluxe', vip: 'VIP' };
export type GigTier = {
  id: typeof gigTierIds[number]; title: string; pricing: 'fixed' | 'custom';
  durationMinutes: number; performers: number; basePriceMinor: number | null;
  included: string; excluded: string; addons: { id: string; title: string; priceMinor: number }[];
};
export type GigInput = { title: string; description: string; priceMinor: number; packages: GigTier[]; photoItemIds?: string[] };
export type GigStatus = 'draft' | 'published' | 'paused' | 'archived';
export type GigAction = 'publish' | 'pause' | 'archive';
export type ArtistGig = GigInput & { id: string; revision: number; version: number; publishedVersion: number | null; status: GigStatus; photoItemIds: string[] };
export type WritingKind = 'bio' | 'gig';
export type WritingFields = { artist_name: string; event_type: string } & ({ genres: string } | { performance: string });
export type WritingSuggestion = { bio: string } | { title: string; description: string };
type WritingStatus = 'processing' | 'succeeded' | 'failed' | 'refused' | 'unavailable';
export type WritingJob = { id: string; promptVersion: number; status: WritingStatus; suggestion: WritingSuggestion | null };

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected artist data.');
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const integer = (value: unknown, min: number, max = 2_147_483_647): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
const bounded = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;
const money = (value: unknown): value is number => integer(value, 100, 100_000_000);

function parseTier(value: unknown, expected: GigTier['id']): GigTier {
  const { id: tierId, title, pricing, durationMinutes, performers, basePriceMinor, included, excluded, addons } = apiObject(value);
  if (tierId !== expected || !bounded(title, 3, 60) || !integer(durationMinutes, 30, 720) || durationMinutes % 15 !== 0 ||
      !integer(performers, 1, 50) || !bounded(included, 3, 350) || !bounded(excluded, 3, 250) ||
      !Array.isArray(addons) || addons.length > 3 || (pricing !== 'fixed' && pricing !== 'custom') ||
      (pricing === 'custom' ? expected !== 'vip' || basePriceMinor !== null || addons.length !== 0 :
        !money(basePriceMinor))) throw invalid();
  const extras = addons.map(entry => {
    const { id: addonId, title, priceMinor } = apiObject(entry);
    if (typeof addonId !== 'string' || !/^[a-z0-9-]{1,24}$/.test(addonId) || !bounded(title, 3, 60) || !money(priceMinor)) throw invalid();
    return { id: addonId, title, priceMinor };
  });
  if (new Set(extras.map(addon => addon.id)).size !== extras.length ||
      (typeof basePriceMinor === 'number' && basePriceMinor + extras.reduce((sum, extra) => sum + extra.priceMinor, 0) > 100_000_000)) throw invalid();
  return { id: expected, title, pricing, durationMinutes, performers, basePriceMinor: basePriceMinor as number | null, included, excluded, addons: extras };
}

function parseGig(value: unknown, ownerId: string): ArtistGig {
  const { id: gigId, ownerId: owner, currency, title, description, priceMinor, packages, revision, version, publishedVersion, status, photoItemIds = [] } = apiObject(value);
  if (!id(gigId) || owner !== ownerId || currency !== 'LKR' || !bounded(title, 1, 120) || !bounded(description, 1, 2000) ||
      !integer(priceMinor, 1, 100_000_000) || !integer(revision, 1) || !integer(version, 1, revision) ||
      (publishedVersion !== null && !integer(publishedVersion, 1, version)) ||
      (status !== 'draft' && status !== 'paused' && status !== 'published' && status !== 'archived') ||
      ((status === 'published' || status === 'paused') && publishedVersion === null) ||
      !Array.isArray(packages) || (packages.length !== 0 && packages.length !== 3) ||
      !Array.isArray(photoItemIds) || photoItemIds.length > 5 || !photoItemIds.every(id) ||
      new Set(photoItemIds).size !== photoItemIds.length) throw invalid();
  return { id: gigId, title, description, priceMinor, revision, version, publishedVersion, status,
    packages: packages.length ? gigTierIds.map((tier, index) => parseTier(packages[index], tier)) : [], photoItemIds };
}

function parseWriting(value: unknown, kind: WritingKind): WritingJob {
  const { id: jobId, kind: responseKind, status, promptVersion, suggestion } = apiObject(value);
  if (!id(jobId) || responseKind !== kind || !integer(promptVersion, 1) ||
      (status !== 'processing' && status !== 'succeeded' && status !== 'failed' && status !== 'refused' && status !== 'unavailable')) throw invalid();
  if (status !== 'succeeded') {
    if (suggestion !== null) throw invalid();
    return { id: jobId, status, promptVersion, suggestion: null };
  }
  const { bio, title, description } = apiObject(suggestion);
  if (kind === 'bio' && bounded(bio, 1, 1600)) return { id: jobId, status, promptVersion, suggestion: { bio } };
  if (kind === 'gig' && bounded(title, 1, 120) && bounded(description, 1, 1600)) {
    return { id: jobId, status, promptVersion, suggestion: { title, description } };
  }
  throw invalid();
}

export function makeArtistGigs(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(ownerId: string, signal: AbortSignal) {
      const value = await request('me/gigs', { signal });
      if (!Array.isArray(value)) throw invalid();
      const gigs = value.map(row => parseGig(row, ownerId));
      if (gigs.some(gig => gig.status === 'archived') || new Set(gigs.map(gig => gig.id)).size !== gigs.length) throw invalid();
      return gigs;
    },
    async save(ownerId: string, input: GigInput, current: ArtistGig | null, signal: AbortSignal) {
      const value = current
        ? await request('me/gigs/' + current.id, { method: 'PATCH', body: { ...input, revision: current.revision }, signal })
        : await request('me/gigs', { method: 'POST', body: input, signal });
      const gig = parseGig(value, ownerId);
      if (current ? gig.id !== current.id || gig.revision <= current.revision || gig.status !== current.status
        : gig.status !== 'draft' || gig.publishedVersion !== null) throw invalid();
      if (input.photoItemIds && input.photoItemIds.join(',') !== gig.photoItemIds.join(',')) throw invalid();
      return gig;
    },
    async transition(ownerId: string, gig: ArtistGig, action: GigAction, signal: AbortSignal) {
      const value = await request('me/gigs/' + gig.id + '/status', { method: 'POST', body: { revision: gig.revision, action }, signal });
      const updated = parseGig(value, ownerId);
      const statuses = { publish: 'published', pause: 'paused', archive: 'archived' };
      if (updated.id !== gig.id || updated.revision <= gig.revision || updated.status !== statuses[action] ||
          (action === 'publish' && updated.publishedVersion !== updated.version)) throw invalid();
      return updated;
    },
    async suggest(kind: WritingKind, requestKey: string, fields: WritingFields, signal: AbortSignal) {
      return parseWriting(await request('ai/generations/' + kind, { method: 'POST', body: { requestKey, fields }, signal }), kind);
    },
    async getSuggestion(kind: WritingKind, jobId: string, signal: AbortSignal) {
      const job = parseWriting(await request('ai/generations/' + jobId, { signal }), kind);
      if (job.id !== jobId) throw invalid();
      return job;
    },
  };
}

export const connectedArtistGigs = configuredSessionApi ? makeArtistGigs(configuredSessionApi.request) : null;
