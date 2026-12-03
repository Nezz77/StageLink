import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { weightKeys, weightsError, type MatchWeights } from './aiEngine.ts';

export const adminPrompts = {
  bio: { title: 'Artist biography', fields: ['artist_name', 'genres', 'event_type'] },
  equipment: { title: 'Equipment specifications', fields: ['equipment_title', 'manufacturer'] },
  gig: { title: 'Artist gig post', fields: ['artist_name', 'performance', 'event_type'] },
} as const;
export type AdminPromptKey = keyof typeof adminPrompts;
export type MetricsPeriod = '24h' | '7d';
export type AIStatus = { status: 'ready' | 'unavailable'; configured: boolean; capabilities: string[]; version: string | null;
  readinessLatencyMs: number | null; redisLookups: { hits: number; misses: number } | null;
};
export type AIConfig = { revision: number; weights: MatchWeights; updatedAt: string };
export type AIMetrics = {
  period: MetricsPeriod; since: string; requests: number; succeeded: number; failed: number; refused: number;
  averageLatencyMs: number | null; inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null;
  models: { provider: string; model: string; requests: number }[];
};
export type PromptVersion = { version: number; body: string; reason: string; rolledBackFrom: number | null; createdAt: string };
export type AdminPrompt = { key: AdminPromptKey; revision: number; draft: string | null; current: PromptVersion };
export type PromptPreview = { resolved: string; modelStatus: 'succeeded' | 'unavailable' | 'failed' | 'refused'; output: string | { title: string; description: string } | null };
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected AI operations data.');
const integer = (value: unknown, min = 0): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const date = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const keyOf = (value: unknown): value is AdminPromptKey => typeof value === 'string' && Object.prototype.hasOwnProperty.call(adminPrompts, value);

function config(value: unknown): AIConfig {
  const { revision, weights, updatedAt } = apiObject(value);
  const fields = apiObject(weights);
  if (!integer(revision, 1) || !date(updatedAt) || Object.keys(fields).length !== weightKeys.length ||
      weightsError(fields as MatchWeights)) throw invalid();
  return { revision, weights: fields as MatchWeights, updatedAt };
}

function version(value: unknown): PromptVersion {
  const { version, body, reason, rolledBackFrom, createdAt } = apiObject(value);
  if (!integer(version, 1) || !text(body, 3000) || !text(reason, 500) ||
      (rolledBackFrom !== null && !integer(rolledBackFrom, 1)) || !date(createdAt)) throw invalid();
  return { version, body, reason, rolledBackFrom, createdAt };
}

function prompt(value: unknown): AdminPrompt {
  const { key, revision, draft, current } = apiObject(value);
  if (!keyOf(key) || !integer(revision, 1) || (draft !== null && !text(draft, 3000))) throw invalid();
  return { key, revision, draft, current: version(current) };
}

export function validateAdminPrompt(key: AdminPromptKey, value: string) {
  if (value.trim().length < 20 || value.length > 3000) return 'Use 20–3,000 characters.';
  const given = new Set([...value.matchAll(/{{([a-z_]+)}}/g)].map(match => match[1]));
  const required = adminPrompts[key].fields;
  return given.size !== required.length || required.some(field => !given.has(field)) || /{{|}}/.test(value.replace(/{{([a-z_]+)}}/g, ''))
    ? 'Include every required placeholder and remove unsupported placeholders.' : '';
}

export function makeAdminAI(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  const endpoint = 'admin/ai/';
  async function mutate(current: AdminPrompt, action: 'draft' | 'publish' | 'rollback', extra: object, signal: AbortSignal) {
    const result = prompt(await request(endpoint + 'prompts/' + current.key + '/' + action,
      { method: action === 'draft' ? 'PUT' : 'POST', body: { expectedRevision: current.revision, ...extra }, signal }));
    if (result.key !== current.key || result.revision < current.revision) throw invalid();
    return result;
  }
  return {
    async status(signal: AbortSignal): Promise<AIStatus> {
      const { status, configured, capabilities, version, readinessLatencyMs = null, redisLookups = null } =
        apiObject(await request(endpoint + 'status', { signal }));
      if ((status !== 'ready' && status !== 'unavailable') || typeof configured !== 'boolean' ||
          !Array.isArray(capabilities) || capabilities.length > 20 || !capabilities.every(capability => text(capability, 64)) ||
          (version !== null && !text(version, 40)) || (status === 'ready' && !configured)) throw invalid();
      if (readinessLatencyMs !== null && (!integer(readinessLatencyMs) || status !== 'ready')) throw invalid();
      const lookups = redisLookups === null ? null : apiObject(redisLookups);
      const hits = lookups?.hits, misses = lookups?.misses;
      if (lookups && (!integer(hits) || !integer(misses))) throw invalid();
      return { status, configured, capabilities, version, readinessLatencyMs,
        redisLookups: integer(hits) && integer(misses) ? { hits, misses } : null };
    },
    async config(signal: AbortSignal) { return config(await request(endpoint + 'config', { signal })); },
    async saveWeights(current: AIConfig, weights: MatchWeights, signal: AbortSignal) {
      const result = config(await request(endpoint + 'config', { method: 'PUT', body: { expectedRevision: current.revision, weights }, signal }));
      if (result.revision < current.revision || weightKeys.some(key => result.weights[key] !== weights[key])) throw invalid();
      return result;
    },
    async metrics(period: MetricsPeriod, signal: AbortSignal): Promise<AIMetrics> {
      const row = apiObject(await request(endpoint + 'metrics', { query: { period }, signal }));
      const { since, requests, succeeded, failed, refused, averageLatencyMs, inputTokens, outputTokens, cachedInputTokens } = row;
      if (row.period !== period || !date(since) || !integer(requests) || !integer(succeeded) || !integer(failed) || !integer(refused) ||
          succeeded + failed + refused !== requests || !Array.isArray(row.models) ||
          (averageLatencyMs !== null && (typeof averageLatencyMs !== 'number' || !Number.isFinite(averageLatencyMs) || averageLatencyMs < 0)) ||
          (inputTokens !== null && !integer(inputTokens)) || (outputTokens !== null && !integer(outputTokens)) ||
          (cachedInputTokens !== null && !integer(cachedInputTokens))) throw invalid();
      const models = row.models.map(model => {
        const { provider, model: name, requests } = apiObject(model);
        if (!text(provider, 100) || !text(name, 100) || !integer(requests, 1)) throw invalid();
        return { provider, model: name, requests };
      });
      if (models.reduce((sum, entry) => sum + entry.requests, 0) !== requests) throw invalid();
      return { period, since, requests, succeeded, failed, refused, averageLatencyMs, inputTokens, outputTokens, cachedInputTokens, models };
    },
    async templates(signal: AbortSignal) {
      const { items } = apiObject(await request(endpoint + 'prompts', { signal }));
      if (!Array.isArray(items) || items.length !== 3) throw invalid();
      const prompts = items.map(prompt);
      if (new Set(prompts.map(p => p.key)).size !== 3) throw invalid();
      return prompts;
    },
    async history(key: AdminPromptKey, beforeVersion: number | undefined, signal: AbortSignal) {
      const { items, nextVersion } = apiObject(await request(endpoint + 'prompts/' + key + '/versions', { query: { beforeVersion }, signal }));
      if (!Array.isArray(items) || items.length > 30 || (nextVersion !== null && (!integer(nextVersion, 1) || nextVersion === beforeVersion))) throw invalid();
      const versions = items.map(version);
      if (versions.some((entry, i) => i > 0 && entry.version >= versions[i - 1].version) ||
          (nextVersion !== null && versions[versions.length - 1]?.version !== nextVersion)) throw invalid();
      return { versions, nextVersion };
    },
    async preview(key: AdminPromptKey, body: string, fields: Record<string, string>, generate: boolean, signal: AbortSignal): Promise<PromptPreview> {
      const { resolved, output, modelStatus } = apiObject(await request(endpoint + 'prompts/' + key + '/preview',
        { method: 'POST', body: { body, fields, generate }, signal }));
      if (!text(resolved, 6000) || (modelStatus !== 'succeeded' && modelStatus !== 'unavailable' && modelStatus !== 'failed' && modelStatus !== 'refused')) throw invalid();
      if (modelStatus !== 'succeeded') {
        if (output !== null) throw invalid();
        return { resolved, modelStatus, output };
      }
      if (key !== 'gig' && text(output, 1600)) return { resolved, modelStatus, output };
      const { title, description } = apiObject(output);
      if (key !== 'gig' || !text(title, 120) || !text(description, 1600)) throw invalid();
      return { resolved, modelStatus, output: { title, description } };
    },
    draft(current: AdminPrompt, body: string | null, signal: AbortSignal) { return mutate(current, 'draft', { body }, signal); },
    publish(current: AdminPrompt, reason: string, signal: AbortSignal) { return mutate(current, 'publish', { reason }, signal); },
    rollback(current: AdminPrompt, version: number, reason: string, signal: AbortSignal) { return mutate(current, 'rollback', { version, reason }, signal); },
  };
}

export const connectedAdminAI = configuredSessionApi ? makeAdminAI(configuredSessionApi.request) : null;
