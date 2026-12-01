import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, configuredApiOrigin, createApiTransport, type ApiRequest } from './apiTransport.ts';
import type { CatalogKind } from './connectedMarketplace.ts';
import type { BookingState } from './connectedBookings.ts';

const packageIds = ['standard', 'deluxe', 'vip'] as const;
export const rentalUnits = { hour: 60, day: 1440, week: 10080 } as const;
export type RentalUnit = keyof typeof rentalUnits;
type PackageId = typeof packageIds[number];
export type GigPackage = {
  id: PackageId; title: string; durationMinutes: number; basePriceMinor: number | null;
  addons: { id: string; title: string; priceMinor: number }[];
};
export type RentalSelection = { kind: 'equipment' | 'venue' | 'bundle'; version: number; venueCapacity: number | null;
  rates: { unit: RentalUnit; amountMinor: number }[];
};
export type Selection = {
  targetKind: CatalogKind; targetId: string; targetVersion: number; startsAt: string; endsAt: string;
  quantity: number; packageId?: PackageId; addonIds?: string[]; rateUnit?: RentalUnit; guestCount?: number;
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected booking information.');
const int = (value: unknown, max: number, min = 1): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

export function sriLankaTime(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const time = new Date(value + ':00+05:30');
  if (!Number.isFinite(time.getTime())) return null;
  return new Date(time.getTime() + 330 * 60_000).toISOString().slice(0, 16) === value ? time : null;
}

export function readRentalSelection(row: Record<string, unknown>): RentalSelection | null {
  const { kind, version, hourlyRateMinor, dailyRateMinor, weeklyRateMinor, venueCapacity } = row;
  if ((kind !== 'equipment' && kind !== 'venue' && kind !== 'bundle') || !int(version, 2_147_483_647) ||
    !int(dailyRateMinor, 100_000_000) || (hourlyRateMinor !== null && !int(hourlyRateMinor, 100_000_000)) ||
    (weeklyRateMinor !== null && !int(weeklyRateMinor, 100_000_000)) ||
    (kind === 'venue' ? !int(venueCapacity, 100_000) : venueCapacity !== null)) return null;
  return { kind, version, venueCapacity: kind === 'venue' ? venueCapacity as number : null,
    rates: [
      ...(typeof hourlyRateMinor === 'number' ? [{ unit: 'hour' as const, amountMinor: hourlyRateMinor }] : []),
      { unit: 'day' as const, amountMinor: dailyRateMinor },
      ...(typeof weeklyRateMinor === 'number' ? [{ unit: 'week' as const, amountMinor: weeklyRateMinor }] : []),
    ],
  };
}

function gig(value: unknown, id: string) {
  const row = apiObject(value);
  if (row.id !== id || row.currency !== 'LKR' || !int(row.version, 2_147_483_647) ||
    !Array.isArray(row.packages) || ![0, 3].includes(row.packages.length)) throw invalid();
  const packages: GigPackage[] = row.packages.map((item, index) => {
    const tier = apiObject(item);
    const expected = packageIds[index]!;
    const basePriceMinor = tier.basePriceMinor;
    if (tier.id !== expected || typeof tier.title !== 'string' || !tier.title.trim() || !int(tier.durationMinutes, 720, 30) ||
      tier.durationMinutes % 15 !== 0 || (basePriceMinor !== null && !int(basePriceMinor, 100_000_000)) ||
      (basePriceMinor === null && expected !== 'vip') ||
      !Array.isArray(tier.addons) || tier.addons.length > 3) throw invalid();
    const addons = tier.addons.map(input => {
      const addon = apiObject(input);
      if (typeof addon.id !== 'string' || !/^[a-z0-9-]{1,24}$/.test(addon.id) || typeof addon.title !== 'string' ||
        !addon.title.trim() || !int(addon.priceMinor, 100_000_000)) throw invalid();
      return { id: addon.id, title: addon.title, priceMinor: addon.priceMinor };
    });
    if (new Set(addons.map(addon => addon.id)).size !== addons.length) throw invalid();
    return { id: expected, title: tier.title, durationMinutes: tier.durationMinutes, basePriceMinor, addons };
  });
  return { version: row.version, packages };
}

export function makeBookingRequests(
  publicRequest: (path: string, options?: ApiRequest) => Promise<unknown>,
  authenticated: (path: string, options?: ApiRequest) => Promise<unknown>,
) {
  return {
    async gig(id: string, signal: AbortSignal) {
      if (!uuid.test(id)) throw invalid();
      return gig(await publicRequest('listings/' + id, { signal }), id);
    },
    async check(selection: Selection, signal: AbortSignal) {
      const { targetId, addonIds, ...query } = selection;
      if (!uuid.test(targetId)) throw invalid();
      const row = apiObject(await publicRequest('listings/' + targetId + '/availability', { query: { ...query, addonIds: addonIds?.join(',') || undefined }, signal }));
      if (typeof row.available !== 'boolean') throw invalid();
      if (row.stock === undefined) return { available: row.available, stock: null };
      const stock = apiObject(row.stock);
      if (selection.targetKind !== 'rental' || !int(stock.totalUnits, 100_000, 0) || !int(stock.reservedUnits, 100_000, 0) ||
        !int(stock.availableUnits, 100_000, 0) || stock.availableUnits !== Math.max(0, stock.totalUnits - stock.reservedUnits) ||
        row.available !== (selection.quantity <= stock.availableUnits)) throw invalid();
      return { available: row.available, stock: { totalUnits: stock.totalUnits, reservedUnits: stock.reservedUnits, availableUnits: stock.availableUnits } };
    },
    async submit(selection: Selection, requestKey: string, accountId: string, signal: AbortSignal) {
      if (!uuid.test(selection.targetId) || !uuid.test(requestKey) || !uuid.test(accountId)) throw invalid();
      const row = apiObject(await authenticated('bookings', { method: 'POST', body: { ...selection, requestKey }, signal }));
      if (typeof row.id !== 'string' || !uuid.test(row.id) || row.customerId !== accountId ||
        row.targetKind !== selection.targetKind || row.targetId !== selection.targetId || row.targetVersion !== selection.targetVersion ||
        row.startsAt !== selection.startsAt || row.endsAt !== selection.endsAt ||
        (row.state !== 'held' && row.state !== 'accepted' && row.state !== 'agreed' &&
          row.state !== 'rejected' && row.state !== 'expired' && row.state !== 'cancelled') ||
        typeof row.holdExpiresAt !== 'string' || !Number.isFinite(Date.parse(row.holdExpiresAt))) throw invalid();
      return { id: row.id, state: row.state as BookingState, holdExpiresAt: row.holdExpiresAt };
    },
  };
}
const transport = configuredApiOrigin ? createApiTransport(configuredApiOrigin, fetch, 'same-origin') : null;
export const connectedBookingRequests = transport && configuredSessionApi ? makeBookingRequests(transport.request, configuredSessionApi.request) : null;
