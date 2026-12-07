import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import type { BookingSummary } from './connectedBookings.ts';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === 'string' && uuid.test(value);
const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const maxMinor = 2_147_483_647;
const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected booking lifecycle details.');

type Decision = 'accepted' | 'declined';
const decision = (value: unknown): value is Decision => value === 'accepted' || value === 'declined';
type BookingParticipant = Pick<BookingSummary, 'id' | 'providerId' | 'customerId' | 'kind'>;
const participant = (booking: BookingParticipant, actor: unknown): actor is string =>
  isId(actor) && (actor === booking.providerId || actor === booking.customerId);

export type OvertimeProposal = {
  id: string; version: number; proposedBy: string; minutes: number; amountMinor: number;
  status: Decision | 'pending'; createdAt: string;
};
export type BookingCompletion = {
  reportedAt: string; verifiedAt: string | null; originalMinor: number; overtimeMinor: number; overtimeMinutes: number;
  advanceMinor: number; balanceMinor: number; platformFeeMinor: number;
};

export function readBookingCompletion(value: unknown, bookingId: string, reporterId?: string): BookingCompletion {
  const row = apiObject(value);
  if (row.bookingId !== bookingId || !isId(row.reportedBy) || (reporterId && row.reportedBy !== reporterId) ||
      row.currency !== 'LKR' || !isDate(row.reportedAt) || (row.verifiedAt !== null && !isDate(row.verifiedAt)) ||
      !integer(row.originalMinor, 1, maxMinor) || !integer(row.advanceMinor, 1, row.originalMinor) ||
      !integer(row.overtimeMinor, 0, maxMinor - row.originalMinor) || !integer(row.overtimeMinutes, 0, 1440) ||
      !integer(row.balanceMinor, 0, maxMinor) || !integer(row.platformFeeMinor, 0, row.originalMinor) ||
      row.balanceMinor !== row.originalMinor + row.overtimeMinor - row.advanceMinor) throw invalid();
  return { reportedAt: row.reportedAt, verifiedAt: row.verifiedAt, originalMinor: row.originalMinor,
    advanceMinor: row.advanceMinor, overtimeMinor: row.overtimeMinor, overtimeMinutes: row.overtimeMinutes,
    balanceMinor: row.balanceMinor, platformFeeMinor: row.platformFeeMinor };
}

function overtime(value: unknown, booking: BookingParticipant): OvertimeProposal {
  const row = apiObject(value);
  if (row.bookingId !== booking.id || row.currency !== 'LKR' || !isId(row.id) || !participant(booking, row.proposedBy) ||
      !integer(row.version, 1, maxMinor) || !integer(row.minutes, 1, 1440) || !integer(row.amountMinor, 100, 100_000_000) ||
      !isDate(row.createdAt) || (row.status !== 'pending' && !decision(row.status))) throw invalid();
  return { id: row.id, version: row.version, proposedBy: row.proposedBy, minutes: row.minutes, amountMinor: row.amountMinor,
    status: row.status, createdAt: row.createdAt };
}

function lifecyclePath(booking: BookingParticipant, name: 'check-ins' | 'completion' | 'overtime') {
  if (!isId(booking.id)) throw invalid();
  return 'bookings/' + booking.id + '/' + name;
}

export function makeBookingLifecycle(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  return {
    async checkIn(booking: BookingParticipant, actor: string, signal: AbortSignal) {
      if (!participant(booking, actor) || actor !== booking.providerId) throw invalid();
      const row = apiObject(await request(lifecyclePath(booking, 'check-ins'), {
        method: 'POST', body: { confirmed: true }, signal,
      }));
      if (row.bookingId !== booking.id || row.recordedBy !== actor || row.method !== 'manual' || !isDate(row.recordedAt)) throw invalid();
      return row.recordedAt;
    },
    async report(booking: BookingParticipant, actor: string, signal: AbortSignal): Promise<BookingCompletion> {
      if (!participant(booking, actor) || actor !== booking.providerId) throw invalid();
      const row = await request(lifecyclePath(booking, 'completion'), {
        method: 'POST', body: { confirmed: true }, signal,
      });
      return readBookingCompletion(row, booking.id, actor);
    },
    async history(booking: BookingParticipant, beforeVersion: number | undefined, signal: AbortSignal) {
      if (booking.kind !== 'gig' || (beforeVersion !== undefined && !integer(beforeVersion, 1, maxMinor))) throw invalid();
      const row = apiObject(await request(lifecyclePath(booking, 'overtime'), { query: { beforeVersion }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || (row.nextVersion !== null &&
          (!integer(row.nextVersion, 1, maxMinor) || (beforeVersion !== undefined && row.nextVersion >= beforeVersion)))) throw invalid();
      const items = row.items.map(value => overtime(value, booking));
      if (new Set(items.map(item => item.id)).size !== items.length ||
          items.some((item, index) => item.version >= (index ? items[index - 1].version : beforeVersion ?? maxMinor + 1)) ||
          (row.nextVersion !== null && row.nextVersion !== items.at(-1)?.version)) throw invalid();
      return { items, nextVersion: row.nextVersion };
    },
    async propose(booking: BookingParticipant, actor: string, requestKey: string, minutes: number, amountMinor: number, signal: AbortSignal) {
      if (booking.kind !== 'gig' || !participant(booking, actor) || !isId(requestKey) ||
          !integer(minutes, 1, 1440) || !integer(amountMinor, 100, 100_000_000)) throw invalid();
      const row = overtime(await request(lifecyclePath(booking, 'overtime'), {
        method: 'POST', body: { requestKey, minutes, amountMinor }, signal,
      }), booking);
      if (row.proposedBy !== actor || row.minutes !== minutes || row.amountMinor !== amountMinor) throw invalid();
      return row;
    },
    async decide(booking: BookingParticipant, proposal: OvertimeProposal, actor: string, outcome: Decision, signal: AbortSignal) {
      if (booking.kind !== 'gig' || !participant(booking, actor) || !participant(booking, proposal.proposedBy) ||
          actor === proposal.proposedBy || !isId(proposal.id) || proposal.status !== 'pending' || !decision(outcome)) throw invalid();
      const result = apiObject(await request('overtime/' + proposal.id + '/decisions', { method: 'POST', body: { decision: outcome }, signal }));
      const row = overtime(result, booking);
      if (row.id !== proposal.id || row.version !== proposal.version || row.proposedBy !== proposal.proposedBy ||
          row.minutes !== proposal.minutes || row.amountMinor !== proposal.amountMinor ||
          row.status !== outcome || result.decidedBy !== actor || !isDate(result.decidedAt)) throw invalid();
      return row;
    },
  };
}

export const bookingLifecycle = configuredSessionApi ? makeBookingLifecycle(configuredSessionApi.request) : null;
