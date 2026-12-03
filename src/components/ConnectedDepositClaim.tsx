import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { loadBookingPayments } from '../lib/connectedBookingPayments';
import { claimStates, depositClaims, refundStates, type DepositClaim } from '../lib/connectedDepositClaims';
import type { Inspection } from '../lib/connectedRentalInspections';
import { Badge, Notice } from './DashboardUI';

const currency = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
export const depositAmount = (minor: number) => currency.format(minor / 100);
export const claimError = (issue: unknown) => issue instanceof ApiError
  ? issue.message : 'StageLink could not complete the deposit claim request.';

export function ClaimDetails({ claim }: { claim: DepositClaim }) {
  return <div className="grid gap-2">
    <Badge value={claim.status === 'awaiting_admin' || claim.status === 'awaiting_customer' ? 'pending' : 'live'}>{claimStates[claim.status]}</Badge>
    <dl className="sl-quote-totals">
      <div><dt>Collected deposit</dt><dd>{depositAmount(claim.depositMinor)}</dd></div>
      <div><dt>Proposed deduction</dt><dd>{depositAmount(claim.proposedMinor)}</dd></div>
      {claim.deductionMinor !== null && <div><dt>Approved deduction</dt><dd>{depositAmount(claim.deductionMinor)}</dd></div>}
      {claim.refundMinor !== null && <div><dt>Approved refund</dt><dd>{depositAmount(claim.refundMinor)}</dd></div>}
    </dl>
    <p className="break-words"><strong>Renter’s reason</strong> · {claim.reason}</p>
    {claim.response && <p className="break-words"><strong>Customer {claim.response === 'accepted' ? 'accepted the proposal' : 'disputed the proposal'}</strong>
      {claim.responseReason ? ' · ' + claim.responseReason : ''}</p>}
    {claim.resolutionReason && <p className="break-words"><strong>Administrator’s decision</strong> · {claim.resolutionReason}</p>}
    {claim.stripeRefundState && <p>Stripe · {refundStates[claim.stripeRefundState]}</p>}
    {claim.payHereRefundState && <p>PayHere · {refundStates[claim.payHereRefundState]}</p>}
    {claim.status === 'reserved' && !claim.stripeRefundState && !claim.payHereRefundState && <p>Any approved transfer or refund is processed separately.</p>}
  </div>;
}

export default function ConnectedDepositClaim({ inspection, provider, verified, cancelled }: {
  inspection: Inspection; provider: boolean; verified: boolean; cancelled: boolean;
}) {
  const [claim, setClaim] = useState<DepositClaim | null | undefined>();
  const [paidDeposit, setPaidDeposit] = useState<number | null>(null);
  const [deduction, setDeduction] = useState('0');
  const [explanation, setExplanation] = useState('');
  const [dispute, setDispute] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const mutation = useRef<AbortController | null>(null);
  useEffect(() => () => mutation.current?.abort(), []);
  useEffect(() => {
    if (!depositClaims) return;
    const api = depositClaims;
    const controller = new AbortController();
    setBusy(true);
    setLoadError('');
    async function load() {
      try {
        const result = await api.read(inspection.bookingId, controller.signal);
        if (controller.signal.aborted) return;
        setClaim(result);
        if (!result && provider && !cancelled && loadBookingPayments) {
          const orders = await loadBookingPayments(inspection.bookingId, controller.signal);
          if (!controller.signal.aborted) setPaidDeposit(orders.find(item => item.purpose === 'deposit' && item.status === 'paid')?.amountMinor ?? 0);
        }
      } catch (issue) {
        if (!controller.signal.aborted) setLoadError(claimError(issue));
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [inspection.bookingId, provider, cancelled, attempt]);
  if (!depositClaims) return null;
  const api = depositClaims;
  const available = !busy && !loadError && verified;
  const returned = inspection.reports.find(report => report.phase === 'return' && report.decision === 'acknowledged');
  const discrepant = Boolean(returned?.evidence.photoIds.length && (returned.evidence.units.some(
    unit => unit.condition === 'damaged' || unit.condition === 'missing') || returned.evidence.accessories.some(value => !value)));
  const save = async (task: (signal: AbortSignal) => Promise<DepositClaim>, success: string) => {
    if (!available || mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await task(controller.signal);
      if (!controller.signal.aborted) { setClaim(result); setNotice(success); setExplanation(''); setDispute(false); }
    } catch (issue) {
      if (controller.signal.aborted) return;
      setError(claimError(issue));
      if (issue instanceof ApiError && (issue.status === 409 || issue.status === 0 || issue.status >= 500)) setAttempt(value => value + 1);
    } finally {
      mutation.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  const propose = (event: FormEvent) => {
    event.preventDefault();
    const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(deduction.trim());
    const amount = match ? 100 * Number(match[1]) + Number((match[2] ?? '').padEnd(2, '0')) : NaN;
    const cap = discrepant ? paidDeposit ?? 0 : 0;
    if (!Number.isInteger(amount) || amount > cap || explanation.trim().length < 10) {
      return setError('Enter an eligible deduction up to ' + depositAmount(cap) + ' and a reason of at least 10 characters.');
    }
    void save(signal => api.propose(inspection.bookingId, amount, explanation, signal), 'Deposit proposal submitted for customer review.');
  };

  return <section className="sl-conversation-form" aria-label="Rental deposit claim">
    <h4>Rental deposit claim</h4>
    <Notice error>{loadError || error}</Notice><Notice>{notice}</Notice>
    <button className="btn-ghost justify-self-start" type="button" disabled={busy} onClick={() => setAttempt(value => value + 1)}>Refresh deposit claim</button>
    {claim === undefined && busy && <p role="status">Loading the deposit claim…</p>}
    {claim === null && (!provider || cancelled || !verified) && <p>The renter can submit a deposit proposal after the return is acknowledged.</p>}
    {claim === null && provider && !cancelled && verified && paidDeposit !== null && <form onSubmit={propose} aria-label="Propose a deposit decision">
      <fieldset disabled={!available} className="grid gap-2">
        <p>Collected deposit {depositAmount(paidDeposit)}. {discrepant ? 'The acknowledged return includes a documented discrepancy.'
          : 'The acknowledged return is eligible for a zero deduction.'}</p>
        {discrepant && paidDeposit > 0 && <label className="mg-field">Proposed deduction (LKR)<input value={deduction}
          inputMode="decimal" maxLength={11} required onChange={event => setDeduction(event.target.value)} /></label>}
        <label className="mg-field">Proposal reason<textarea value={explanation} rows={3} minLength={10} maxLength={2000} required
          onChange={event => setExplanation(event.target.value)} /></label>
        <button className="btn-primary justify-self-start" type="submit">Submit deposit proposal</button>
      </fieldset>
    </form>}
    {claim && <ClaimDetails claim={claim} />}
    {claim?.status === 'awaiting_customer' && !provider && verified && <fieldset disabled={!available} className="grid gap-2">
      <p>An administrator reviews the proposal after you respond.</p>
      <div className="mg-actions">
        <button type="button" className="btn-primary" onClick={() => void save(signal => api.respond(claim, 'accepted', '', signal), 'Your acceptance was recorded.')}>Accept proposal</button>
        <button type="button" className="btn-ghost" aria-expanded={dispute} onClick={() => setDispute(value => !value)}>Dispute proposal</button>
      </div>
      {dispute && <>
        <label className="mg-field">Dispute reason<textarea value={explanation} rows={3} maxLength={2000}
          onChange={event => setExplanation(event.target.value)} /></label>
        <button className="btn-primary justify-self-start" type="button" disabled={explanation.trim().length < 10}
          onClick={() => void save(signal => api.respond(claim, 'disputed', explanation, signal), 'Your dispute was recorded.')}>Send deposit dispute</button>
      </>}
    </fieldset>}
  </section>;
}
