import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type ProviderKind = 'artist' | 'renter';
export type VerificationStatus = 'pending' | 'approved' | 'rejected';
export type VerificationDocument = { assetId: string; filename: string; mime: string };
export type VerificationCase = {
  id: string; providerId: string; kind: ProviderKind; status: VerificationStatus; version: number;
  subject: string; body: string; createdAt: string; decidedAt: string | null; reason: string | null;
  documents: VerificationDocument[];
};
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected verification response.');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const id = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const status = (value: unknown): value is VerificationStatus => value === 'pending' || value === 'approved' || value === 'rejected';
const kind = (value: unknown): value is ProviderKind => value === 'artist' || value === 'renter';
const text = (value: unknown, min: number, max: number): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max;
const acceptedMime = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

function document(raw: unknown): VerificationDocument {
  const row = apiObject(raw);
  if (!id(row.assetId) || !text(row.filename, 1, 120) || !text(row.mime, 1, 30) || !acceptedMime.includes(row.mime)) throw invalid();
  return { assetId: row.assetId, filename: row.filename, mime: row.mime };
}

function verificationCase(raw: unknown): VerificationCase {
  const row = apiObject(raw);
  if (!id(row.id) || !id(row.providerId) || !kind(row.kind) || !status(row.status) ||
      typeof row.version !== 'number' || !Number.isSafeInteger(row.version) || row.version < 1 ||
      !text(row.subject, 3, 140) || !text(row.body, 20, 2000) || !date(row.createdAt) ||
      (row.decidedAt !== null && !date(row.decidedAt)) || (row.reason !== null && !text(row.reason, 10, 2000)) ||
      (row.status === 'pending' ? row.decidedAt !== null || row.reason !== null : row.decidedAt === null || row.reason === null) ||
      !Array.isArray(row.documents) || row.documents.length < 2 || row.documents.length > 5) throw invalid();
  const documents = row.documents.map(document);
  if (new Set(documents.map(item => item.assetId)).size !== documents.length) throw invalid();
  return { id: row.id, providerId: row.providerId, kind: row.kind, status: row.status, version: row.version,
    subject: row.subject, body: row.body, createdAt: row.createdAt, decidedAt: row.decidedAt, reason: row.reason, documents };
}

export function makeConnectedVerification(request: Request) {
  return {
    async list(scope: { accountId: string } | { status: VerificationStatus }, cursor: string | undefined, signal: AbortSignal) {
      if ((cursor !== undefined && !id(cursor)) || ('accountId' in scope ? !id(scope.accountId) : !status(scope.status))) throw invalid();
      const owner = 'accountId' in scope;
      const row = apiObject(await request(owner ? 'me/verification' : 'admin/verification-cases', {
        query: { cursor, status: owner ? undefined : scope.status }, signal,
      }));
      if (!Array.isArray(row.items) || row.items.length > 30 ||
          (row.nextCursor !== null && (!id(row.nextCursor) || row.nextCursor === cursor))) throw invalid();
      const items = row.items.map(verificationCase);
      if (items.some(item => owner ? item.providerId !== scope.accountId : item.status !== scope.status) ||
          new Set(items.map(item => item.id)).size !== items.length || (row.nextCursor !== null && row.nextCursor !== items.at(-1)?.id)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async submit(accountId: string, providerKind: ProviderKind, requestKey: string, raw: { subject: string; body: string; assetIds: string[] }, signal: AbortSignal) {
      const { assetIds } = raw, subject = raw.subject.trim(), body = raw.body.trim();
      if (!id(accountId) || !id(requestKey) || !kind(providerKind) || !text(subject, 3, 140) || !text(body, 20, 2000) ||
          assetIds.length < 2 || assetIds.length > 5 || !assetIds.every(id) || new Set(assetIds.map(value => value.toLowerCase())).size !== assetIds.length) throw invalid();
      const result = verificationCase(await request('verification-cases', {
        method: 'POST', body: { requestKey, kind: providerKind, subject, body, assetIds }, signal,
      }));
      if (result.providerId !== accountId || result.kind !== providerKind || result.subject !== subject || result.body !== body ||
          result.documents.map(item => item.assetId).join() !== assetIds.join()) throw invalid();
      return result;
    },
    async decide(item: VerificationCase, decision: 'approved' | 'rejected', raw: string, signal: AbortSignal) {
      const reason = raw.trim();
      if (!id(item.id) || item.status !== 'pending' || (decision !== 'approved' && decision !== 'rejected') || !text(reason, 10, 2000)) throw invalid();
      const result = verificationCase(await request('admin/verification-cases/' + item.id + '/decisions', {
        method: 'POST', body: { status: decision, reason, documentsReviewed: true }, signal,
      }));
      if (result.id !== item.id || result.providerId !== item.providerId || result.version !== item.version ||
          result.kind !== item.kind || result.status !== decision || result.reason !== reason ||
          result.documents.map(file => file.assetId).join() !== item.documents.map(file => file.assetId).join()) throw invalid();
      return result;
    },
  };
}

export const connectedVerification = configuredSessionApi ? makeConnectedVerification(configuredSessionApi.request) : null;
