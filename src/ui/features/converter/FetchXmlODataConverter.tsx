import * as React from 'react';
import { ArrowLeftRight, ArrowRight, Copy, DatabaseZap, Loader2, Play, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { fetchXmlEntities } from '../../../shared/services/fetchxml/FetchXmlODataConverter';
import { formatXml } from '../../../shared/services/fetchxml/FetchXmlModel';
import { MetadataService } from '../../../shared/services/MetadataService';
import { FORMAT_LABEL, convertQuery, type QueryConversion, type QueryFormat } from '../../../shared/services/sql/convert';
import { formatSql } from '../../../shared/services/sql/format';
import { positionText, SqlError } from '../../../shared/services/sql/lexer';
import { describeError } from '../../../shared/dataverse/errors';
import { Button, Card } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { CodeEditor } from '../../components/editors';
import { copyToClipboard } from '../../../shared/utils/browser';
import { cn } from '../../lib/cn';

const FORMATS: QueryFormat[] = ['sql', 'fetchxml', 'odata'];
const LANGUAGE: Record<QueryFormat, string> = { sql: 'sql', fetchxml: 'xml', odata: 'plaintext' };
const SAMPLES: Record<QueryFormat, string> = {
  sql: "SELECT TOP 10 name, primarycontactid\nFROM account\nWHERE statecode = 0 AND name LIKE '%Contoso%'\nORDER BY name",
  fetchxml: `<fetch top="10">
  <entity name="account">
    <attribute name="name" />
    <attribute name="primarycontactid" />
    <order attribute="name" />
    <filter type="and">
      <condition attribute="statecode" operator="eq" value="0" />
      <condition attribute="name" operator="like" value="%Contoso%" />
    </filter>
  </entity>
</fetch>`,
  odata: "accounts?$select=name,_primarycontactid_value&$filter=statecode eq 0 and contains(name,'Contoso')&$orderby=name asc&$top=10",
};

function FormatPicker({ label, value, disabled, onChange }: { label: string; value: QueryFormat; disabled?: QueryFormat; onChange: (f: QueryFormat) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div role="radiogroup" aria-label={`${label} format`} className="flex rounded-md border border-border bg-background p-0.5">
        {FORMATS.map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={value === f}
            disabled={disabled === f}
            onClick={() => onChange(f)}
            className={cn('rounded px-3 py-1 text-[13px] transition-colors disabled:opacity-30', value === f ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {FORMAT_LABEL[f]}
          </button>
        ))}
      </div>
    </div>
  );
}

function errorMessage(e: unknown, input: string): string {
  const d = describeError(e);
  const where = e instanceof SqlError && e.pos !== undefined ? ` (${positionText(input, e.pos)})` : '';
  return `${d.message}${where}${d.hint ? ` — ${d.hint}` : ''}`;
}

export default function FetchXmlODataConverter({ compact, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [from, setFrom] = React.useState<QueryFormat>('fetchxml');
  const [to, setTo] = React.useState<QueryFormat>('odata');
  const [input, setInput] = React.useState(SAMPLES.fetchxml);
  const [result, setResult] = React.useState<QueryConversion | null>(null);
  const [busy, setBusy] = React.useState('');
  const [run, setRun] = React.useState<{ text: string; ok: boolean } | null>(null);
  /** Only the answer to the latest request is shown. */
  const latest = React.useRef(0);

  const clear = () => { latest.current++; setResult(null); setRun(null); setBusy(''); };
  React.useEffect(clear, [env?.id]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Metadata (entity sets, lookups, relationships) is read from the active environment." />;

  const convert = async (source = from, target = to, text = input) => {
    clear();
    const mine = latest.current;
    setBusy('Converting…');
    let r: QueryConversion;
    try {
      r = await convertQuery(client, source, target, text);
    } catch (e) {
      r = { output: '', warnings: [], error: errorMessage(e, text) };
    }
    if (mine !== latest.current) return;
    setResult(r);
    setBusy('');
  };

  /** Changing the source keeps the work: the last output becomes the input when it is in that format. */
  const pickFrom = (f: QueryFormat) => {
    if (f === from) return;
    const carry = f === to && result?.output && !result.notRunnable ? result.output : SAMPLES[f];
    setFrom(f);
    if (f === to) setTo(from);
    setInput(carry);
    clear();
  };

  /** Changing the target converts straight away once something has been converted. */
  const pickTo = (f: QueryFormat) => {
    if (f === to) return;
    setTo(f);
    if (result) void convert(from, f);
    else clear();
  };

  const format = () => {
    try {
      setInput(from === 'sql' ? formatSql(input) : formatXml(input));
    } catch {
      notify({ tone: 'error', title: `Cannot format invalid ${FORMAT_LABEL[from]}` });
    }
  };

  const test = async () => {
    if (!result?.output || !result.fetchXml) return;
    const mine = latest.current;
    setBusy('Running…');
    setRun(null);
    let outcome: { ok: boolean; text: string };
    try {
      let path = result.output;
      if (to !== 'odata') {
        const [root] = fetchXmlEntities(result.fetchXml);
        const set = (await MetadataService.listEntities(client)).find((e) => e.LogicalName === root)?.EntitySetName;
        if (!set) throw new Error(`Table "${root}" was not found in this environment.`);
        path = `${set}?fetchXml=${encodeURIComponent(result.fetchXml)}`;
      }
      const res = await client.request<{ value?: unknown[]; '@odata.count'?: number }>({ method: 'GET', path, headers: { Prefer: `odata.include-annotations="*"${result.headers?.Prefer ? `,${result.headers.Prefer}` : ''}` }, operation: 'Test converted query' });
      const rows = res.data?.value ?? [];
      outcome = { ok: true, text: `HTTP ${res.status} · ${rows.length} row(s) in ${Math.round(res.durationMs)} ms${typeof res.data?.['@odata.count'] === 'number' ? ` · total ${res.data['@odata.count']}` : ''}\n\n${JSON.stringify(rows.slice(0, 3), null, 2)}${rows.length > 3 ? `\n… ${rows.length - 3} more row(s)` : ''}` };
    } catch (e) {
      outcome = { ok: false, text: errorMessage(e, input) };
    }
    if (mine !== latest.current) return;
    setRun(outcome);
    setBusy('');
  };

  /** SQL Query gets whichever side is SQL. */
  const sql = from === 'sql' ? input : to === 'sql' ? result?.output : undefined;

  const copy = async (text: string, what: string) => {
    const ok = await copyToClipboard(text);
    notify({ tone: ok ? 'success' : 'error', title: ok ? `${what} copied` : 'Copy failed' });
  };

  const url = result?.output && to === 'odata' && !result.notRunnable ? `${env.url}/api/data/${env.apiVersion || 'v9.2'}/${result.output}` : undefined;
  const paneHeader = 'flex min-h-10 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-[13px] font-medium';

  const body = (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel/50 px-4 py-2">
        <FormatPicker label="From" value={from} onChange={pickFrom} />
        <Button size="iconSm" variant="ghost" aria-label="Swap formats" title="Swap formats" onClick={() => pickFrom(to)}><ArrowLeftRight /></Button>
        <FormatPicker label="To" value={to} disabled={from} onChange={pickTo} />
        <Button className="ml-auto" onClick={() => void convert()} disabled={!input.trim() || !!busy} title="Ctrl/⌘+Enter">
          {busy === 'Converting…' ? <Loader2 className="animate-spin" /> : <ArrowRight />} Convert
        </Button>
      </div>
      <div className="grid min-h-0 flex-1 gap-3 overflow-auto p-4 lg:grid-cols-2">
        <Card className="flex min-h-[320px] flex-col p-0">
          <div className={paneHeader}>
            {FORMAT_LABEL[from]} input
            <span className="ml-auto flex gap-1">
              {from !== 'odata' && <Button size="xs" variant="ghost" onClick={format}><Wand2 /> Format</Button>}
              <Button size="xs" variant="ghost" onClick={() => { setInput(SAMPLES[from]); clear(); }}>Sample</Button>
            </span>
          </div>
          <div className="min-h-[260px] flex-1"><CodeEditor key={`in-${from}`} value={input} onChange={(v) => { setInput(v); clear(); }} language={LANGUAGE[from]} onRun={() => void convert()} /></div>
        </Card>

        <Card className="flex min-h-[320px] flex-col p-0">
          <div className={paneHeader}>
            {FORMAT_LABEL[to]} output
            <span className="ml-auto flex flex-wrap gap-1">
              <Button size="xs" variant="ghost" disabled={!result?.output} onClick={() => void copy(result!.output, FORMAT_LABEL[to])}><Copy /> Copy</Button>
              {to === 'odata' && <Button size="xs" variant="ghost" disabled={!url} onClick={() => void copy(url!, 'Full URL')}><Copy /> Copy URL</Button>}
              <Button size="xs" variant="ghost" disabled={!result?.output || !result.fetchXml || result.notRunnable || !!busy} onClick={() => void test()}><Play /> Test run</Button>
              {openTool && sql && <Button size="xs" variant="ghost" onClick={() => openTool('sql-query', { sql })}><DatabaseZap /> Open in SQL Query</Button>}
            </span>
          </div>
          <div className="min-h-[200px] flex-1"><CodeEditor key={`out-${to}`} value={result?.output ?? ''} language={LANGUAGE[to]} readOnly /></div>
          {result?.headers?.Prefer && <div className="border-t border-border px-3 py-1 text-[11px] text-muted-foreground">Send header <code className="font-mono">Prefer: {result.headers.Prefer}</code></div>}
        </Card>

        <div className="space-y-2 lg:col-span-2" role="status">
          {busy === 'Running…' && <span className="text-xs text-muted-foreground">Running…</span>}
          {result?.error && <Notice tone="danger" title="Cannot convert">{result.error}</Notice>}
          {result && !result.error && !result.warnings.length && <Notice tone="success" title="Converted">Every part of the query was converted.</Notice>}
          {!!result?.warnings.length && <Notice tone="warning" title={`${result.warnings.length} note(s) — check before relying on the result`}><ul className="list-disc pl-5 text-xs">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Notice>}
          {run && <Notice tone={run.ok ? 'info' : 'danger'} title={run.ok ? 'Test run' : 'Test run failed'}><pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px]">{run.text}</pre></Notice>}
        </div>
      </div>
    </>
  );

  if (compact) return <div className="flex min-h-0 flex-1 flex-col">{body}</div>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ArrowLeftRight className="size-5" />} title="Query Converter" subtitle="SQL, FetchXML and OData — convert any one into another, using this environment’s metadata" />
      {body}
    </div>
  );
}
