import { useEffect, useState, type FormEvent } from 'react';
import { apiObject, configuredApiOrigin, createApiTransport } from '../lib/apiTransport';
import { Empty, SearchField } from './DashboardUI';

const api = configuredApiOrigin ? createApiTransport(configuredApiOrigin, fetch, 'same-origin') : null;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fields = {
  specWattage: 'Output (W)',
  specSpl: 'Sound pressure (dB)',
  specFrequency: 'Frequency response',
  specWeight: 'Weight (kg)',
  specDimensions: 'Dimensions',
} as const;

type Reference = {
  id: string; manufacturer: string; model: string; title: string; url: string;
  specs: Partial<Record<keyof typeof fields, string>>;
};
type Page = { items: Reference[]; nextCursor: string | null };

function reference(value: unknown): Reference {
  const { id, manufacturer, model, title, url, specs } = apiObject(value);
  if (typeof id !== 'string' || !uuid.test(id) || typeof manufacturer !== 'string' || typeof model !== 'string' ||
      typeof title !== 'string' || typeof url !== 'string') throw new Error('Invalid equipment reference.');
  const source = new URL(url);
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('Invalid equipment source.');
  const values = apiObject(specs);
  const supported = Object.entries(fields).flatMap(([name]) => {
    const value = values[name];
    return typeof value === 'string' && value.trim() ? [[name, value]] : [];
  });
  return { id, manufacturer, model, title, url: source.href, specs: Object.fromEntries(supported) };
}

export default function PublicEquipmentReferences({ initialQuery, onBack }: { initialQuery: string; onBack: () => void }) {
  const [input, setInput] = useState(initialQuery);
  const [query, setQuery] = useState(initialQuery);
  const [page, setPage] = useState<Page | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError(false);
      try {
        if (!api) throw new Error('Catalog connection is unavailable.');
        const { items, nextCursor } = apiObject(await api.request('public/equipment-references', {
          query: { q: query || undefined, cursor }, signal: controller.signal,
        }));
        if (!Array.isArray(items) || items.length > 24 || (nextCursor !== null &&
            (typeof nextCursor !== 'string' || !uuid.test(nextCursor) || nextCursor === cursor))) {
          throw new Error('Invalid equipment reference page.');
        }
        const entries = items.map(reference);
        if (!controller.signal.aborted) setPage(previous => ({
          items: cursor ? [...(previous?.items ?? []), ...entries] : entries, nextCursor,
        }));
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [query, cursor, attempt]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = input.trim().slice(0, 120);
    if (next === query) return;
    setPage(null);
    setCursor(undefined);
    setQuery(next);
  }

  return <section className="mg-page">
    <div className="sl-intro">
      <div><h1>Equipment specifications</h1><p>Manufacturer reference information for planning an event.</p></div>
      <button type="button" className="btn-ghost" onClick={onBack}>Back to Rent Equipment</button>
    </div>
    <form className="mg-toolbar" role="search" aria-label="Search equipment specifications" onSubmit={search}>
      <SearchField label="Manufacturer or model" value={input} onChange={setInput} />
      <button className="btn-ghost" type="submit">Search</button>
    </form>
    {error && <p role="alert" className="pw-alert">Equipment specifications are unavailable. <button type="button"
      className="btn-ghost" onClick={() => setAttempt(value => value + 1)}>Try again</button></p>}
    {loading && <p role="status">Loading equipment specifications…</p>}
    {page?.items.length === 0 && !loading && !error && <Empty title="No matching equipment specifications." />}
    <div className="m4-saved-grid">
      {page?.items.map(entry => <article className="pw-panel pw-review m4-saved-card" key={entry.id}>
        <h2>{entry.manufacturer} {entry.model}</h2>
        <dl>
          {Object.entries(entry.specs).map(([field, value]) => <div key={field}>
            <dt className="mg-muted">{fields[field as keyof typeof fields]}</dt><dd>{value}</dd>
          </div>)}
        </dl>
        <a className="btn-ghost" href={entry.url} target="_blank" rel="noreferrer">{entry.title}</a>
      </article>)}
    </div>
    {page?.nextCursor && !error && <button className="btn-ghost mt-4" type="button" disabled={loading}
      onClick={() => setCursor(page.nextCursor!)}>Load more specifications</button>}
  </section>;
}
