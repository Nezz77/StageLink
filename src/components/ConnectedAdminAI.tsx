import { useEffect, useRef, useState, type FormEvent } from 'react';
import { weightKeys, weightsError, type MatchWeights } from '../lib/aiEngine';
import {
  adminPrompts, connectedAdminAI, validateAdminPrompt, type AIConfig, type AIMetrics, type AIStatus, type AdminPrompt,
  type AdminPromptKey, type MetricsPeriod, type PromptPreview, type PromptVersion,
} from '../lib/connectedAdminAI';
import ConfirmDialog from './ConfirmDialog';
import { Badge, Modal, Notice, Panel, requestDashboardNavigation, useDraftGuard } from './DashboardUI';
import '../ai-engine.css';

const titles = { genre: 'Genre match', budget: 'Budget match', location: 'Location radius', rating: 'Rating score' };
const api = connectedAdminAI;
const errorText = (issue: unknown) => issue instanceof Error ? issue.message : 'StageLink could not complete this request.';

function ModelMetrics() {
  const [status, setStatus] = useState<AIStatus | null>(null);
  const [report, setReport] = useState<AIMetrics | null>(null);
  const [period, setPeriod] = useState<MetricsPeriod>('24h');
  const [statusError, setStatusError] = useState('');
  const [metricsError, setMetricsError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    setStatusError('');
    api.status(controller.signal).then(value => {
      if (!controller.signal.aborted) setStatus(value);
    }).catch(issue => { if (!controller.signal.aborted) { setStatus(null); setStatusError(errorText(issue)); } });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    setMetricsError('');
    setReport(null);
    api.metrics(period, controller.signal).then(value => {
      if (!controller.signal.aborted) setReport(value);
    }).catch(issue => { if (!controller.signal.aborted) setMetricsError(errorText(issue)); });
    return () => controller.abort();
  }, [attempt, period]);

  const amount = (count: number | null) => count === null ? 'Unavailable' : count.toLocaleString();
  const lookups = status?.redisLookups;
  const totalLookups = lookups ? lookups.hits + lookups.misses : 0;
  return <Panel title="Service status and model usage">
    <div className="mg-actions">
      <label className="mg-field">Usage period<select value={period} onChange={event => setPeriod(event.target.value as MetricsPeriod)}>
        <option value="24h">Last 24 hours</option><option value="7d">Last 7 days</option></select></label>
      <button className="btn-ghost" type="button" onClick={() => setAttempt(count => count + 1)}>Refresh metrics</button>
    </div>
    <Notice error>{statusError}</Notice>
    {!status && !statusError && <p role="status">Checking the AI service…</p>}
    {status && <div className="mg-suggestion">
      <div className="sl-payment-heading"><h3>Central AI service</h3><Badge value={status.status === 'ready' ? 'live' : 'paused'}>
        {status.status === 'ready' ? 'Ready' : status.configured ? 'Unavailable' : 'Connection required'}
      </Badge></div>
      {status.version && <p>Service version {status.version}</p>}
      {status.capabilities.length > 0 && <p>{status.capabilities.join(' · ')}</p>}
      <dl className="ai-route-list">
        <div><dt>FastAPI readiness latency</dt><dd>{status.readinessLatencyMs === null ? 'Unavailable' : status.readinessLatencyMs + ' ms'}</dd></div>
        <div><dt>Redis keyspace hit ratio</dt><dd>{lookups
          ? totalLookups ? (lookups.hits / totalLookups).toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 1 }) : 'No lookups recorded'
          : 'Unavailable'}</dd></div>
      </dl>
      {lookups && <p className="mg-muted">Across this Redis server. {amount(lookups.hits)} hits and {amount(lookups.misses)} misses since its last statistics reset.</p>}
    </div>}
    <Notice error>{metricsError}</Notice>
    {!report && !metricsError && <p role="status">Loading model usage…</p>}
    {report && <>
      <dl className="ai-route-list">
        <div><dt>Model requests</dt><dd>{amount(report.requests)}</dd></div>
        <div><dt>Succeeded / failed / refused</dt><dd>{report.succeeded} / {report.failed} / {report.refused}</dd></div>
        <div><dt>Average model latency</dt><dd>{report.averageLatencyMs === null ? 'Unavailable' : Math.round(report.averageLatencyMs) + ' ms'}</dd></div>
        <div><dt>Input tokens</dt><dd>{amount(report.inputTokens)}</dd></div>
        <div><dt>Output tokens</dt><dd>{amount(report.outputTokens)}</dd></div>
        <div><dt>Cached input tokens</dt><dd>{amount(report.cachedInputTokens)}</dd></div>
      </dl>
      {report.models.length > 0 && <ul className="my-3">
        {report.models.map(model => <li key={model.provider + ':' + model.model}>{model.provider} · {model.model} · {amount(model.requests)} {model.requests === 1 ? 'request' : 'requests'}</li>)}
      </ul>}
    </>}
  </Panel>;
}

function MatchingWeights({ config, onSave, saving, onDirty }: {
  config: AIConfig; onSave: (value: MatchWeights) => void; saving: boolean; onDirty: (dirty: boolean) => void;
}) {
  const [weights, setWeights] = useState(config.weights);
  const dirty = weightKeys.some(key => weights[key] !== config.weights[key]);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  const error = weightsError(weights);
  return <Panel title="Matchmaking weights">
    <p>Revision {config.revision} · Last updated {new Date(config.updatedAt).toLocaleString()}</p>
    {weightKeys.map(key => <label className="mg-field" key={key}>{titles[key]} · {weights[key]}%
      <input aria-label={titles[key]} type="range" min={0} max={100} value={weights[key]} disabled={saving}
        onChange={event => setWeights(current => ({ ...current, [key]: Number(event.target.value) }))} />
    </label>)}
    <Notice error>{dirty && error}</Notice>
    <p>Total weight {weightKeys.reduce((total, key) => total + weights[key], 0)}%</p>
    <div className="mg-actions">
      <button className="btn-primary" type="button" disabled={saving || !dirty || Boolean(error)} onClick={() => onSave(weights)}>Save matchmaking weights</button>
      <button className="btn-ghost" type="button" disabled={saving || !dirty} onClick={() => setWeights(config.weights)}>Discard weight edits</button>
    </div>
  </Panel>;
}

function PromptStudio({ template, onUpdated, onDirty }: {
  template: AdminPrompt; onUpdated: (value: AdminPrompt, message: string) => void; onDirty: (dirty: boolean) => void;
}) {
  const [body, setBody] = useState(template.draft ?? template.current.body);
  const [history, setHistory] = useState<PromptVersion[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PromptPreview | null>(null);
  const [usedModel, setUsedModel] = useState(false);
  const [modal, setModal] = useState<{ action: 'publish' } | { action: 'rollback'; version: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const action = useRef<AbortController | null>(null);
  const key = template.key;
  const dirty = body !== (template.draft ?? template.current.body);
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);
  const issue = validateAdminPrompt(key, body);
  const title = adminPrompts[key].title;

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    api.history(key, undefined, controller.signal).then(page => {
      if (!controller.signal.aborted) { setHistory(page.versions); setNext(page.nextVersion); }
    }).catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [key]);
  useEffect(() => () => { action.current?.abort(); }, []);

  async function run(work: (client: NonNullable<typeof api>, signal: AbortSignal) => Promise<void>) {
    if (!api || action.current) return;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setError('');
    try { await work(api, controller.signal); }
    catch (reason) { if (!controller.signal.aborted) setError(errorText(reason)); }
    finally {
      if (action.current === controller) action.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function saveDraft(value: string | null) {
    if (value !== null && value.trim() === '') { setError('Enter a prompt draft before saving.'); return; }
    void run(async (client, signal) => {
      const updated = await client.draft(template, value, signal);
      if (!signal.aborted) onUpdated(updated, value === null ? 'Saved prompt draft cleared.' : 'Prompt draft saved.');
    });
  }

  function resolve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (issue) return;
    const data = new FormData(event.currentTarget);
    const fields = Object.fromEntries(adminPrompts[key].fields.map(name => [name, String(data.get(name) ?? '').trim()]));
    const button = (event.nativeEvent as SubmitEvent).submitter;
    const generate = button instanceof HTMLButtonElement && button.value === 'generate';
    setPreview(null);
    void run(async (client, signal) => {
      const result = await client.preview(key, body, fields, generate, signal);
      if (!signal.aborted) { setPreview(result); setUsedModel(generate); }
    });
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!modal) return;
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '').trim();
    if (!reason) { setError('Enter a reason for this change.'); return; }
    const command = modal;
    void run(async (client, signal) => {
      const updated = command.action === 'publish' ? await client.publish(template, reason, signal)
        : await client.rollback(template, command.version, reason, signal);
      if (!signal.aborted) {
        setModal(null);
        onUpdated(updated, command.action === 'publish' ? 'Prompt published.' : 'Prompt version restored.');
      }
    });
  }

  function loadOlder() {
    if (next === null) return;
    void run(async (client, signal) => {
      const page = await client.history(key, next, signal);
      if (!signal.aborted) { setHistory(current => [...current, ...page.versions]); setNext(page.nextVersion); }
    });
  }

  return <Panel title={title}>
    {!previewing && !modal && <Notice error>{error}</Notice>}
    <div className="mg-actions">
      <Badge value="approved">Published v{template.current.version}</Badge>
      {template.draft !== null && <Badge value="draft">Draft saved</Badge>}
    </div>
    {template.current.rolledBackFrom !== null && <p>Restored from version {template.current.rolledBackFrom}</p>}
    <label className="mg-field">System prompt<textarea rows={8} maxLength={3000} value={body} disabled={busy}
      onChange={event => setBody(event.target.value)} /></label>
    <div className="ai-placeholder-row">{adminPrompts[key].fields.map(field => <code key={field}>{'{{' + field + '}}'}</code>)}</div>
    <Notice error>{issue}</Notice>
    <div className="mg-actions">
      <button className="btn-ghost" type="button" disabled={!dirty || busy} onClick={() => saveDraft(body)}>Save prompt draft</button>
      <button className="btn-ghost" type="button" disabled={busy || Boolean(issue)} onClick={() => { setPreviewing(true); setPreview(null); setError(''); }}>Preview prompt</button>
      <button className="btn-primary" type="button" disabled={busy || dirty || Boolean(issue) || template.draft === null}
        onClick={() => { setModal({ action: 'publish' }); setError(''); }}>Publish saved draft</button>
      {dirty && <button className="btn-ghost" type="button" disabled={busy} onClick={() => setBody(template.draft ?? template.current.body)}>Discard unsaved edits</button>}
      {template.draft !== null && !dirty && <button className="btn-ghost" type="button" disabled={busy} onClick={() => saveDraft(null)}>Clear saved draft</button>}
    </div>
    <section className="ai-history"><h3>Version history</h3>
      {history.map(version => <article key={version.version}>
        <div><strong>v{version.version}{version.version === template.current.version ? ' · Current' : ''}</strong>
          <p>{version.reason}</p><time dateTime={version.createdAt}>{new Date(version.createdAt).toLocaleString()}</time></div>
        {version.version < template.current.version && <button className="btn-ghost" type="button" disabled={busy || dirty}
          onClick={() => { setModal({ action: 'rollback', version: version.version }); setError(''); }}>Roll back to v{version.version}</button>}
      </article>)}
      {next !== null && <button className="btn-ghost" type="button" disabled={busy} onClick={loadOlder}>Load earlier versions</button>}
    </section>
    {previewing && <Modal title="Preview system prompt" onClose={() => { if (!busy) { setPreviewing(false); setError(''); } }}>
      <form onSubmit={resolve}>
        <fieldset disabled={busy} className="m-0 min-w-0 border-0 p-0">
          {adminPrompts[key].fields.map(field => <label className="mg-field" key={field}>{field.replace(/_/g, ' ')}
            <input name={field} required maxLength={500} /></label>)}
        </fieldset>
        <div className="mg-actions">
          <button className="btn-primary" type="submit" value="resolve" disabled={busy}>Resolve placeholders</button>
          <button className="btn-ghost" type="submit" value="generate" disabled={busy}>Run model preview</button>
        </div>
      </form>
      <Notice error>{error}</Notice>
      {busy && <p role="status">Preparing preview…</p>}
      {preview && <>
        <h3>Resolved system prompt</h3><pre className="ai-resolved">{preview.resolved}</pre>
        {usedModel && <p>Model preview {preview.modelStatus}</p>}
        {typeof preview.output === 'string' && <p className="whitespace-pre-wrap">{preview.output}</p>}
        {preview.output && typeof preview.output !== 'string' && <div><h3>{preview.output.title}</h3><p>{preview.output.description}</p></div>}
      </>}
    </Modal>}
    {modal && <Modal title={modal.action === 'publish' ? 'Publish this prompt?' : `Roll back to v${modal.version}?`}
      onClose={() => { if (!busy) { setModal(null); setError(''); } }}>
      <form onSubmit={publish}>
        <p>{modal.action === 'publish' ? 'New model requests will use this version.' : 'StageLink creates a new version from the selected prompt and clears the saved draft.'}</p>
        <label className="mg-field">Change reason<textarea name="reason" maxLength={500} rows={3} required disabled={busy} /></label>
        <Notice error>{error}</Notice>
        <button type="submit" className="btn-primary" disabled={busy}>{modal.action === 'publish' ? 'Publish prompt' : 'Confirm rollback'}</button>
      </form>
    </Modal>}
  </Panel>;
}

export default function ConnectedAdminAI() {
  const [config, setConfig] = useState<AIConfig | null>(null);
  const [templates, setTemplates] = useState<AdminPrompt[] | null>(null);
  const [key, setKey] = useState<AdminPromptKey>('bio');
  const [attempt, setAttempt] = useState(0);
  const [weightsError, setWeightsError] = useState('');
  const [templatesError, setTemplatesError] = useState('');
  const [notice, setNotice] = useState('');
  const [promptNotice, setPromptNotice] = useState('');
  const [weightsDirty, setWeightsDirty] = useState(false);
  const [promptDirty, setPromptDirty] = useState(false);
  const [switchTo, setSwitchTo] = useState<AdminPromptKey | null>(null);
  const guard = useDraftGuard(weightsDirty || promptDirty, 'Save your AI Engine edits before leaving, or discard them.');
  const [save, setSave] = useState(false);
  const update = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    setWeightsError('');
    setTemplatesError('');
    setPromptNotice('');
    api.config(controller.signal).then(value => {
      if (!controller.signal.aborted) setConfig(value);
    }).catch(issue => { if (!controller.signal.aborted) setWeightsError(errorText(issue)); });
    api.templates(controller.signal).then(value => {
      if (!controller.signal.aborted) setTemplates(value);
    }).catch(issue => { if (!controller.signal.aborted) setTemplatesError(errorText(issue)); });
    return () => controller.abort();
  }, [attempt]);
  useEffect(() => () => { update.current?.abort(); }, []);

  async function saveWeights(weights: MatchWeights) {
    if (!api || !config || update.current) return;
    const controller = new AbortController();
    update.current = controller;
    setSave(true);
    setWeightsError('');
    setNotice('');
    try {
      const saved = await api.saveWeights(config, weights, controller.signal);
      if (!controller.signal.aborted) { setConfig(saved); setNotice('Matchmaking weights saved.'); }
    } catch (issue) {
      if (!controller.signal.aborted) setWeightsError(errorText(issue));
    } finally {
      if (update.current === controller) update.current = null;
      if (!controller.signal.aborted) setSave(false);
    }
  }
  const current = templates?.find(prompt => prompt.key === key);
  const chooseTemplate = (next: AdminPromptKey) => {
    setPromptNotice('');
    setKey(next);
  };
  const reload = () => requestDashboardNavigation(() => setAttempt(value => value + 1));
  return <div className="mg-page">
    <header className="sl-intro"><div><h1>AI Engine</h1><p>Monitor model usage, adjust matchmaking weights, and manage writing prompts.</p></div>
      <button className="btn-ghost" type="button" disabled={save} onClick={reload}>Reload configuration</button></header>
    <ModelMetrics />
    <Notice error>{weightsError}</Notice>
    <Notice>{notice}</Notice>
    {config ? <MatchingWeights key={attempt + ':' + config.revision} config={config} saving={save} onDirty={setWeightsDirty} onSave={value => void saveWeights(value)} />
      : !weightsError && <p role="status">Loading matchmaking weights…</p>}
    <Panel title="Prompt templates">
      <Notice error>{templatesError}</Notice>
      {!templates && !templatesError && <p role="status">Loading prompt templates…</p>}
      {templates && <label className="mg-field">Prompt template<select value={key} onChange={event => {
        const next = event.target.value as AdminPromptKey;
        if (promptDirty) setSwitchTo(next);
        else chooseTemplate(next);
      }}>{Object.entries(adminPrompts).map(([id, definition]) => <option key={id} value={id}>{definition.title}</option>)}</select></label>}
    </Panel>
    <Notice>{promptNotice}</Notice>
    {current && <PromptStudio key={attempt + ':' + current.key + ':' + current.revision} template={current} onDirty={setPromptDirty}
      onUpdated={(value, message) => {
        setTemplates(prior => prior?.map(row => row.key === value.key ? value : row) ?? []);
        setPromptNotice(message);
      }} />}
    {switchTo && <ConfirmDialog title="Switch prompt templates?" confirm="Discard edits and switch"
      onClose={() => setSwitchTo(null)} onConfirm={() => { chooseTemplate(switchTo); setSwitchTo(null); }}>
      This discards unsaved edits to the current prompt. Saved drafts remain available.
    </ConfirmDialog>}
    {guard}
  </div>;
}
