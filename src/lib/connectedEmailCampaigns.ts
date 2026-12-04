import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { systemId } from './connectedSystem.ts';
import type { AudiencePreview, Campaign, CampaignDraft } from './connectedSmsCampaigns.ts';

export type MarketingPreference = { revision: number; emailOptIn: boolean };
export type EmailDraft = CampaignDraft & { subject: string };
export type EmailCampaign = Omit<Campaign, 'enabled' | 'message'> & { subject: string };

const preferences = 'me/marketing-preferences';
const campaigns = 'admin/campaigns';
const statuses = ['queued', 'sending', 'accepted', 'failed', 'unknown', 'skipped'] as const;
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected promotional email information.');
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const limit = (value: unknown): value is number => count(value) && value >= 1 && value <= 100;
const time = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const fingerprint = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
export const validEmailSubject = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 140 && !/[\r\n]/.test(value);
export const validEmailBody = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 4000;

function preference(value: unknown): MarketingPreference {
  const { revision, emailOptIn } = apiObject(value);
  if (!count(revision) || revision > 2_147_483_647 || typeof emailOptIn !== 'boolean') throw invalid();
  return { revision, emailOptIn };
}

function campaign(value: unknown, expectedId?: string): EmailCampaign {
  const row = apiObject(value);
  const { id, subject, body, recipientLimit, state, recipientCount, createdAt, scheduledFor, cancelledAt, cancellationReason } = row;
  if (!systemId(id) || (expectedId && id !== expectedId) || !validEmailSubject(subject) || !validEmailBody(body) ||
    !limit(recipientLimit) || !count(recipientCount) || recipientCount > recipientLimit ||
    (state !== 'draft' && state !== 'scheduled' && state !== 'cancelled') || !time(createdAt) ||
    (scheduledFor !== null && !time(scheduledFor)) || (cancelledAt !== null && !time(cancelledAt)) ||
    (cancellationReason !== null && (typeof cancellationReason !== 'string' || cancellationReason.length > 500)) ||
    (state === 'scheduled' && !scheduledFor) || (state === 'cancelled' && (!cancelledAt || !cancellationReason))) throw invalid();
  const counts = apiObject(row.deliveryCounts);
  const deliveryCounts = statuses.map(status => {
    const value = counts[status];
    if (!count(value)) throw invalid();
    return { status, count: value };
  });
  if (deliveryCounts.reduce((sum, item) => sum + item.count, 0) !== recipientCount) throw invalid();
  return { id, subject, body, recipientLimit, state, recipientCount, createdAt, scheduledFor, cancelledAt, cancellationReason, deliveryCounts };
}

export function makeEmailCampaigns(request: Request) {
  function change(id: string, action: 'preview' | 'schedule' | 'cancel', body: unknown, signal: AbortSignal) {
    if (!systemId(id)) throw invalid();
    return request(campaigns + '/' + id + '/' + action, { method: 'POST', body, signal });
  }

  return {
    async readPreference(signal: AbortSignal) {
      return preference(await request(preferences, { signal }));
    },
    async savePreference(revision: number, emailOptIn: boolean, signal: AbortSignal) {
      if (!count(revision) || revision >= 2_147_483_647 || typeof emailOptIn !== 'boolean') throw invalid();
      const result = preference(await request(preferences, { method: 'PUT', body: { revision, emailOptIn }, signal }));
      if (result.emailOptIn !== emailOptIn || (result.revision !== revision && result.revision !== revision + 1)) throw invalid();
      return result;
    },
    async list(after: string | undefined, signal: AbortSignal) {
      if (after !== undefined && !systemId(after)) throw invalid();
      const { items: rows, nextCursor } = apiObject(await request(campaigns, { query: { after }, signal }));
      if (!Array.isArray(rows) || rows.length > 30 || (nextCursor !== null && (!systemId(nextCursor) || nextCursor === after))) throw invalid();
      const items = rows.map(row => campaign(row));
      if (new Set(items.map(row => row.id)).size !== items.length ||
        (nextCursor !== null && items.at(-1)?.id !== nextCursor)) throw invalid();
      return { items, nextCursor };
    },
    async create(draft: EmailDraft, signal: AbortSignal) {
      if (!systemId(draft.id) || !validEmailSubject(draft.subject) || !validEmailBody(draft.body) || !limit(draft.recipientLimit)) throw invalid();
      const result = campaign(await request(campaigns, { method: 'POST', body: draft, signal }), draft.id);
      if (result.subject !== draft.subject || result.body !== draft.body || result.recipientLimit !== draft.recipientLimit) throw invalid();
      return result;
    },
    async preview(row: EmailCampaign, signal: AbortSignal): Promise<AudiencePreview> {
      const data = apiObject(await change(row.id, 'preview', {}, signal));
      if (!count(data.recipientCount) || data.recipientCount > row.recipientLimit ||
        data.recipientLimit !== row.recipientLimit || !fingerprint(data.audienceFingerprint)) throw invalid();
      return { recipientCount: data.recipientCount, audienceFingerprint: data.audienceFingerprint };
    },
    async schedule(row: EmailCampaign, audience: AudiencePreview, scheduledFor: string, signal: AbortSignal) {
      if (row.state !== 'draft' || !time(scheduledFor) || !fingerprint(audience.audienceFingerprint) ||
        !count(audience.recipientCount) || audience.recipientCount < 1 || audience.recipientCount > row.recipientLimit) throw invalid();
      const result = campaign(await change(row.id, 'schedule', { scheduledFor, audienceFingerprint: audience.audienceFingerprint }, signal), row.id);
      if (result.state !== 'scheduled' || result.scheduledFor !== scheduledFor || result.recipientCount !== audience.recipientCount) throw invalid();
      return result;
    },
    async cancel(row: EmailCampaign, reason: string, signal: AbortSignal) {
      if (reason.length < 10 || reason.length > 500) throw invalid();
      const result = campaign(await change(row.id, 'cancel', { reason }, signal), row.id);
      if (result.state !== 'cancelled') throw invalid();
      return result;
    },
  };
}

export const connectedEmailCampaigns = configuredSessionApi ? makeEmailCampaigns(configuredSessionApi.request) : null;
