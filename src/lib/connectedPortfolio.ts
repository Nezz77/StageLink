import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, configuredApiOrigin, createApiTransport, type ApiRequest } from './apiTransport.ts';
import { reelLink } from './portfolioMedia.ts';

const types = ['image/jpeg', 'image/png', 'image/webp', 'audio/mpeg', 'audio/wav', 'video/mp4', 'video/webm'] as const;
const assetStates = ['pending', 'uploading', 'staged', 'uploaded', 'processing', 'ready', 'rejected', 'deleted', 'purged'] as const;
const reviewStates = ['draft', 'pending', 'approved', 'rejected'] as const;
const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const variants = ['display', 'preview', 'poster'] as const;
type Variant = typeof variants[number];
export type PortfolioKind = 'artist' | 'renter';
type AssetKind = typeof types[number];
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;
export type PortfolioAsset = {
  id: string; filename: string; mime: AssetKind; status: typeof assetStates[number]; reason: string | null;
  variants: Variant[]; previewDuration?: number; waveform?: number[];
};
export type PortfolioInput = { assetId: string | null; embedUrl: string | null; caption: string; transcript: string; featured: boolean };
export type PortfolioItem = PortfolioInput & {
  id: string; revision: number; status: typeof reviewStates[number]; reason: string | null; asset: PortfolioAsset | null;
};
export type PortfolioReviewItem = PortfolioItem & { ownerId: string; ownerName: string; kind: 'artist' | 'renter' };

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected portfolio data.');
const isId = (value: unknown): value is string => typeof value === 'string' && idPattern.test(value);
const option = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && list.some(entry => entry === value);
const nullableText = (value: unknown, max: number): value is string | null =>
  value === null || (typeof value === 'string' && value.length <= max);
const canonicalEmbed = /^(https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}|https:\/\/player\.vimeo\.com\/video\/[0-9]{6,12})$/;

function asset(value: unknown, purpose: 'portfolio' | 'equipment' | 'avatar' = 'portfolio'): PortfolioAsset {
  const row = apiObject(value);
  if (!isId(row.id) || row.purpose !== purpose || typeof row.filename !== 'string' || !row.filename.trim() || row.filename.length > 120 ||
      !option(types, row.mime) || !option(assetStates, row.status) || !nullableText(row.reason, 2000) ||
      !Array.isArray(row.variants) || row.variants.length > 3 || !row.variants.every(value => option(variants, value))) throw invalid();
  const { previewDuration, waveform } = apiObject(row.metadata);
  if (previewDuration !== undefined && (typeof previewDuration !== 'number' || !Number.isFinite(previewDuration) ||
      previewDuration <= 0 || previewDuration > 30)) throw invalid();
  if (waveform !== undefined && (!Array.isArray(waveform) || waveform.length > 80 ||
      waveform.some(sample => typeof sample !== 'number' || !Number.isFinite(sample) || sample < 0 || sample > 1))) throw invalid();
  return { id: row.id, filename: row.filename, mime: row.mime, status: row.status, reason: row.reason,
    variants: row.variants, previewDuration, waveform };
}

function item(value: unknown): PortfolioItem {
  const row = apiObject(value);
  if (!isId(row.id) || (row.kind !== 'artist' && row.kind !== 'renter') ||
      typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
      !option(reviewStates, row.status) || !nullableText(row.reason, 2000) ||
      typeof row.caption !== 'string' || !row.caption.trim() || row.caption.length > 240 ||
      typeof row.transcript !== 'string' || row.transcript.length > 4000 || typeof row.featured !== 'boolean' ||
      (row.assetId !== null && !isId(row.assetId)) ||
      (row.embedUrl !== null && (typeof row.embedUrl !== 'string' || !canonicalEmbed.test(row.embedUrl))) ||
      Boolean(row.assetId) === Boolean(row.embedUrl)) throw invalid();
  const media = row.asset === null ? null : asset(row.asset, row.kind === 'artist' ? 'portfolio' : 'equipment');
  if ((media?.id ?? null) !== row.assetId) throw invalid();
  return { id: row.id, revision: row.revision, status: row.status, reason: row.reason, assetId: row.assetId,
    embedUrl: row.embedUrl, caption: row.caption, transcript: row.transcript, featured: row.featured, asset: media };
}

function list(value: unknown, kind: PortfolioKind = 'artist') {
  const { items } = apiObject(value);
  if (!Array.isArray(items) || items.length > 100) throw invalid();
  const group = items.filter(value => apiObject(value).kind === kind).map(item);
  if (new Set(group.map(entry => entry.id)).size !== group.length) throw invalid();
  return group;
}

export function portfolioSource(value: string) {
  const parsed = reelLink(value);
  if (!parsed) throw Error('Use a normal HTTPS YouTube watch or share link, or a Vimeo video URL.');
  const url = new URL(parsed.embed);
  url.search = '';
  if (!canonicalEmbed.test(url.href)) throw Error('Use a normal HTTPS YouTube or Vimeo video URL.');
  return url.href;
}

export function portfolioVariant(media: PortfolioAsset) {
  const variant = media.mime.startsWith('image/') ? 'display' : 'preview';
  return media.status === 'ready' && media.variants.includes(variant) ? variant : null;
}

export type ListingPhoto = { itemId: string; assetId: string; caption: string };

export function isReadyPhoto(item: PortfolioItem): item is PortfolioItem & { asset: PortfolioAsset } {
  return item.status === 'approved' && !!item.asset && item.asset.mime.startsWith('image/') &&
    portfolioVariant(item.asset) === 'display';
}

export function makePortfolio(authenticated: Request, publicRequest: Request, origin: string, download: typeof fetch = fetch) {
  async function downloadPreview(assetId: string, variant: Variant, mime: string, signal: AbortSignal, publicItemId?: string) {
    if (!isId(assetId) || (publicItemId !== undefined && !isId(publicItemId))) throw invalid();
    const access = apiObject(publicItemId
      ? await publicRequest('public/media/' + publicItemId + '/access', { query: { variant }, signal })
      : await authenticated('assets/' + assetId + '/access', { method: 'POST', body: { variant }, signal }));
    const path = '/api/v1/media/content/' + assetId;
    if (access.expiresIn !== 60 || typeof access.url !== 'string' || access.url.length > 2048 ||
        !access.url.startsWith(path + '?token=')) throw invalid();
    const url = new URL(access.url, origin);
    if (url.origin !== origin || url.pathname !== path || url.hash || url.searchParams.size !== 1 ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(url.searchParams.get('token') ?? '')) throw invalid();
    const response = await download(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' });
    const maxBytes = 9 * 1024 * 1024;
    if (!response.ok || response.headers.get('Content-Type') !== mime || Number(response.headers.get('Content-Length')) > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new ApiError(response.status, 'PREVIEW_UNAVAILABLE', 'This preview is unavailable. Try loading it again.');
    }
    const preview = await response.blob();
    if (preview.size < 1 || preview.size > maxBytes) throw invalid();
    return preview;
  }

  return {
    async list(signal: AbortSignal, kind: PortfolioKind = 'artist') { return list(await authenticated('me/portfolio', { signal }), kind); },
    async assets(signal: AbortSignal, kind: PortfolioKind = 'artist') {
      const { assets } = apiObject(await authenticated('me/assets', { signal }));
      if (!Array.isArray(assets) || assets.length > 100) throw invalid();
      const purpose = kind === 'renter' ? 'equipment' : 'portfolio';
      return assets.filter(value => apiObject(value).purpose === purpose).map(value => asset(value, purpose));
    },
    async upload(file: File, signal: AbortSignal, purpose: 'portfolio' | 'avatar' | 'equipment' = 'portfolio') {
      const mime = file.type === 'audio/x-wav' ? 'audio/wav' : file.type;
      const limit = (mime.startsWith('image/') ? 8 : mime.startsWith('audio/') ? 20 : 40) * 1024 * 1024;
      const filename = file.name.trim();
      if (purpose !== 'portfolio' && (!mime.startsWith('image/') || !option(types, mime) || file.size < 1 || file.size > limit)) {
        throw Error('Choose a JPG, PNG or WebP image up to 8 MB.');
      }
      if (!option(types, mime) || !/^[^\x00-\x1f\x7f/\\]{1,120}$/.test(filename) || file.size < 1 || file.size > limit) {
        throw Error('Choose JPG, PNG or WebP up to 8 MB, MP3 or WAV up to 20 MB, or MP4 or WebM up to 40 MB. Use a filename up to 120 characters.');
      }
      const binary = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', binary);
      signal.throwIfAborted();
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const saved = asset(await authenticated('assets/uploads', { method: 'POST',
        body: { purpose, filename, mime, bytes: binary.byteLength, sha256 }, signal }), purpose);
      if (saved.status !== 'pending' || saved.mime !== mime) throw invalid();
      await authenticated('assets/' + saved.id + '/content', { method: 'PUT', binary, signal });
      await authenticated('assets/' + saved.id + '/finalize', { method: 'POST', signal });
      return saved.id;
    },
    async avatarLibrary(signal: AbortSignal) {
      const { assets, avatarAssetId } = apiObject(await authenticated('me/assets', { signal }));
      if (!Array.isArray(assets) || assets.length > 100 || (avatarAssetId !== null && !isId(avatarAssetId))) throw invalid();
      return { avatarAssetId, assets: assets.filter(value => apiObject(value).purpose === 'avatar').map(value => asset(value, 'avatar')) };
    },
    async setAvatar(assetId: string | null, signal: AbortSignal) {
      if (assetId !== null && !isId(assetId)) throw invalid();
      await authenticated('me/avatar', { method: 'PUT', body: { assetId }, signal });
    },
    photoPreview(assetId: string, signal: AbortSignal, publicItemId?: string) {
      return downloadPreview(assetId, 'display', 'image/webp', signal, publicItemId);
    },
    async save(input: PortfolioInput, current: PortfolioItem | null, signal: AbortSignal, kind: PortfolioKind = 'artist') {
      const fields = { kind, ...input };
      const saved = current
        ? await authenticated('me/portfolio/' + current.id, { method: 'PATCH', body: { ...fields, revision: current.revision }, signal })
        : await authenticated('me/portfolio', { method: 'POST', body: fields, signal });
      return list(saved, kind);
    },
    async change(current: PortfolioItem, action: 'submit' | 'remove', signal: AbortSignal, kind: PortfolioKind = 'artist') {
      const results = list(await authenticated('me/portfolio/' + current.id + '/' + action,
        { method: 'POST', body: { revision: current.revision }, signal }), kind);
      const next = results.find(row => row.id === current.id);
      if (action === 'remove' ? next : next?.status !== 'pending' || next.revision <= current.revision) throw invalid();
      return results;
    },
    async publicItems(ownerId: string, signal: AbortSignal) {
      if (!isId(ownerId)) throw invalid();
      const results = list(await publicRequest('public/providers/' + ownerId + '/artist/media', { signal }));
      if (results.some(value => value.status !== 'approved')) throw invalid();
      return results;
    },
    async queue(signal: AbortSignal): Promise<PortfolioReviewItem[]> {
      const { items } = apiObject(await authenticated('admin/media', { signal }));
      if (!Array.isArray(items) || items.length > 25) throw invalid();
      return items.map(value => {
        const { ownerId, ownerName, kind } = apiObject(value);
        const parsed = item(value);
        if (!isId(ownerId) || typeof ownerName !== 'string' || !ownerName.trim() ||
            (kind !== 'artist' && kind !== 'renter') || parsed.status !== 'pending') throw invalid();
        return { ...parsed, ownerId, ownerName, kind };
      });
    },
    async review(entry: PortfolioReviewItem, approved: boolean, reason: string, signal: AbortSignal) {
      await authenticated('admin/media/' + entry.id + '/decision', { method: 'POST', body: { revision: entry.revision, approved, reason }, signal });
    },
    async preview(entry: PortfolioItem, publicView: boolean, signal: AbortSignal) {
      const media = entry.asset;
      const variant = media && portfolioVariant(media);
      if (!media || !variant) throw Error('This preview is still being prepared.');
      const mime = variant === 'display' ? 'image/webp' : media.mime.startsWith('audio/') ? 'audio/mpeg' : 'video/mp4';
      return downloadPreview(media.id, variant, mime, signal, publicView ? entry.id : undefined);
    },
  };
}
export const connectedPortfolio = configuredSessionApi && configuredApiOrigin
  ? makePortfolio(configuredSessionApi.request, createApiTransport(configuredApiOrigin, fetch, 'omit').request, configuredApiOrigin)
  : null;
