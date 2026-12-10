import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../lib/apiTransport';
import { useBackendAccount } from '../lib/BackendAccountContext';
import {
  connectedBookingRequests, rentalUnits, sriLankaTime, type GigPackage, type RentalUnit, type Selection,
} from '../lib/connectedBookingRequests';
import { bookingStatus } from '../lib/connectedBookings';
import type { CatalogItem } from '../lib/connectedMarketplace';
import { Modal, Notice } from './DashboardUI';

type Requests = NonNullable<typeof connectedBookingRequests>;
type Result = Awaited<ReturnType<Requests['submit']>>;
type Availability = Awaited<ReturnType<Requests['check']>>;
const localDate = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const money = new Intl.NumberFormat('en-LK', { style: 'currency', currency: 'LKR', currencyDisplay: 'code' });
const displayMoney = (amount: number) => money.format(amount / 100);
const safeMessage = (error: unknown) => error instanceof ApiError ? error.message : 'The booking request could not be completed. Try again.';

export default function ConnectedBookingRequest({ item, attempts, onClose, onViewBookings, expectedGigVersion, initialRentalQuantity = 1 }: {
  item: CatalogItem; attempts: Map<string, string>; onClose: () => void; onViewBookings: () => void; expectedGigVersion?: number;
  initialRentalQuantity?: number;
}) {
  const { account } = useBackendAccount();
  const rental = item.rental;
  const [gig, setGig] = useState<{ version: number; packages: GigPackage[] } | null>(null);
  const [listingError, setListingError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState('120');
  const [packageId, setPackageId] = useState<GigPackage['id'] | ''>('');
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [unit, setUnit] = useState<RentalUnit>(rental?.rates.find(rate => rate.unit === 'day')?.unit ?? 'day');
  const [periods, setPeriods] = useState('1');
  const [units, setUnits] = useState(String(initialRentalQuantity));
  const [guests, setGuests] = useState('1');
  const [waiting, setWaiting] = useState<'check' | 'submit' | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [checked, setChecked] = useState<{ signature: string; result: Availability } | null>(null);
  const controller = useRef<AbortController | null>(null);
  const verifiedCustomer = account?.activeRole === 'customer' && account.emailVerified;

  useEffect(() => {
    if (item.kind !== 'gig' || !connectedBookingRequests || !verifiedCustomer) return;
    const abort = new AbortController();
    setListingError('');
    connectedBookingRequests.gig(item.targetId, abort.signal).then(detail => {
      if (abort.signal.aborted) return;
      if (expectedGigVersion !== undefined && detail.version !== expectedGigVersion) {
        setGig(null);
        setListingError('This listing changed. Close this window and find updated recommendations.');
      } else setGig(detail);
    }).catch(issue => {
      if (!abort.signal.aborted) setListingError(safeMessage(issue));
    });
    return () => abort.abort();
  }, [item.kind, item.targetId, loadAttempt, verifiedCustomer, expectedGigVersion]);

  useEffect(() => () => controller.current?.abort(), []);

  const selectedPackage = gig?.packages.find(tier => tier.id === packageId);
  const rate = rental?.rates.find(rate => rate.unit === unit);
  const duration = rental ? Number(periods) * rentalUnits[unit] : selectedPackage?.durationMinutes ?? Number(minutes);
  const quantity = rental?.kind === 'equipment' || rental?.kind === 'bundle' ? Number(units) : 1;
  const guestCount = rental?.kind === 'venue' ? Number(guests) : undefined;
  const startsAt = sriLankaTime(start);
  const end = startsAt && Number.isSafeInteger(duration) && duration >= 1 && duration <= 31 * 1440
    ? new Date(startsAt.getTime() + duration * 60_000) : null;
  const version = rental?.version ?? gig?.version;
  const complete = startsAt && end && version && Number.isInteger(quantity) && quantity >= 1 && quantity <= 100_000 &&
    (rental ? rate && Number.isInteger(Number(periods)) && (guestCount === undefined ||
      Number.isInteger(guestCount) && guestCount >= 1 && guestCount <= (rental.venueCapacity ?? 0)) :
      gig && (gig.packages.length === 0 || Boolean(selectedPackage)));
  const selection: Selection | null = complete && startsAt && end && version ? {
    targetKind: item.kind, targetId: item.targetId, targetVersion: version, startsAt: startsAt.toISOString(), endsAt: end.toISOString(),
    quantity, ...(selectedPackage ? { packageId: selectedPackage.id, addonIds } : {}),
    ...(rental ? { rateUnit: unit } : {}), ...(guestCount !== undefined ? { guestCount } : {}),
  } : null;
  const signature = selection ? JSON.stringify(selection) : '';
  const available = checked?.signature === signature ? checked.result : null;

  function resetCheck() {
    setChecked(null);
    setError('');
  }

  async function verifyOrSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!connectedBookingRequests || !account || !verifiedCustomer || controller.current) return;
    if (!selection) { setError('Choose a package or rental rate, date, duration and quantity.'); return; }
    const abort = new AbortController();
    const submitting = available?.available === true;
    controller.current = abort;
    setWaiting(submitting ? 'submit' : 'check');
    setError('');
    try {
      if (submitting) {
        const requestKey = attempts.get(signature) ?? crypto.randomUUID();
        attempts.set(signature, requestKey);
        const saved = await connectedBookingRequests.submit(selection, requestKey, account.id, abort.signal);
        if (!abort.signal.aborted) setResult(saved);
      } else {
        const next = await connectedBookingRequests.check(selection, abort.signal);
        if (!abort.signal.aborted) setChecked({ signature, result: next });
      }
    } catch (issue) {
      if (abort.signal.aborted) return;
      if (issue instanceof ApiError && issue.code === 'RESERVATION_UNAVAILABLE') setChecked(null);
      setError(safeMessage(issue));
    } finally {
      if (controller.current === abort) { controller.current = null; setWaiting(null); }
    }
  }

  return <Modal title={'Request booking · ' + item.title} onClose={() => { if (!waiting) onClose(); }}>
    {!verifiedCustomer ? <Notice>Verify your customer email before requesting a booking.</Notice>
      : result ? <div className="sl-checkout-request">
        <Notice>{result.state === 'held' ? 'Booking requested.' : 'Booking request found.'}</Notice>
        <p>{bookingStatus[result.state]}{result.state === 'held' && ' · Held until ' + localDate.format(new Date(result.holdExpiresAt)) + ' (Sri Lanka time)'}</p>
        <button type="button" className="btn-primary" onClick={onViewBookings}>Go to My bookings</button>
      </div> : item.kind === 'gig' && !gig ? (listingError
        ? <div><Notice error>{listingError}</Notice><button type="button" className="btn-ghost" onClick={() => setLoadAttempt(value => value + 1)}>Reload listing</button></div>
        : <p role="status">Loading latest packages…</p>) : item.kind === 'rental' && !rental
        ? <Notice error>This listing’s rental options are unavailable. Refresh the catalog.</Notice>
        : <form className="sl-checkout-request" onSubmit={verifyOrSubmit}>
          <fieldset disabled={waiting !== null}>
            {gig && gig.packages.length > 0 && <>
              <fieldset className="sl-request-package-cards">
                <legend>Performance package</legend>
                {gig.packages.map(tier => <label key={tier.id} className="sl-request-package">
                  <input type="radio" name="gig-package" value={tier.id} required checked={packageId === tier.id} onChange={() => {
                    setPackageId(tier.id); setAddonIds([]); resetCheck();
                  }} />
                  <span><strong>{tier.title}</strong><small>{tier.durationMinutes} minutes · {tier.basePriceMinor === null ? 'Quote required' : displayMoney(tier.basePriceMinor)}</small></span>
                </label>)}
              </fieldset>
              {selectedPackage && selectedPackage.addons.length > 0 && <fieldset><legend>Package add-ons</legend>
                {selectedPackage.addons.map(addon => <label key={addon.id} className="pw-check">
                  <input type="checkbox" checked={addonIds.includes(addon.id)} onChange={event => {
                    setAddonIds(ids => event.target.checked ? [...ids, addon.id] : ids.filter(id => id !== addon.id)); resetCheck();
                  }} /> {addon.title} · {displayMoney(addon.priceMinor)}
                </label>)}
              </fieldset>}
            </>}
            <label className="mg-field">Start date and time (Sri Lanka)
              <input type="datetime-local" required onInput={event => { setStart(event.currentTarget.value); resetCheck(); }} />
            </label>
            {!rental && gig?.packages.length === 0 && <label className="mg-field">Performance duration in minutes
              <input type="number" min={1} max={44_640} required value={minutes} onChange={event => { setMinutes(event.target.value); resetCheck(); }} />
            </label>}
            {rental && <>
              <label className="mg-field">Rental rate<select value={unit} onChange={event => { setUnit(event.target.value as RentalUnit); resetCheck(); }}>
                {rental.rates.map(rate => <option key={rate.unit} value={rate.unit}>{displayMoney(rate.amountMinor)} per {rate.unit}</option>)}
              </select></label>
              <label className="mg-field">Number of {unit}s
                <input type="number" min={1} max={Math.floor(44_640 / rentalUnits[unit])} required value={periods} onChange={event => { setPeriods(event.target.value); resetCheck(); }} />
              </label>
              {rental.kind === 'venue' ? <label className="mg-field">Guest count
                <input type="number" min={1} max={rental.venueCapacity ?? 1} required value={guests} onChange={event => { setGuests(event.target.value); resetCheck(); }} />
              </label> : <label className="mg-field">Quantity
                <input type="number" min={1} max={100_000} required value={units} onChange={event => { setUnits(event.target.value); resetCheck(); }} />
              </label>}
            </>}
          </fieldset>
          {end && <p>Ends {localDate.format(end)} (Sri Lanka time).</p>}
          {available && <div role="status"><p>{available.available ? 'Available for this time.' : 'Unavailable for this selection. Try a different time or quantity.'}</p>
            {available.stock && <p>{available.stock.availableUnits} of {available.stock.totalUnits} units available · {available.stock.reservedUnits} reserved</p>}</div>}
          <Notice error>{error}</Notice>
          <button type="submit" className="btn-primary" disabled={waiting !== null}>
            {waiting === 'check' ? 'Checking availability…' : waiting === 'submit' ? 'Requesting booking…'
              : available?.available ? 'Send booking request' : 'Check availability'}
          </button>
        </form>}
  </Modal>;
}
