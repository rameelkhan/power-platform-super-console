import * as React from 'react';
import { Dices, Eye, FileJson, Loader2, Send, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { RecordJsonService, WRITE_MODES, parseJsonBody, planWrites, type PlannedWrite, type WriteMode, type WriteResult } from '../../../shared/services/RecordJsonService';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { defaultExecutionOptions, isSuppressionEnabled } from '../../../shared/dataverse/executionHeaders';
import { SampleJsonService } from '../../../shared/services/SampleJsonService';
import { isGuid, newId } from '../../../shared/utils/guid';
import { recordUrl } from '../../../shared/utils/url';
import { Badge, Button, Card, Checkbox, Input, Select } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { JsonEditor } from '../../components/editors';

const EXAMPLE = `{
  "name": "Contoso Ltd",
  "telephone1": "+1 555 0100",
  "parentaccountid@odata.bind": "/accounts(00000000-0000-0000-0000-000000000000)"
}`;

export default function JsonRecordWriter({ params, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [table, setTable] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [mode, setMode] = React.useState<WriteMode>('upsert');
  const [text, setText] = React.useState(EXAMPLE);
  const [returnRep, setReturnRep] = React.useState(false);
  const [stopOnError, setStopOnError] = React.useState(true);
  const [exec, setExec] = React.useState<DataverseUpdateExecutionOptions>(defaultExecutionOptions());
  const [meta, setMeta] = React.useState<{ entitySet: string; primaryId: string; logicalName: string } | null>(null);
  const [plan, setPlan] = React.useState<PlannedWrite[] | null>(null);
  const [results, setResults] = React.useState<WriteResult[] | null>(null);
  const [busy, setBusy] = React.useState('');
  const [sampleCount, setSampleCount] = React.useState(1);
  const [sampleRequired, setSampleRequired] = React.useState(false);
  const [sampleLookups, setSampleLookups] = React.useState(true);
  const [sampleNotes, setSampleNotes] = React.useState<string[]>([]);
  const [error, setError] = React.useState('');

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  /** A random body for the chosen table: real option values, real lookup targets, columns the API accepts on create. */
  const generateSample = async () => {
    if (!table.trim()) { setError('Choose the table first.'); return; }
    setError(''); setBusy('Generating a sample from the table definition…'); setPlan(null); setResults(null);
    try {
      await SampleJsonService.check(client, table.trim());
      const r = await SampleJsonService.generate(client, table.trim(), { count: sampleCount, requiredOnly: sampleRequired, noLookups: !sampleLookups });
      setText(JSON.stringify(r.body, null, 2));
      setSampleNotes(r.notes);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const build = async (): Promise<{ meta: NonNullable<typeof meta>; plan: PlannedWrite[] } | null> => {
    setError('');
    setResults(null);
    if (!table.trim()) { setError('Choose the table (logical name).'); return null; }
    const parsed = parseJsonBody(text);
    if (parsed.error) { setError(parsed.error); return null; }
    if (id.trim() && !isGuid(id)) { setError('The record id must be a GUID.'); return null; }
    try {
      const m = await RecordJsonService.resolveTable(client, table);
      setMeta(m);
      const p = planWrites(parsed.records, { entitySet: m.entitySet, primaryId: m.primaryId, id: id.trim() || undefined, mode });
      setPlan(p);
      return { meta: m, plan: p };
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  };

  const send = async () => {
    const b = await build();
    if (!b) return;
    if (b.plan.some((w) => w.error)) return;
    setBusy('Sending…');
    try {
      const out = await RecordJsonService.execute(client, b.plan, { primaryId: b.meta.primaryId, entitySet: b.meta.entitySet, returnRepresentation: returnRep, execution: isSuppressionEnabled(exec) ? exec : undefined, stopOnError }, (d, t) => setBusy(`Sending ${d} of ${t}…`));
      setResults(out);
      const failed = out.filter((r) => !r.ok).length;
      notify({ tone: failed ? 'warning' : 'success', title: failed ? `${out.length - failed} saved, ${failed} failed` : out.length === 1 ? `Record ${out[0].outcome}` : `${out.length} records saved` });
    } finally {
      setBusy('');
    }
  };

  const format = () => {
    const p = parseJsonBody(text);
    if (p.error) { setError(p.error); return; }
    setError('');
    const v = JSON.parse(text);
    setText(JSON.stringify(v, null, 2));
  };

  const body = (
    <div className="grid min-h-0 flex-1 gap-3 overflow-auto p-4 lg:grid-cols-[minmax(320px,380px)_1fr]">
      <div className="space-y-3">
        <Card className="space-y-2 p-3">
          <div className="text-xs font-medium text-muted-foreground">Table</div>
          <EntityPicker value={table} onChange={(v) => { setTable(v); setMeta(null); setPlan(null); }} placeholder="Table (logical name)…" />
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2">
            <Button size="sm" variant="outline" disabled={!table.trim() || !!busy} onClick={() => void generateSample()}>{busy.startsWith('Generating') ? <Loader2 className="animate-spin" /> : <Dices />} Generate sample body</Button>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">Records <Input type="number" min={1} max={25} value={sampleCount} onChange={(e) => setSampleCount(Math.max(1, Math.min(25, Number(e.target.value) || 1)))} className="h-7 w-16" aria-label="Number of sample records" /></label>
            <Checkbox checked={sampleRequired} onChange={setSampleRequired} label={<span className="text-xs">Required columns only</span>} />
            <Checkbox checked={sampleLookups} onChange={setSampleLookups} label={<span className="text-xs">Include lookups</span>} />
            <p className="w-full text-xs text-muted-foreground">Random values; choices and multi-select use real option values and lookups point to real records of this environment. Press again for a new random body.</p>
            {sampleNotes.length > 0 && <p className="w-full text-xs text-warning">{sampleNotes.slice(0, 4).join(' · ')}{sampleNotes.length > 4 ? ` · +${sampleNotes.length - 4} more` : ''}</p>}
          </div>
          <div className="text-xs font-medium text-muted-foreground">Record id <span className="font-normal">(optional)</span></div>
          <div className="flex gap-1">
            <Input value={id} onChange={(e) => { setId(e.target.value.trim()); setPlan(null); }} placeholder="Leave empty to let Dataverse generate one" className="font-mono" aria-label="Record id" />
            <Button size="sm" variant="outline" onClick={() => setId(newId())}>New</Button>
          </div>
          <div className="text-xs font-medium text-muted-foreground">When an id is given</div>
          <Select value={mode} onChange={(e) => { setMode(e.target.value as WriteMode); setPlan(null); }} aria-label="Write mode">{WRITE_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</Select>
          <p className="text-xs text-muted-foreground">{WRITE_MODES.find((m) => m.value === mode)!.hint}</p>
          <p className="text-xs text-muted-foreground">Without an id the record is created (POST) with a new id. For an array, ids are taken from each record’s primary-key property{meta ? <> (<code className="font-mono">{meta.primaryId}</code>)</> : null}.</p>
        </Card>
        <Card className="space-y-2 p-3">
          <Checkbox checked={returnRep} onChange={setReturnRep} label="Return the saved record (Prefer: return=representation)" />
          <Checkbox checked={stopOnError} onChange={setStopOnError} label="Stop at the first error (arrays)" />
          <details>
            <summary className="cursor-pointer text-xs text-muted-foreground">Execution options</summary>
            <div className="mt-1 space-y-1">
              <Checkbox checked={!!exec.bypassBusinessLogicExecution?.customSync} onChange={(v) => setExec({ ...exec, bypassBusinessLogicExecution: { customSync: v, customAsync: !!exec.bypassBusinessLogicExecution?.customAsync } })} label="Bypass custom synchronous plug-ins" />
              <Checkbox checked={!!exec.bypassBusinessLogicExecution?.customAsync} onChange={(v) => setExec({ ...exec, bypassBusinessLogicExecution: { customAsync: v, customSync: !!exec.bypassBusinessLogicExecution?.customSync } })} label="Bypass custom asynchronous plug-ins" />
              <Checkbox checked={!!exec.suppressCallbackRegistrationExpanderJob} onChange={(v) => setExec({ ...exec, suppressCallbackRegistrationExpanderJob: v })} label="Do not trigger Power Automate flows" />
              <p className="text-[12px] text-muted-foreground">Bypassing needs the “Bypass Custom Business Logic” privilege.</p>
            </div>
          </details>
        </Card>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => void build()} disabled={!!busy}><Eye /> Preview request</Button>
          <Button onClick={() => void send()} disabled={!!busy}>{busy ? <Loader2 className="animate-spin" /> : <Send />} Send</Button>
          {busy && <span className="self-center text-xs text-muted-foreground">{busy}</span>}
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <Card className="flex min-h-[260px] flex-col p-0">
          <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[13px] font-medium">Request body (Web API JSON)<span className="ml-auto"><Button size="xs" variant="ghost" onClick={format}><Wand2 /> Format</Button></span></div>
          <div className="min-h-[220px] flex-1"><JsonEditor value={text} onChange={(v) => { setText(v); setPlan(null); }} /></div>
        </Card>
        {error && <Notice tone="danger" title="Cannot send">{error}</Notice>}
        {plan && (
          <Card className="space-y-1 p-3">
            <div className="text-[13px] font-semibold">Request{plan.length > 1 ? 's' : ''}</div>
            <div className="max-h-60 space-y-1 overflow-auto">
              {plan.map((w) => (
                <div key={w.index} className="rounded-md border border-border/60 p-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2"><Badge variant={w.error ? 'destructive' : 'outline'}>{w.method}</Badge><code className="font-mono">{w.path}</code><span className="text-muted-foreground">· {w.action}</span></div>
                  {Object.keys(w.headers).length > 0 && <div className="font-mono text-[12px] text-muted-foreground">{Object.entries(w.headers).map(([k, v]) => `${k}: ${v}`).join(' · ')}</div>}
                  {w.error && <div className="text-destructive">{w.error}</div>}
                  {w.notes.map((n, i) => <div key={i} className="text-[12px] text-muted-foreground">{n}</div>)}
                </div>
              ))}
            </div>
          </Card>
        )}
        {results && (
          <Card className="space-y-1 p-3">
            <div className="text-[13px] font-semibold">Result</div>
            <div className="max-h-72 space-y-1 overflow-auto">
              {results.map((r) => (
                <div key={r.index} className="rounded-md border border-border/60 p-2 text-[12px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={r.ok ? 'success' : 'destructive'}>{r.ok ? r.outcome : 'failed'}</Badge>
                    {r.status && <span className="text-muted-foreground">HTTP {r.status}</span>}
                    {r.id && meta && <a className="font-mono text-primary hover:underline" target="_blank" rel="noreferrer" href={recordUrl(env.url, meta.logicalName, r.id, env.lastAppId)}>{r.id}</a>}
                    {r.id && <Button size="xs" variant="ghost" onClick={() => void navigator.clipboard.writeText(r.id!)}>Copy id</Button>}
                  </div>
                  {r.error && <div className="mt-1 whitespace-pre-wrap text-destructive">{r.error}</div>}
                  {r.representation !== undefined && <pre className="mt-1 max-h-40 overflow-auto rounded bg-muted/40 p-1 font-mono text-[12px]">{JSON.stringify(r.representation, null, 2)}</pre>}
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    </div>
  );
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<FileJson className="size-5" />} title="Create / Update from JSON" subtitle="Send a Web API (OData) JSON body to create or update a record — optionally with an id you choose — or an array of records." />
      {body}
    </div>
  );
}
