import { useEffect, useState } from 'react';
import { CalendarDays, Plus } from 'lucide-react';
import { ApiError } from '../lib/apiTransport';
import type { ApiAccount } from '../lib/apiSession';
import { bookingStatus, connectedBookings, type BookingSummary } from '../lib/connectedBookings';
import { connectedAnalytics, decimalLkr, type AnalyticsReport } from '../lib/connectedAnalytics';
import { Badge, Empty, Notice, Panel } from './DashboardUI';
import { JourneyDrawer } from './ConnectedBookings';

type Page = { items: BookingSummary[]; nextCursor: string | null };
type Resource<T> = { value: T | null; error: string };
const dayMs = 86_400_000;
const local = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Colombo' });
const periodLabel = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'UTC' });
const money = (minor: bigint) => 'LKR ' + decimalLkr(minor, true);

function BookingsPanel({ title, data, loading, fallback, empty, open, browse, browseLabel }: {
  title: string; data: Resource<Page>; loading: boolean; fallback: string; empty: string;
  open: (booking: BookingSummary) => void; browse: () => void; browseLabel: string;
}) {
  const items = data.value?.items.slice(0, 4) ?? [];
  return <Panel title={title} action={<button type="button" className="btn-ghost" onClick={browse}>{browseLabel}</button>}>
    {loading && <p role="status">Loading bookings…</p>}
    <Notice error>{data.error}</Notice>
    {data.value && !items.length && <Empty title={data.value.nextCursor ? fallback : empty} />}
    {items.map(item => <button type="button" className="mg-row mg-row-button" key={item.id}
      aria-label={'View booking · ' + item.title} onClick={() => open(item)}>
      <CalendarDays size={17} aria-hidden="true" />
      <div><h3>{item.title}</h3><time dateTime={item.startsAt}>{local.format(new Date(item.startsAt))} (Sri Lanka time)</time></div>
      <Badge value={item.state}>{bookingStatus[item.state]}</Badge>
    </button>)}
  </Panel>;
}

export default function ConnectedProviderOverview({ account, role, navigate, create }: {
  account: ApiAccount; role: 'artist' | 'renter'; navigate: (tab: string) => void; create: () => void;
}) {
  const [report, setReport] = useState<Resource<AnalyticsReport>>({ value: null, error: '' });
  const [calendar, setCalendar] = useState<Resource<Page>>({ value: null, error: '' });
  const [requests, setRequests] = useState<Resource<Page>>({ value: null, error: '' });
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<BookingSummary | null>(null);
  const kind = role === 'artist' ? 'gig' : 'rental';
  const catalog = role === 'artist' ? 'gigs' : 'inventory';
  const refresh = () => setAttempt(value => value + 1);

  useEffect(() => {
    if (!connectedAnalytics || !connectedBookings) return;
    const controller = new AbortController();
    const { signal } = controller;
    const now = Date.now();
    const from = new Date(now).toISOString();
    const to = new Date(now + 30 * dayMs).toISOString();
    const ownRole = (item: BookingSummary) => item.providerId === account.id && item.kind === kind;
    setLoading(true);
    async function load<T>(promise: Promise<T>, set: (data: Resource<T>) => void, fallback: string) {
      try {
        const value = await promise;
        if (!signal.aborted) set({ value, error: '' });
      } catch (issue) {
        if (!signal.aborted) set({ value: null, error: issue instanceof ApiError ? issue.message : fallback });
      }
    }
    void Promise.all([
      load(connectedAnalytics('provider', { environment: 'sandbox' }, signal), setReport, 'Activity totals are unavailable.'),
      load(connectedBookings.calendarPage(account.id, from, to, undefined, signal).then(page => ({
        ...page, items: page.items.filter(ownRole).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
      })), setCalendar, 'The booking calendar is unavailable.'),
      load(connectedBookings.page('held', undefined, signal).then(page => ({
        ...page, items: page.items.filter(ownRole),
      })), setRequests, 'Booking requests are unavailable.'),
    ]).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [account.id, kind, attempt]);

  const hasBothRoles = account.roles.includes('artist') && account.roles.includes('renter');
  const activity = report.value;
  const metrics = activity ? [
    { label: 'Booking requests', value: activity.bookings.requested.toLocaleString('en-LK') },
    { label: 'Quotes accepted', value: activity.bookings.agreed.toLocaleString('en-LK') },
    { label: 'Verified completions', value: activity.bookings.verifiedCompleted.toLocaleString('en-LK') },
    { label: 'Sandbox net payouts posted', value: activity.settled ? money(activity.settled.paidOutMinor) : 'Unavailable' },
  ] : [];
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>Overview</h1><p>{account.displayName}</p></div>
      <button type="button" className="btn-primary" onClick={create}><Plus size={17} aria-hidden="true" />{role === 'artist' ? 'Create a gig' : 'Add equipment'}</button>
    </header>
    <div className="mg-actions">
      <button type="button" className="btn-ghost" onClick={() => navigate(catalog)}>{role === 'artist' ? 'Manage gigs' : 'Manage inventory'}</button>
      <button type="button" className="btn-ghost" onClick={() => navigate('profile')}>Edit profile</button>
      <button type="button" className="btn-ghost" onClick={() => navigate('earnings')}>View earnings</button>
      <button type="button" className="btn-ghost" onClick={refresh} disabled={loading}>Refresh overview</button>
    </div>
    <Panel title="Last 30 days">
      {loading && !activity && <p role="status">Loading activity totals…</p>}
      <Notice error>{report.error}</Notice>
      {activity && <>
        <p className="mg-muted">
          {periodLabel.format(new Date(activity.from + 'T00:00:00Z'))}–{periodLabel.format(new Date(Date.parse(activity.to) - dayMs))} UTC
          {hasBothRoles && ' · Artist and rental activity'}
        </p>
        <dl className="mg-stats">{metrics.map(metric => <div className="mg-stat" key={metric.label}>
          <dt className="mg-muted text-sm">{metric.label}</dt><dd className="mt-3 text-2xl font-medium">{metric.value}</dd>
        </div>)}</dl>
      </>}
    </Panel>
    <div className="mg-split">
      <BookingsPanel title="Next 30 days" data={calendar} loading={loading} fallback="See the calendar for more bookings."
        empty="No accepted or agreed bookings in the next 30 days." open={setSelected} browse={() => navigate('calendar')} browseLabel="View calendar" />
      <BookingsPanel title="Requests awaiting your response" data={requests} loading={loading}
        fallback="See the booking desk for more requests." empty="No current requests." open={setSelected}
        browse={() => navigate('requests')} browseLabel="Review all requests" />
    </div>
    {selected && <JourneyDrawer key={selected.id} booking={selected} provider onClose={() => setSelected(null)}
      onUpdate={item => { setSelected(item); refresh(); }} />}
  </div>;
}
