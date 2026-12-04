import { configuredSessionApi } from './apiSession.ts';
import { ApiError, apiObject, type ApiRequest } from './apiTransport.ts';
import { manualStatuses, type PayoutRecord } from './connectedAdminPayments.ts';
import { systemId } from './connectedSystem.ts';

type State = keyof typeof manualStatuses;
type Reversal = { id: string; actorId: string; reason: string; journalId: string; createdAt: string };
export type SandboxSettlement = {
  id: string; payoutId: string; revision: number; testReference: string; amountMinor: number;
  destinationRevision: number; state: State; recordedBy: string; recordReason: string; createdAt: string;
  reviewedBy: string | null; reviewReason: string | null; reviewedAt: string | null;
  journalId: string | null; reversal: Reversal | null;
};
export type SettlementCommand =
  | { kind: 'record'; testReference: string; reason: string }
  | { kind: 'correct'; testReference: string; reason: string; revision: number; destinationRevision: number }
  | { kind: 'review'; decision: 'confirm' | 'flag'; reason: string; revision: number }
  | { kind: 'reverse'; requestKey: string; reason: string; revision: number };

const invalid = () => new ApiError(0, 'INVALID_API_RESPONSE', 'StageLink returned unexpected sandbox settlement information.');
const positive = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
const stamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
export const settlementReference = (value: unknown): value is string => typeof value === 'string' && /^SBX-[A-Z0-9][A-Z0-9-]{3,75}$/.test(value);
export const settlementReason = (value: unknown): value is string => typeof value === 'string' && value.trim().length >= 10 && value.length <= 500;
const stateOf = (value: unknown): value is State => typeof value === 'string' && Object.prototype.hasOwnProperty.call(manualStatuses, value);

function readReversal(value: unknown, settlementId: string): Reversal | null {
  if (value === null) return null;
  const { id, actorId, reason, journalId, createdAt, settlementId: source, requestKey } = apiObject(value);
  if (!systemId(id) || !systemId(actorId) || !settlementReason(reason) || !systemId(journalId) ||
    !stamp(createdAt) || source !== settlementId || !systemId(requestKey)) throw invalid();
  return { id, actorId, reason, journalId, createdAt };
}

function readSettlement(value: unknown, payout: PayoutRecord): SandboxSettlement {
  const row = apiObject(value);
  const { id, payoutId, revision, testReference, amountMinor, destinationRevision, state, recordedBy, recordReason,
    createdAt, reviewedBy, reviewReason, reviewedAt, journalId } = row;
  if (!systemId(id) || payoutId !== payout.id || row.environment !== 'sandbox' || row.currency !== 'LKR' ||
    !positive(revision) || !positive(destinationRevision) || !positive(amountMinor) || amountMinor !== payout.netMinor ||
    !settlementReference(testReference) || !stateOf(state) || !systemId(recordedBy) ||
    !settlementReason(recordReason) || !stamp(createdAt)) throw invalid();
  if ((reviewedBy !== null && (!systemId(reviewedBy) || reviewedBy === recordedBy)) ||
    (reviewedAt !== null && !stamp(reviewedAt)) || (reviewReason !== null && !settlementReason(reviewReason)) ||
    (journalId !== null && !systemId(journalId)) ||
    Boolean(reviewedBy) !== Boolean(reviewedAt) || Boolean(reviewedBy) !== Boolean(reviewReason)) throw invalid();
  const reversal = readReversal(row.reversal, id);
  if ((state === 'awaiting_review') !== (reviewedBy === null) ||
    (state === 'settled' || state === 'reversed') !== (journalId !== null) ||
    (state === 'reversed') !== (reversal !== null) || (reversal && reversal.actorId === reviewedBy)) throw invalid();
  return { id, payoutId: payout.id, revision, testReference, amountMinor, destinationRevision, state, recordedBy,
    recordReason, createdAt, reviewedBy, reviewReason, reviewedAt, journalId, reversal };
}

function commandBody(payout: PayoutRecord, command: SettlementCommand) {
  const { reason } = command;
  if (!settlementReason(reason)) throw invalid();
  switch (command.kind) {
    case 'record':
      if (!settlementReference(command.testReference) || !positive(payout.netMinor) || !positive(payout.destinationRevision)) throw invalid();
      return { suffix: '', resultRevision: 1, body: { reason, testReference: command.testReference,
        amountMinor: payout.netMinor, destinationRevision: payout.destinationRevision } };
    case 'correct':
      if (!positive(command.revision) || !positive(command.destinationRevision) || !settlementReference(command.testReference)) throw invalid();
      return { suffix: '/corrections', resultRevision: command.revision + 1, body: { reason, testReference: command.testReference,
        expectedRevision: command.revision, expectedDestinationRevision: command.destinationRevision } };
    case 'review':
      if (!positive(command.revision) || (command.decision !== 'confirm' && command.decision !== 'flag')) throw invalid();
      return { suffix: '/review', resultRevision: command.revision,
        body: { reason, expectedRevision: command.revision, decision: command.decision } };
    case 'reverse':
      if (!positive(command.revision) || !systemId(command.requestKey)) throw invalid();
      return { suffix: '/reversals', resultRevision: command.revision,
        body: { reason, expectedRevision: command.revision, requestKey: command.requestKey } };
  }
}

export function makeSandboxPayouts(request: (path: string, options?: ApiRequest) => Promise<unknown>) {
  function path(payout: PayoutRecord) {
    if (!systemId(payout.id)) throw invalid();
    return 'admin/payouts/' + payout.id + '/manual-sandbox-settlement';
  }
  return {
    async canReconcile(signal: AbortSignal) {
      const row = apiObject(await request('payments/capabilities', { signal }));
      if (row.environment !== 'sandbox' || row.currency !== 'LKR' || row.liveMoneyMovementEnabled !== false) throw invalid();
      if (row.adminExecution === null) return false;
      const admin = apiObject(row.adminExecution);
      if (typeof admin.manualSandboxPayoutReconciliationEnabled !== 'boolean') throw invalid();
      return admin.manualSandboxPayoutReconciliationEnabled;
    },
    async history(payout: PayoutRecord, beforeRevision: number | undefined, signal: AbortSignal) {
      if (beforeRevision !== undefined && !positive(beforeRevision)) throw invalid();
      const row = apiObject(await request(path(payout) + '/history', { query: { beforeRevision }, signal }));
      if (!Array.isArray(row.items) || row.items.length > 20 ||
        (row.nextBeforeRevision !== null && !positive(row.nextBeforeRevision))) throw invalid();
      const items = row.items.map(item => readSettlement(item, payout));
      if (items.some((item, index) => (index ? items[index - 1]!.revision : beforeRevision ?? Infinity) <= item.revision) ||
        new Set(items.map(item => item.id)).size !== items.length ||
        (row.nextBeforeRevision !== null && items.at(-1)?.revision !== row.nextBeforeRevision)) throw invalid();
      return { items, nextBeforeRevision: row.nextBeforeRevision };
    },
    async write(payout: PayoutRecord, command: SettlementCommand, signal: AbortSignal) {
      const { suffix, body, resultRevision } = commandBody(payout, command);
      const result = readSettlement(await request(path(payout) + suffix, { method: 'POST', body, signal }), payout);
      if (result.revision !== resultRevision ||
        ('testReference' in command && (result.testReference !== command.testReference || result.recordReason !== command.reason)) ||
        (command.kind === 'review' && (result.reviewReason !== command.reason ||
          (command.decision === 'flag' ? result.state !== 'review_required' : !result.journalId))) ||
        (command.kind === 'reverse' && result.reversal?.reason !== command.reason)) throw invalid();
      return result;
    },
  };
}

export const sandboxPayouts = configuredSessionApi ? makeSandboxPayouts(configuredSessionApi.request) : null;
