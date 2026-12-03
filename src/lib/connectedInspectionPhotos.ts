import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { inspectionError, inspectionId } from './connectedRentalInspections.ts';

const mimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const states = ['pending', 'uploading', 'staged', 'uploaded', 'processing', 'ready', 'rejected'];
const maxUpload = 8 * 1024 * 1024;
export type InspectionPhoto = { id: string; filename: string; status: string; ready: boolean; reason: string | null };
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;

type PrivatePhotoPurpose = 'inspection' | 'evidence';

function photo(value: unknown, purpose: PrivatePhotoPurpose): InspectionPhoto {
  const row = apiObject(value);
  if (row.purpose !== purpose || !inspectionId(row.id) || typeof row.filename !== 'string' ||
      !row.filename || row.filename.length > 120 || typeof row.status !== 'string' || !states.includes(row.status) ||
      (row.reason !== null && typeof row.reason !== 'string') || !Array.isArray(row.variants)) throw inspectionError();
  return { id: row.id, filename: row.filename, status: row.status, reason: row.reason,
    ready: row.status === 'ready' && row.variants.includes('display') };
}

export function makeInspectionPhotos(request: Request, origin: string, download: typeof fetch = fetch, purpose: PrivatePhotoPurpose = 'inspection') {
  return {
    async list(signal: AbortSignal) {
      const row = apiObject(await request('me/assets', { signal }));
      if (!Array.isArray(row.assets) || row.assets.length > 100) throw inspectionError();
      return row.assets.filter(value => apiObject(value).purpose === purpose).map(value => photo(value, purpose));
    },
    async upload(file: File, signal: AbortSignal) {
      if (!mimeTypes.includes(file.type) || file.size < 1 || file.size > maxUpload ||
          !/^[^\x00-\x1f\x7f/\\]{1,120}$/.test(file.name.trim())) {
        throw new Error('Choose a JPG, PNG or WebP image up to 8 MB with a filename of at most 120 characters.');
      }
      const binary = await file.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', binary);
      signal.throwIfAborted();
      const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const saved = photo(await request('assets/uploads', { method: 'POST',
        body: { purpose, filename: file.name.trim(), mime: file.type, bytes: binary.byteLength, sha256 }, signal }), purpose);
      if (saved.status !== 'pending') throw inspectionError();
      const path = 'assets/' + saved.id + '/';
      await request(path + 'content', { method: 'PUT', binary, signal });
      await request(path + 'finalize', { method: 'POST', signal });
      return saved.id;
    },
    async image(id: string, signal: AbortSignal) {
      if (!inspectionId(id)) throw inspectionError();
      const access = apiObject(await request('assets/' + id + '/access', { method: 'POST', body: { variant: 'display' }, signal }));
      if (typeof access.url !== 'string' || access.expiresIn !== 60 ||
          !access.url.startsWith('/api/v1/media/content/' + id + '?token=') || access.url.length > 2048) throw inspectionError();
      const url = new URL(access.url, origin);
      if (url.origin !== origin || url.pathname !== '/api/v1/media/content/' + id || url.hash ||
          url.searchParams.size !== 1 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(url.searchParams.get('token') ?? '')) throw inspectionError();
      const response = await download(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        credentials: 'same-origin', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store' });
      const maxBytes = 9 * 1024 * 1024;
      if (!response.ok || response.headers.get('Content-Type') !== 'image/webp' || Number(response.headers.get('Content-Length')) > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new ApiError(response.status, 'PHOTO_UNAVAILABLE', 'This photo is unavailable. Try loading it again.');
      }
      const image = await response.blob();
      if (image.size < 1 || image.size > maxBytes) throw inspectionError();
      return image;
    },
  };
}

export const inspectionPhotos = configuredSessionApi ? makeInspectionPhotos(configuredSessionApi.request, configuredSessionApi.origin) : null;
export const evidencePhotos = configuredSessionApi
  ? makeInspectionPhotos(configuredSessionApi.request, configuredSessionApi.origin, fetch, 'evidence') : null;
