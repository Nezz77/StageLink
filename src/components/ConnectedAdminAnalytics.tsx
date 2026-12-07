import { useEffect, useState, type FormEvent } from 'react';
import { bookingMetrics, connectedAnalytics, decimalLkr, moneyMetrics, settlementMetrics, validAnalyticsRange,
  type AnalyticsEnvironment, type AnalyticsFilters, type AnalyticsReport } from '../lib/connectedAnalytics';
import { Badge, Empty, Notice, Panel, Stats, downloadCSV } from './DashboardUI';

const date = new Intl.DateTimeFormat('en-LK', { dateStyle: 'medium', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en-LK', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const number = new Intl.NumberFormat('en-LK');
const amount = (minor: bigint) => 'LKR ' + decimalLkr(minor, true);
const metrics = { ...moneyMetrics, ...settlementMetrics };
type Metric = keyof typeof metrics;
type Daily = AnalyticsReport['days'][number];
const bookingKeys = Object.keys(bookingMetrics) as (keyof typeof bookingMetrics)[];
const moneyKeys = Object.keys(moneyMetrics) as (keyof typeof moneyMetrics)[];
const settlementKeys = Object.keys(settlementMetrics) as (keyof typeof settlementMetrics)[];
const metricValue = (row: Daily, metric: Metric) => ({ ...row.money, ...row.settled })[metric] ?? 0n;
const abs = (value: bigint) => value < 0n ? -value : value;

function exportReport(report: AnalyticsReport) {
  const isSandbox = report.environment === 'sandbox';
  const columns = ['Date (UTC)', 'Payment environment', ...bookingKeys.map(key => bookingMetrics[key]), 'New accounts',
    ...(isSandbox ? [...moneyKeys, ...settlementKeys].map(key => metrics[key] + ' (LKR)') : [])];
  const lines = report.days.map(row => [row.date, report.environment, ...bookingKeys.map(key => row.bookings[key]), row.newUsers ?? '',
    ...(isSandbox ? [...moneyKeys, ...settlementKeys].map(key => decimalLkr(metricValue(row, key))) : [])]);
  downloadCSV('StageLink-' + report.environment + '-analytics-' + report.from + '.csv', [columns, ...lines]);
}

function FinancialActivity({ report }: { report: AnalyticsReport }) {
  const [metric, setMetric] = useState<Metric>('serviceCapturedMinor');
  if (!report.money || !report.settled) return <Panel title="Payment reporting">
    <p>Live payment totals are unavailable.</p>
  </Panel>;
  const grouped = new Map<string, bigint>();
  const dailyChart = report.days.length <= 31;
  for (const row of report.days) {
    const key = dailyChart ? row.date : row.date.slice(0, 7);
    grouped.set(key, (grouped.get(key) ?? 0n) + metricValue(row, metric));
  }
  const max = [...grouped.values()].reduce((largest, value) => abs(value) > largest ? abs(value) : largest, 1n);
  const currency = { ...report.money, ...report.settled };
  return <div className="grid gap-4">
    <Panel title="Sandbox payment totals">
      <Stats values={Object.entries(currency).map(([key, value]) => ({ label: metrics[key as Metric], value: amount(value) }))} />
      <p className="mg-muted mt-3">Reservations and posted settlements are shown separately. A reversal can make net payouts or fees negative.</p>
    </Panel>
    <Panel title="Payment activity" action={<label className="mg-field">Metric<select value={metric}
      onChange={event => setMetric(event.target.value as Metric)}>{Object.entries(metrics).map(([key, label]) =>
      <option key={key} value={key}>{label}</option>)}</select></label>}>
      {[...grouped.values()].some(value => value !== 0n)
        ? <ul className="grid gap-2" aria-label={metrics[metric] + (dailyChart ? ' by day' : ' by month')}>
          {[...grouped].filter(([, value]) => value !== 0n).map(([key, value]) => <li key={key} className="grid gap-1">
            <div className="flex flex-wrap justify-between gap-2">
              <span>{dailyChart ? date.format(new Date(key)) : month.format(new Date(key + '-01'))}</span><strong>{amount(value)}</strong>
            </div>
            <div className="h-2 rounded-full bg-white/10" aria-hidden="true">
              <div className={`h-full rounded-full ${value < 0n ? 'bg-rose-400' : 'bg-violet-400'}`}
                style={{ width: Number(abs(value) * 1000n / max) / 10 + '%' }} />
            </div>
          </li>)}
        </ul>
        : <Empty title="No activity for this metric in the selected period." />}
    </Panel>
  </div>;
}

export default function ConnectedAdminAnalytics({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const [report, setReport] = useState<AnalyticsReport | null>(null);
  const [selection, setSelection] = useState<{ filters: AnalyticsFilters; request: number }>({ filters: { environment: 'sandbox' }, request: 0 });
  const [form, setForm] = useState({ from: '', to: '', environment: 'sandbox' as AnalyticsEnvironment });
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connectedAnalytics) return;
    const controller = new AbortController();
    const { signal } = controller;
    setPending(true);
    setError('');
    connectedAnalytics('admin', selection.filters, signal).then(result => {
      if (signal.aborted) return;
      setReport(result);
      setForm({ from: result.from, to: result.to, environment: result.environment });
    }).catch(issue => {
      if (!signal.aborted) setError(issue instanceof Error ? issue.message : 'StageLink could not load analytics.');
    }).finally(() => {
      if (!signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [selection]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const from = String(values.get('from') ?? '');
    const to = String(values.get('to') ?? '');
    if (!validAnalyticsRange(from, to)) { setError('Choose an increasing UTC date range of up to 366 days.'); return; }
    const environment = values.get('environment') === 'live' ? 'live' : 'sandbox';
    setSelection(previous => ({ filters: { from, to, environment }, request: previous.request + 1 }));
  }

  return <div className="mg-page">
    <div className="sl-intro"><div><h1>Platform analytics</h1></div>
      <button type="button" className="btn-ghost" disabled={!report || pending} onClick={() => report && exportReport(report)}>Export daily report (CSV)</button></div>
    <Panel title="Reporting period">
      <form className="mg-actions items-end" onSubmit={apply}>
        <label className="mg-field">From (UTC, inclusive)<input name="from" type="date" value={form.from} required disabled={pending}
          onInput={event => { const from = event.currentTarget.value; setForm(previous => ({ ...previous, from })); }} /></label>
        <label className="mg-field">To (UTC, exclusive)<input name="to" type="date" value={form.to} required disabled={pending}
          onInput={event => { const to = event.currentTarget.value; setForm(previous => ({ ...previous, to })); }} /></label>
        <label className="mg-field">Payment environment<select name="environment" value={form.environment} disabled={pending}
          onChange={event => setForm(previous => ({ ...previous, environment: event.target.value as AnalyticsEnvironment }))}>
          <option value="sandbox">Sandbox</option><option value="live">Live</option>
        </select></label>
        <button type="submit" className="btn-primary" disabled={pending}>Apply filters</button>
        <button type="button" className="btn-ghost" disabled={pending} onClick={() => setSelection(previous => ({
          ...previous, request: previous.request + 1,
        }))}>Refresh report</button>
      </form>
    </Panel>
    {pending && <p role="status">Loading analytics…</p>}
    <Notice error>{error}</Notice>
    {report && <>
      <div className="mg-actions">
        <Badge value={report.environment === 'sandbox' ? 'pending' : 'live'}>{report.environment === 'sandbox' ? 'Sandbox payments' : 'Live payment environment'}</Badge>
        <span>Report shown for {report.from} to {report.to} (exclusive, UTC)</span>
      </div>
      <Panel title="Booking activity">
        <Stats values={[...bookingKeys.map(key => ({ label: bookingMetrics[key], value: number.format(report.bookings[key]) })),
          ...(report.newUsers === null ? [] : [{ label: 'New accounts', value: number.format(report.newUsers) }])]} />
      </Panel>
      <FinancialActivity report={report} />
    </>}
    <Panel title="Operations">
      <div className="mg-actions">
        <button type="button" className="btn-ghost" onClick={() => onNavigate('payments')}>Open payments</button>
        <button type="button" className="btn-ghost" onClick={() => onNavigate('disputes')}>Review booking disputes</button>
        <button type="button" className="btn-ghost" onClick={() => onNavigate('system')}>View system and reminders</button>
      </div>
    </Panel>
  </div>;
}
