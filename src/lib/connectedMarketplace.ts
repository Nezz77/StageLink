import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, configuredApiOrigin, createApiTransport, type ApiRequest } from './apiTransport.ts';
import { readRentalSelection, type RentalSelection } from './connectedBookingRequests.ts';
import type { ListingPhoto } from './connectedPortfolio.ts';

export type CatalogKind = 'gig' | 'rental';
export type SavedKind = CatalogKind | 'artist';
export type Target = { kind: SavedKind; targetId: string };
export type CatalogItem = { kind: CatalogKind; targetId: string; title: string; provider: string; city: string;
  priceMinor: number; rental: RentalSelection | null; ownerId?: string; photos?: ListingPhoto[] };
export type PublicCatalogFeed = { gigs: CatalogItem[]; rentals: CatalogItem[]; totals: { gigs: number; rentals: number } };
export type SavedItem = Target & { title: string | null; available: boolean };

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected listing response.');
export const targetKey = ({ kind, targetId }: Target) => kind + ':' + targetId;

function savedItem(value: unknown): SavedItem {
  const row = apiObject(value);
  if ((row.kind !== 'artist' && row.kind !== 'gig' && row.kind !== 'rental') ||
      typeof row.targetId !== 'string' || !uuid.test(row.targetId) ||
      typeof row.available !== 'boolean' ||
      (row.available ? typeof row.title !== 'string' || !row.title.trim() : row.title !== null)) throw invalid();
  return { kind: row.kind, targetId: row.targetId, title: row.title as string | null, available: row.available };
}

function catalogItem(kind: CatalogKind, value: unknown): CatalogItem {
  const row = apiObject(value);
  const provider = apiObject(kind === 'gig' ? row.artist : row.storefront);
  const priceMinor = kind === 'gig' ? row.priceMinor : row.dailyRateMinor;
  if (typeof row.id !== 'string' || !uuid.test(row.id) || row.currency !== 'LKR' ||
      typeof row.title !== 'string' || !row.title.trim() ||
      typeof provider.displayName !== 'string' || typeof provider.city !== 'string' ||
      typeof priceMinor !== 'number' || !Number.isSafeInteger(priceMinor) || priceMinor < 1) throw invalid();
  return { kind, targetId: row.id, title: row.title, provider: provider.displayName, city: provider.city, priceMinor,
    rental: kind === 'rental' ? readRentalSelection(row) : null,
    ...(row.photos !== undefined ? { photos: catalogPhotos(row.photos) } : {}),
    ...(kind === 'gig' && typeof row.ownerId === 'string' && uuid.test(row.ownerId) ? { ownerId: row.ownerId } : {}) };
}

function catalogPhotos(value: unknown): ListingPhoto[] {
  if (!Array.isArray(value) || value.length > 5) throw invalid();
  const photos = value.map(entry => {
    const { itemId, assetId, caption } = apiObject(entry);
    if (typeof itemId !== 'string' || !uuid.test(itemId) || typeof assetId !== 'string' || !uuid.test(assetId) ||
        typeof caption !== 'string' || caption.length > 240) throw invalid();
    return { itemId, assetId, caption };
  });
  if (new Set(photos.map(photo => photo.itemId)).size !== photos.length) throw invalid();
  return photos;
}
function page<T>(value: unknown, parse: (item: unknown) => T) {
  const row = apiObject(value);
  if (!Array.isArray(row.items) ||
      (row.nextCursor !== null && (typeof row.nextCursor !== 'string' || !uuid.test(row.nextCursor)))) throw invalid();
  return { items: row.items.map(parse), nextCursor: row.nextCursor };
}

export function createMarketplaceApi(
  origin: string, authenticated: (path: string, options?: ApiRequest) => Promise<unknown>, send: typeof fetch = fetch,
) {
  const catalog = createApiTransport(origin, send, 'same-origin');
  async function currentListing(kind: CatalogKind, id: string, expectedVersion: number, signal: AbortSignal) {
    if (!uuid.test(id) || !Number.isInteger(expectedVersion) || expectedVersion < 1) throw invalid();
    const resource = kind === 'gig' ? 'listings' : 'rentals';
    const row = apiObject(await catalog.request(resource + '/' + id, { signal }));
    if (row.id !== id || row.version !== expectedVersion) {
      throw new ApiError(409, 'LISTING_VERSION_CHANGED', 'The listing changed. Find updated recommendations.');
    }
    const item = catalogItem(kind, row);
    if (kind === 'rental' && !item.rental) throw invalid();
    return item;
  }
  return {
    gig: (id: string, expectedVersion: number, signal: AbortSignal) => currentListing('gig', id, expectedVersion, signal),
    rental: (id: string, expectedVersion: number, signal: AbortSignal) => currentListing('rental', id, expectedVersion, signal),
    async feed(signal: AbortSignal): Promise<PublicCatalogFeed> {
      const { gigs, rentals, totals } = apiObject(await catalog.request('public/feed', { signal }));
      const { gigs: gigCount, rentals: rentalCount } = apiObject(totals);
      if (!Array.isArray(gigs) || gigs.length > 6 || !Array.isArray(rentals) || rentals.length > 6 ||
        typeof gigCount !== 'number' || !Number.isSafeInteger(gigCount) || gigCount < gigs.length ||
        typeof rentalCount !== 'number' || !Number.isSafeInteger(rentalCount) || rentalCount < rentals.length) throw invalid();
      const artists = gigs.map(item => catalogItem('gig', item));
      const equipment = rentals.map(item => catalogItem('rental', item));
      if ([artists, equipment].some(items => new Set(items.map(item => item.targetId)).size !== items.length)) throw invalid();
      return { gigs: artists, rentals: equipment, totals: { gigs: gigCount, rentals: rentalCount } };
    },
    async browse(kind: CatalogKind, q: string, cursor: string | undefined, signal: AbortSignal) {
      const value = await catalog.request(kind === 'gig' ? 'listings' : 'rentals', {
        query: { q: q || undefined, cursor }, signal,
      });
      const results = page(value, item => catalogItem(kind, item));
      if (results.nextCursor && results.nextCursor === cursor) throw invalid();
      return results;
    },
    async shortlist(signal: AbortSignal) {
      const items = new Map<string, SavedItem>();
      const visited = new Set<string>();
      let cursor: string | undefined;
      do {
        const batch = page(await authenticated('me/saved-items', { query: { cursor }, signal }), savedItem);
        for (const item of batch.items) items.set(targetKey(item), item);
        cursor = batch.nextCursor ?? undefined;
        if (cursor) {
          if (visited.has(cursor)) throw invalid();
          visited.add(cursor);
        }
      } while (cursor);
      return items;
    },
    async save(target: Target) {
      const item = savedItem(await authenticated('me/saved-items/' + target.kind + '/' + target.targetId, { method: 'PUT' }));
      if (targetKey(item) !== targetKey(target)) throw invalid();
      return item;
    },
    async remove(target: Target) {
      const result = apiObject(await authenticated('me/saved-items/' + target.kind + '/' + target.targetId, { method: 'DELETE' }));
      if (result.deleted !== true) throw invalid();
    },
  };
}

export const connectedMarketplace = configuredApiOrigin && configuredSessionApi
  ? createMarketplaceApi(configuredApiOrigin, configuredSessionApi.request)
  : null;
