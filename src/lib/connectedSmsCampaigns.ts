import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

const route = 'admin/sms-campaigns';
const statuses = ['queued', 'sending', 'accepted', 'delivered', 'failed', 'unknown', 'skipped'] as const;
export const deliveryLabels = {
  queued: 'Queued', sending: 'Sending', accepted: 'Accepted by provider', delivered: 'Delivered',
  failed: 'Failed', unknown: 'Outcome unknown', skipped: 'Skipped',
} as const;
type DeliveryStatus = typeof statuses[number];
export type Campaign = {
  id: string; body: string; message: string; recipientLimit: number; recipientCount: number;
  state: 'draft' | 'scheduled' | 'cancelled'; enabled: boolean; createdAt: string;
  scheduledFor: string | null; cancelledAt: string | null; cancellationReason: string | null;
  deliveryCounts: { status: DeliveryStatus; count: number }[];
};
export type AudiencePreview = { recipientCount: number; audienceFingerprint: string };
export type CampaignDraft = { id: string; body: string; recipientLimit: number };

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const isStamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const isLimit = (value: unknown): value is number => isCount(value) && value >= 1 && value <= 100;
const isFingerprint = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected campaign information.');

export const validCampaignBody = (text: string) => text.length >= 1 && text.length <= 100 && /^[A-Za-z0-9 .,!?"'():;@#$%&*+=_\/-]+$/.test(text);

export function campaignScheduleTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const time = new Date(value + ':00+05:30');
  if (!Number.isFinite(time.getTime())) return null;
  const local = new Date(time.getTime() + 330 * 60_000).toISOString().slice(0, 16);
  return local === value ? time.toISOString() : null;
}

function campaign(value: unknown, expectedId?: string): Campaign {
  const row = apiObject(value);
  const { id, body, message, recipientLimit, state, enabled, recipientCount, createdAt, scheduledFor, cancelledAt, cancellationReason } = row;
  if (!isId(id) || (expectedId && id !== expectedId) || typeof body !== 'string' || !validCampaignBody(body) ||
    typeof message !== 'string' || !message.length || message.length > 160 || !isLimit(recipientLimit) || !isCount(recipientCount) ||
    recipientCount > recipientLimit || (state !== 'draft' && state !== 'scheduled' && state !== 'cancelled') ||
    typeof enabled !== 'boolean' || !isStamp(createdAt) || (scheduledFor !== null && !isStamp(scheduledFor)) ||
    (cancelledAt !== null && !isStamp(cancelledAt)) || (cancellationReason !== null && (typeof cancellationReason !== 'string' || cancellationReason.length > 500)) ||
    (state === 'scheduled' && scheduledFor === null) || (state === 'cancelled' && (cancelledAt === null || cancellationReason === null))) throw invalid();
  const counts = apiObject(row.deliveryCounts);
  const deliveryCounts = statuses.map(status => {
    const count = counts[status];
    if (!isCount(count)) throw invalid();
    return { status, count };
  });
  if (deliveryCounts.reduce((sum, item) => sum + item.count, 0) !== recipientCount) throw invalid();
  return { id, body, message, recipientLimit, state, enabled, recipientCount, createdAt, scheduledFor, cancelledAt, cancellationReason, deliveryCounts };
}

export function makeSmsCampaigns(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  async function change(id: string, operation: 'preview' | 'schedule' | 'cancel', body: unknown, signal: AbortSignal) {
    if (!isId(id)) throw invalid();
    return request(route + '/' + id + '/' + operation, { method: 'POST', body, signal });
  }

  return {
    async list(after: string | undefined, signal: AbortSignal) {
      if (after !== undefined && !isId(after)) throw invalid();
      const row = apiObject(await request(route, { query: { after }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 ||
        (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === after))) throw invalid();
      const items = row.items.map(item => campaign(item));
      if (new Set(items.map(item => item.id)).size !== items.length ||
        (row.nextCursor !== null && items.at(-1)?.id !== row.nextCursor)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async create(draft: CampaignDraft, signal: AbortSignal) {
      if (!isId(draft.id) || !validCampaignBody(draft.body) || !isLimit(draft.recipientLimit)) throw invalid();
      const result = campaign(await request(route, { method: 'POST', body: draft, signal }), draft.id);
      if (result.body !== draft.body || result.recipientLimit !== draft.recipientLimit) throw invalid();
      return result;
    },
    async preview(row: Campaign, signal: AbortSignal): Promise<AudiencePreview> {
      const value = apiObject(await change(row.id, 'preview', {}, signal));
      if (!isCount(value.recipientCount) || value.recipientCount > row.recipientLimit ||
        value.recipientLimit !== row.recipientLimit || !isFingerprint(value.audienceFingerprint)) throw invalid();
      return { recipientCount: value.recipientCount, audienceFingerprint: value.audienceFingerprint };
    },
    async schedule(row: Campaign, audience: AudiencePreview, scheduledFor: string, signal: AbortSignal) {
      if (!row.enabled || row.state !== 'draft' || !isStamp(scheduledFor) || !isFingerprint(audience.audienceFingerprint) ||
        !isCount(audience.recipientCount) || audience.recipientCount < 1 || audience.recipientCount > row.recipientLimit) throw invalid();
      const result = campaign(await change(row.id, 'schedule', { scheduledFor, audienceFingerprint: audience.audienceFingerprint }, signal), row.id);
      if (result.state !== 'scheduled' || result.scheduledFor !== scheduledFor || result.recipientCount !== audience.recipientCount) throw invalid();
      return result;
    },
    async cancel(row: Campaign, reason: string, signal: AbortSignal) {
      if (row.state === 'cancelled' || reason.length < 10 || reason.length > 500) throw invalid();
      const result = campaign(await change(row.id, 'cancel', { reason }, signal), row.id);
      if (result.state !== 'cancelled') throw invalid();
      return result;
    },
  };
}
export const connectedSmsCampaigns = configuredSessionApi ? makeSmsCampaigns(configuredSessionApi.request) : null;
