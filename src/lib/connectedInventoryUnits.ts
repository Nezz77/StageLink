import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const inventoryStates = {
  available: 'Available', out: 'Out on rental', inspection: 'Awaiting inspection',
  maintenance: 'Maintenance', quarantined: 'Quarantined', retired: 'Retired',
} as const;
export type InventoryStatus = keyof typeof inventoryStates;
const destinations: Record<InventoryStatus, readonly InventoryStatus[]> = {
  available: ['out', 'maintenance', 'quarantined', 'retired'],
  out: ['inspection'],
  inspection: ['available', 'maintenance', 'quarantined', 'retired'],
  maintenance: ['available', 'quarantined', 'retired'],
  quarantined: ['inspection', 'maintenance', 'retired'],
  retired: [],
};
export function inventoryDestinations(status: InventoryStatus, published: boolean) {
  return destinations[status].filter(next => published || next !== 'out');
}

type Custody = { custodyReference: string | null; dueAt: string | null };
export type InventoryUnit = Custody & {
  id: string; listingId: string; serial: string; revision: number; status: InventoryStatus; updatedAt: string; overdue: boolean;
};
export type InventoryMovement = Custody & {
  id: string; unitId: string; revision: number; fromStatus: InventoryStatus | null; toStatus: InventoryStatus; reason: string; createdAt: string;
};
export type UnitChange =
  | { status: Exclude<InventoryStatus, 'out'>; reason: string }
  | { status: 'out'; reason: string; custodyReference: string; dueAt: string };

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const cursor = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n;
const status = (value: unknown): value is InventoryStatus => typeof value === 'string' && Object.prototype.hasOwnProperty.call(inventoryStates, value);
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
const short = (value: unknown, max: number): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= max;
const serialCode = /^[A-Z0-9][A-Z0-9 ._/-]{0,99}$/;
export function normalizeSerial(value: string) {
  const serial = value.trim().toUpperCase();
  return serialCode.test(serial) ? serial : null;
}
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected equipment unit information.');

function unit(value: unknown, listingId: string): InventoryUnit {
  const row = apiObject(value);
  if (!isId(row.id) || row.listingId !== listingId || typeof row.serial !== 'string' || !serialCode.test(row.serial) ||
      !revision(row.revision) || !status(row.status) || !stamp(row.updatedAt) || typeof row.overdue !== 'boolean' ||
      (row.status === 'out' ? (!short(row.custodyReference, 120) || !stamp(row.dueAt))
        : (row.custodyReference !== null || row.dueAt !== null || row.overdue))) throw invalid();
  return { id: row.id, listingId, serial: row.serial, revision: row.revision, status: row.status, updatedAt: row.updatedAt,
    overdue: row.overdue, custodyReference: row.custodyReference as string | null, dueAt: row.dueAt as string | null };
}
function movement(value: unknown, unitId: string): InventoryMovement {
  const row = apiObject(value);
  if (!cursor(row.id) || row.unitId !== unitId || !revision(row.revision) || !status(row.toStatus) ||
      (row.fromStatus !== null && !status(row.fromStatus)) || !short(row.reason, 500) || !stamp(row.createdAt) ||
      (row.custodyReference !== null && !short(row.custodyReference, 120)) || (row.dueAt !== null && !stamp(row.dueAt))) throw invalid();
  return { id: row.id, unitId, revision: row.revision, toStatus: row.toStatus, fromStatus: row.fromStatus,
    reason: row.reason, createdAt: row.createdAt, custodyReference: row.custodyReference, dueAt: row.dueAt };
}

export function makeInventoryUnits(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  const base = 'me/inventory-units';
  return {
    async list(listingId: string, after: string | undefined, signal: AbortSignal) {
      if (!isId(listingId) || (after !== undefined && !isId(after))) throw invalid();
      const row = apiObject(await request(base, { query: { listingId, cursor: after }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 50 || (row.nextCursor !== null && (!isId(row.nextCursor) || row.nextCursor === after))) throw invalid();
      const items = row.items.map(item => unit(item, listingId));
      if (new Set(items.map(item => item.id)).size !== items.length ||
          (row.nextCursor !== null && row.nextCursor !== items[items.length - 1]?.id)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
    async register(listingId: string, label: string, signal: AbortSignal) {
      const serial = normalizeSerial(label);
      if (!isId(listingId) || !serial) throw invalid();
      const result = unit(await request(base, { method: 'POST', body: { listingId, serial }, signal }), listingId);
      if (result.serial !== serial || result.revision !== 1 || result.status !== 'available') throw invalid();
      return result;
    },
    async move(current: InventoryUnit, change: UnitChange, signal: AbortSignal) {
      const reason = change.reason.trim();
      if (!isId(current.id) || !isId(current.listingId) || !status(current.status) || !revision(current.revision) ||
          !destinations[current.status].includes(change.status) || !short(reason, 500) ||
          (change.status === 'out' && (!short(change.custodyReference.trim(), 120) || !stamp(change.dueAt)))) throw invalid();
      const body = { status: change.status, reason, revision: current.revision,
        ...(change.status === 'out' ? { custodyReference: change.custodyReference.trim(), dueAt: change.dueAt } : {}) };
      const result = unit(await request(base + '/' + current.id, { method: 'PATCH', body, signal }), current.listingId);
      if (result.id !== current.id || result.serial !== current.serial || result.revision !== current.revision + 1 ||
          result.status !== change.status || (change.status === 'out' &&
            (result.custodyReference !== body.custodyReference || Date.parse(result.dueAt!) !== Date.parse(change.dueAt)))) throw invalid();
      return result;
    },
    async history(unitId: string, before: string | undefined, signal: AbortSignal) {
      if (!isId(unitId) || (before !== undefined && !cursor(before))) throw invalid();
      const row = apiObject(await request('me/inventory-movements', { query: { unitId, cursor: before }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 50 || (row.nextCursor !== null && !cursor(row.nextCursor))) throw invalid();
      const items = row.items.map(item => movement(item, unitId));
      if (items.some((item, index) => (index > 0 && BigInt(item.id) >= BigInt(items[index - 1].id)) ||
          (before !== undefined && BigInt(item.id) >= BigInt(before))) ||
          (row.nextCursor !== null && row.nextCursor !== items[items.length - 1]?.id)) throw invalid();
      return { items, nextCursor: row.nextCursor };
    },
  };
}

export const inventoryUnits = configuredSessionApi ? makeInventoryUnits(configuredSessionApi.request) : null;
