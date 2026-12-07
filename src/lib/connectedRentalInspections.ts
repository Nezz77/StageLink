import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';

export const inspectionStages = {
  dispatch_draft: 'Dispatch checklist', dispatch_ack: 'Dispatch awaiting acknowledgment', out: 'Out on rental',
  return_draft: 'Return checklist', return_ack: 'Return awaiting acknowledgment', quarantined: 'Quarantined',
  clearance_draft: 'Clearance checklist', cleared: 'Equipment cleared', abandoned: 'Dispatch closed',
} as const;
export const conditions = { good: 'Good / working', worn: 'Worn', damaged: 'Damaged', missing: 'Missing' } as const;
export type Condition = keyof typeof conditions;
export type InspectionStage = keyof typeof inspectionStages;
export type InspectionPhase = 'dispatch' | 'return' | 'clearance';
export const checklistPhase: Partial<Record<InspectionStage, InspectionPhase>> = {
  dispatch_draft: 'dispatch', return_draft: 'return', clearance_draft: 'clearance',
};
export const phaseLabels = { dispatch: 'Dispatch', return: 'Return', clearance: 'Clearance' } as const;
export type InspectionEvidence = {
  units: { unitId: string; condition: Condition; notes: string }[];
  accessories: boolean[];
  photoIds: string[];
  notes: string;
};
export type InspectionReport = {
  revision: number; phase: InspectionPhase; evidence: InspectionEvidence; submittedAt: string;
  decision: 'acknowledged' | 'correction' | null; decidedAt: string | null; correctionReason: string | null;
};
export type Inspection = {
  id: string; bookingId: string; revision: number; stage: InspectionStage;
  units: { id: string; serial: string; listingId: string }[];
  accessories: string[]; draft: InspectionEvidence | null; reports: InspectionReport[];
};
export type InspectionAction = { type: 'draft' | 'submit'; evidence: InspectionEvidence }
  | { type: 'corrections'; reason: string } | { type: 'acknowledge' | 'return' | 'clearance' | 'abandon' };
type Request = (path: string, options?: ApiRequest) => Promise<unknown>;

export const inspectionError = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected inspection information.');
export const inspectionId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const serial = (value: unknown): value is string => typeof value === 'string' && /^[A-Z0-9][A-Z0-9 ._/-]{0,99}$/.test(value);
const revision = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit;
const known = <T extends Record<string, string>>(options: T, value: unknown): value is keyof T & string =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(options, value);
const unique = (ids: string[]) => new Set(ids).size === ids.length;

function evidence(value: unknown, inspection: Pick<Inspection, 'units' | 'accessories'>, complete = false): InspectionEvidence {
  const row = apiObject(value);
  if (!Array.isArray(row.units) || row.units.length > inspection.units.length || (complete && row.units.length !== inspection.units.length) ||
      !Array.isArray(row.accessories) || row.accessories.length !== inspection.accessories.length ||
      !row.accessories.every(checked => typeof checked === 'boolean') || !Array.isArray(row.photoIds) ||
      !row.photoIds.every(inspectionId) || !unique(row.photoIds) || row.photoIds.length > 4 || (complete && !row.photoIds.length) ||
      !text(row.notes, 2000)) throw inspectionError();
  const ids = new Set(inspection.units.map(unit => unit.id));
  const units = row.units.map(value => {
    const unit = apiObject(value);
    if (!inspectionId(unit.unitId) || !ids.delete(unit.unitId) || !known(conditions, unit.condition) || !text(unit.notes, 500)) throw inspectionError();
    return { unitId: unit.unitId, condition: unit.condition, notes: unit.notes };
  });
  return { units, accessories: row.accessories, photoIds: row.photoIds, notes: row.notes };
}

function report(value: unknown, inspection: Pick<Inspection, 'units' | 'accessories'>): InspectionReport {
  const row = apiObject(value);
  if (!revision(row.revision) || !known(phaseLabels, row.phase) || !stamp(row.submittedAt) ||
      (row.decision !== null && row.decision !== 'acknowledged' && row.decision !== 'correction') ||
      (row.decision === null ? row.decidedAt !== null : !stamp(row.decidedAt)) ||
      (row.decision === 'correction' ? !text(row.correctionReason, 500) : row.correctionReason !== null)) throw inspectionError();
  return { revision: row.revision, phase: row.phase, evidence: evidence(row.evidence, inspection, true),
    submittedAt: row.submittedAt, decidedAt: row.decidedAt as string | null, decision: row.decision, correctionReason: row.correctionReason as string | null };
}

function view(value: unknown, bookingId: string, provider: boolean): Inspection {
  const row = apiObject(value);
  if (!inspectionId(row.id) || row.bookingId !== bookingId || !revision(row.revision) || !known(inspectionStages, row.stage) ||
      !Array.isArray(row.units) || !row.units.length || row.units.length > 100 || !Array.isArray(row.accessories) ||
      row.accessories.length > 40 || !row.accessories.every(name => text(name, 120) && Boolean(name.trim())) ||
      !Array.isArray(row.reports) || row.reports.length > 3 || (!provider && row.draft !== null)) throw inspectionError();
  const units = row.units.map(value => {
    const unit = apiObject(value);
    if (!inspectionId(unit.id) || !serial(unit.serial) || !inspectionId(unit.listingId)) throw inspectionError();
    return { id: unit.id, serial: unit.serial, listingId: unit.listingId };
  });
  if (!unique(units.map(unit => unit.id))) throw inspectionError();
  const manifest = { units, accessories: row.accessories as string[] };
  const reports = row.reports.map(value => report(value, manifest));
  if (reports.some((entry, i) => entry.revision > (row.revision as number) || (i > 0 && entry.revision >= reports[i - 1].revision))) throw inspectionError();
  return { ...manifest, id: row.id, bookingId, revision: row.revision, stage: row.stage,
    draft: row.draft === null ? null : evidence(row.draft, manifest), reports };
}

export function makeRentalInspections(request: Request) {
  const byBooking = (id: string) => 'bookings/' + id + '/inspections';
  return {
    async read(bookingId: string, provider: boolean, signal: AbortSignal) {
      if (!inspectionId(bookingId)) throw inspectionError();
      const result = apiObject(await request(byBooking(bookingId), { signal }));
      return result.inspection === null ? null : view(result.inspection, bookingId, provider);
    },
    async open(bookingId: string, accessories: string[], signal: AbortSignal) {
      if (!inspectionId(bookingId) || accessories.length > 40 || accessories.some(name => !name.trim() || name.length > 120)) throw inspectionError();
      return view(await request(byBooking(bookingId), { method: 'POST', body: { accessories }, signal }), bookingId, true);
    },
    async change(current: Inspection, action: InspectionAction, signal: AbortSignal) {
      if (!inspectionId(current.id) || !revision(current.revision) || current.revision >= 2_147_483_647) throw inspectionError();
      const provider = action.type !== 'corrections' && action.type !== 'acknowledge';
      const expectedRevision = current.revision;
      const body = { revision: expectedRevision,
        ...('evidence' in action ? { evidence: evidence(action.evidence, current, action.type === 'submit') } : {}),
        ...(action.type === 'submit' || action.type === 'acknowledge' ? { confirmed: true } : {}),
        ...(action.type === 'corrections' ? { reason: action.reason.trim() } : {}),
      };
      const updated = view(await request('inspections/' + current.id + '/' + action.type,
        { method: action.type === 'draft' ? 'PUT' : 'POST', body, signal }), current.bookingId, provider);
      if (updated.id !== current.id || updated.revision !== expectedRevision + 1) throw inspectionError();
      return updated;
    },
    async reports(current: Inspection, beforeRevision: number | undefined, signal: AbortSignal) {
      if (!inspectionId(current.id) || (beforeRevision !== undefined && !revision(beforeRevision))) throw inspectionError();
      const row = apiObject(await request('inspections/' + current.id + '/reports', { query: { beforeRevision }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 30 || (row.nextRevision !== null && !revision(row.nextRevision))) throw inspectionError();
      const reports = row.items.map(value => report(value, current));
      if (reports.some((entry, i) => (beforeRevision !== undefined && entry.revision >= beforeRevision) ||
          (i > 0 && entry.revision >= reports[i - 1].revision)) ||
          (row.nextRevision !== null && row.nextRevision !== reports[reports.length - 1]?.revision)) throw inspectionError();
      return { reports, nextRevision: row.nextRevision };
    },
    async compare(current: Inspection, signal: AbortSignal) {
      if (!inspectionId(current.id)) throw inspectionError();
      const row = apiObject(await request('inspections/' + current.id + '/comparison', { signal }));
      const dispatch = report(row.dispatch, current);
      const returned = report(row.returned, current);
      if (dispatch.phase !== 'dispatch' || dispatch.decision !== 'acknowledged' || returned.phase !== 'return' || returned.decision === 'correction') throw inspectionError();
      return { dispatch, returned };
    },
  };
}

export const rentalInspections = configuredSessionApi ? makeRentalInspections(configuredSessionApi.request) : null;
