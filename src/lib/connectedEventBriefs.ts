import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export type EventBriefRequirement = {
  category: 'artist' | 'equipment' | 'venue';
  description: string;
  quantity: number;
};
export type EventBriefLocation = { latitude: number; longitude: number; radiusKm: number };
export type EventBriefInput = {
  title: string;
  description: string;
  eventDate: string;
  eventType?: string | null;
  eventTime?: string | null;
  city: string;
  budgetMinor: number;
  requirements: EventBriefRequirement[];
  location?: EventBriefLocation | null;
};
export type EventBrief = Omit<EventBriefInput, 'location'> & {
  id: string;
  revision: number;
  currency: 'LKR';
  location?: EventBriefLocation;
  createdAt: string;
  updatedAt: string;
};
export type EventRecommendationItem = {
  gigId: string;
  version: number;
  score: number;
  priceMinor: number;
  city: string;
  rating: number | null;
  reviewCount: number;
  currentVersion: boolean;
};
export type EventRentalRecommendationItem = Omit<EventRecommendationItem, 'gigId'> & {
  listingId: string;
  kind: 'equipment' | 'bundle';
  title: string;
  quantity: number;
  matchedRequirements: number;
};
export type EventRecommendationProvider = 'gemini' | 'openai';
type EventRecommendationProvenance = {
  model: string;
  listingInputVersion: string;
  briefInputVersion: string;
  semanticWeight: number;
};
type RecommendationRanking =
  | { method: 'weighted_catalog_v1'; semantic?: never }
  | { method: 'semantic_hybrid_v1'; semantic: EventRecommendationProvenance };

export type EventRecommendation = RecommendationRanking & {
  id: string;
  briefId: string;
  briefRevision: number;
  weightsRevision: number;
  currency: 'LKR';
  createdAt: string;
  items: EventRecommendationItem[];
  rentalItems?: EventRentalRecommendationItem[];
};

const maxRevision = 2_147_483_647;
const briefPageSize = 30;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const inRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const int = (value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number =>
  inRange(value, min, max) && Number.isInteger(value);
const hasText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const timestamp = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const eventDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned an unexpected event planning response.');
const invalidRequest = () => new ApiError(0, 'INVALID_EVENT_BRIEF', 'Check the event brief and try again.');

function idForRequest(value: string) {
  if (!isId(value)) throw invalidRequest();
  return value.toLowerCase();
}

function revisionForRequest(revision: number) {
  if (!int(revision, 1, maxRevision)) throw invalidRequest();
  return revision;
}

function parseRequirement(value: unknown): EventBriefRequirement {
  const { category, description, quantity } = apiObject(value);
  if ((category !== 'artist' && category !== 'equipment' && category !== 'venue') ||
      !hasText(description, 300) || !int(quantity, 1, 1_000)) throw invalid();
  return { category, description, quantity };
}

function parseLocation(value: unknown): EventBriefLocation {
  const { latitude, longitude, radiusKm } = apiObject(value);
  if (!inRange(latitude, -90, 90) || !inRange(longitude, -180, 180) || !int(radiusKm, 1, 500)) throw invalid();
  return { latitude, longitude, radiusKm };
}

function parseBrief(value: unknown): EventBrief {
  const { id, revision, currency, title, description, city, budgetMinor, requirements,
    eventDate: date, eventType, eventTime, location, createdAt, updatedAt } = apiObject(value);
  if (!isId(id) || !int(revision, 1, maxRevision) || currency !== 'LKR' || !hasText(title, 120) ||
      !hasText(description, 2_000) || !hasText(city, 100) || !eventDate(date) || !int(budgetMinor, 1, maxRevision) ||
      (eventType != null && !hasText(eventType, 80)) ||
      (eventTime != null && (typeof eventTime !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(eventTime))) ||
      !Array.isArray(requirements) || requirements.length > 25 || !timestamp(createdAt) || !timestamp(updatedAt)) throw invalid();
  return { id: id.toLowerCase(), revision, currency, title, description, city, budgetMinor, eventDate: date,
    requirements: requirements.map(parseRequirement), createdAt, updatedAt,
    ...(eventType === undefined ? {} : { eventType }),
    ...(eventTime === undefined ? {} : { eventTime }),
    ...(location === undefined ? {} : { location: parseLocation(location) }) };
}

function parseMatch({ version, score, priceMinor, city, rating, reviewCount, currentVersion }: Record<string, unknown>) {
  if (!int(version, 1, maxRevision) || !inRange(score, 0, 100) || !int(priceMinor, 1) ||
      typeof city !== 'string' || (rating !== null && !inRange(rating, 1, 5)) || !int(reviewCount, 0) ||
      typeof currentVersion !== 'boolean') throw invalid();
  return { version, score, priceMinor, city, rating, reviewCount, currentVersion };
}

function parseRecommendationItem(value: unknown): EventRecommendationItem {
  const row = apiObject(value);
  if (!isId(row.gigId)) throw invalid();
  return { gigId: row.gigId.toLowerCase(), ...parseMatch(row) };
}

function parseRentalItems(value: unknown): EventRentalRecommendationItem[] {
  if (!Array.isArray(value) || value.length > 3) throw invalid();
  const items = value.map((value): EventRentalRecommendationItem => {
    const row = apiObject(value);
    const { listingId, kind, title, quantity, matchedRequirements } = row;
    if (!isId(listingId) || (kind !== 'equipment' && kind !== 'bundle') || !hasText(title, 120) ||
      !int(quantity, 1, 100_000) || !int(matchedRequirements, 1, 25)) throw invalid();
    return { listingId: listingId.toLowerCase(), kind, title, quantity, matchedRequirements, ...parseMatch(row) };
  });
  if (new Set(items.map(item => item.listingId)).size !== items.length) throw invalid();
  return items;
}

const isRecommendationProvider = (value: unknown): value is EventRecommendationProvider =>
  value === 'gemini' || value === 'openai';

function parseRanking(method: unknown, semantic: unknown): RecommendationRanking {
  if (method === 'weighted_catalog_v1' && semantic === undefined) return { method };
  if (method !== 'semantic_hybrid_v1') throw invalid();
  const { model, listingInputVersion, briefInputVersion, semanticWeight } = apiObject(semantic);
  if (!hasText(model, 120) || !hasText(listingInputVersion, 120) || !hasText(briefInputVersion, 120) ||
      !inRange(semanticWeight, 1, 100)) throw invalid();
  return { method, semantic: { model, listingInputVersion, briefInputVersion, semanticWeight } };
}

function parseRecommendation(value: unknown): EventRecommendation {
  const { id, briefId, briefRevision, weightsRevision, method, semantic, currency, createdAt, items, rentalItems } = apiObject(value);
  if (!isId(id) || !isId(briefId) || !int(briefRevision, 1, maxRevision) || !int(weightsRevision, 1, maxRevision) ||
      currency !== 'LKR' || !timestamp(createdAt) || !Array.isArray(items) || items.length > 3) throw invalid();
  const results = items.map(parseRecommendationItem);
  if (new Set(results.map(item => item.gigId)).size !== results.length) throw invalid();
  return { id: id.toLowerCase(), briefId: briefId.toLowerCase(), briefRevision, weightsRevision, currency,
    createdAt, items: results, ...parseRanking(method, semantic),
    ...(rentalItems === undefined ? {} : { rentalItems: parseRentalItems(rentalItems) }) };
}

function briefBody(input: Partial<EventBriefInput>) {
  const { title, description, eventDate, eventType, eventTime, city, budgetMinor, requirements, location } = input;
  return {
    title, description, eventDate, city, budgetMinor,
    ...(eventType === undefined ? {} : { eventType }),
    ...(eventTime === undefined ? {} : { eventTime }),
    requirements: requirements?.map(({ category, description, quantity }) => ({ category, description, quantity })),
    location: location ? { latitude: location.latitude, longitude: location.longitude, radiusKm: location.radiusKm } : location,
  };
}

export function makeConnectedEventBriefs(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async list(cursor?: string, signal?: AbortSignal) {
      const after = cursor === undefined ? undefined : idForRequest(cursor);
      const page = apiObject(await request('me/event-posts', { query: { cursor: after }, signal }));
      if (!Array.isArray(page.items) || page.items.length > briefPageSize) throw invalid();
      const items = page.items.map(parseBrief);
      if (items.some((item, index) => {
        const previous = items[index - 1]?.id ?? after;
        return previous !== undefined && item.id <= previous;
      })) throw invalid();
      const nextCursor = page.nextCursor;
      if (nextCursor !== null &&
          (!isId(nextCursor) || items.length !== briefPageSize || nextCursor.toLowerCase() !== items.at(-1)?.id)) throw invalid();
      return { items, nextCursor: nextCursor?.toLowerCase() ?? null };
    },
    async get(id: string, signal?: AbortSignal) {
      const briefId = idForRequest(id);
      const brief = parseBrief(await request('event-posts/' + briefId, { signal }));
      if (brief.id !== briefId) throw invalid();
      return brief;
    },
    async create(input: EventBriefInput, signal?: AbortSignal) {
      const brief = parseBrief(await request('event-posts', { method: 'POST', body: { ...briefBody(input), currency: 'LKR' }, signal }));
      if (brief.revision !== 1) throw invalid();
      return brief;
    },
    async update(id: string, revision: number, input: Partial<EventBriefInput>, signal?: AbortSignal) {
      const briefId = idForRequest(id);
      const brief = parseBrief(await request('event-posts/' + briefId, {
        method: 'PATCH', body: { ...briefBody(input), revision: revisionForRequest(revision) }, signal,
      }));
      if (brief.id !== briefId || brief.revision !== revision + 1) throw invalid();
      return brief;
    },
    async remove(id: string, revision: number, signal?: AbortSignal) {
      const response = apiObject(await request('event-posts/' + idForRequest(id), {
        method: 'DELETE', body: { revision: revisionForRequest(revision) }, signal,
      }));
      if (response.deleted !== true) throw invalid();
    },
    async recommendationProvider(signal?: AbortSignal): Promise<EventRecommendationProvider | null> {
      try {
        const { semanticProvider } = apiObject(await request('recommendations/capabilities', { signal }));
        return isRecommendationProvider(semanticProvider) ? semanticProvider : null;
      } catch {
        // Older deployments can still provide weighted recommendations.
        return null;
      }
    },
    async recommend(id: string, expectedRevision: number, requestKey: string, genres?: string[], signal?: AbortSignal,
      semanticProvider?: EventRecommendationProvider) {
      const briefId = idForRequest(id);
      if (semanticProvider !== undefined && !isRecommendationProvider(semanticProvider)) throw invalidRequest();
      const result = parseRecommendation(await request('event-posts/' + briefId + '/recommendations', {
        method: 'POST', body: {
          expectedRevision: revisionForRequest(expectedRevision), requestKey: idForRequest(requestKey), genres,
          ...(semanticProvider ? { useSemantic: true, semanticProvider } : { useSemantic: false }),
        }, signal,
      }));
      if (result.briefId !== briefId || result.briefRevision !== expectedRevision ||
          (!semanticProvider && result.method === 'semantic_hybrid_v1')) throw invalid();
      return result;
    },
    async recommendation(id: string, signal?: AbortSignal) {
      const runId = idForRequest(id);
      const result = parseRecommendation(await request('recommendations/' + runId, { signal }));
      if (result.id !== runId) throw invalid();
      return result;
    },
  };
}

export const connectedEventBriefs = configuredSessionApi ? makeConnectedEventBriefs(configuredSessionApi.request) : null;
