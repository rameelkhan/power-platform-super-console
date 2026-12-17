import * as React from 'react';
import { ArrowLeftRight, Copy, Loader2, Play, Wand2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { fetchXmlEntities, fetchXmlToOData, loadODataContext, oDataSetName, oDataToFetchXml, entityForSet, type Conversion } from '../../../shared/services/fetchxml/FetchXmlODataConverter';
import { formatXml } from '../../../shared/services/fetchxml/FetchXmlModel';
import { describeError } from '../../../shared/dataverse/errors';
import { Button, Card, Tabs } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { CodeEditor } from '../../components/editors';
import { copyToClipboard } from '../../../shared/utils/browser';

type Direction = 'fetch-to-odata' | 'odata-to-fetch';

const SAMPLE_FETCH = `<fetch top="10">
  <entity name="account">
    <attribute name="name" />
    <attribute name="primarycontactid" />
    <order attribute="name" />
    <filter type="and">
      <condition attribute="statecode" operator="eq" value="0" />
      <condition attribute="name" operator="like" value="%Contoso%" />
    </filter>
  </entity>
</fetch>`;
const SAMPLE_ODATA = "accounts?$select=name,_primarycontactid_value&$filter=statecode eq 0 and contains(name,'Contoso')&$orderby=name asc&$top=10";

export default function FetchXmlODataConverter({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [dir, setDir] = React.useState<Direction>('fetch-to-odata');
  const [input, setInput] = React.useState(SAMPLE_FETCH);
  const [result, setResult] = React.useState<Conversion | null>(null);
  const [busy, setBusy] = React.useState('');
  const [run, setRun] = React.useState<{ text: string; ok: boolean } | null>(null);

  if (!client || !env) return <EmptyState title="No environment selected" message="Metadata (entity sets, lookups, relationships) is read from the active environment." />;

  const switchDir = (d: Direction) => {
    if (d === dir) return;
    // Carry the last result across so the tool can be used as a round-trip.
    const carry = result && !result.error && result.output ? result.output : d === 'fetch-to-odata' ? SAMPLE_FETCH : SAMPLE_ODATA;
    setDir(d);
    setInput(carry);
    setResult(null);
    setRun(null);
  };

  const convert = async () => {
    setBusy('Reading metadata…');
    setRun(null);
    try {
      let r: Conversion;
      if (dir === 'fetch-to-odata') {
        const ctx = await loadODataContext(client, fetchXmlEntities(input));
        r = fetchXmlToOData(input, ctx);
      } else {
        const set = oDataSetName(input);
        const logical = set ? await entityForSet(client, set) : undefined;
        let known = logical ? [logical] : [];
        let ctx = await loadODataContext(client, known);
        r = oDataToFetchXml(input, ctx);
        // $expand targets (and nested expands) need their own relationships: load the tables the result links to and convert again.
        for (let pass = 0; pass < 3 && r.output; pass++) {
          const more = fetchXmlEntities(r.output).filter((n) => !known.includes(n));
          if (!more.length) break;
          known = [...known, ...more];
          ctx = await loadODataContext(client, known);
          r = oDataToFetchXml(input, ctx);
        }
        if (r.output) { try { r = { ...r, output: formatXml(r.output) }; } catch { /* keep as built */ } }
      }
      setResult(r);
    } catch (e) {
      setResult({ output: '', warnings: [], error: `${describeError(e).title}: ${describeError(e).message}` });
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    if (!result?.output) return;
    setBusy('Running…');
    try {
      const path = dir === 'fetch-to-odata' ? result.output : `${oDataSetName(input)}?fetchXml=${encodeURIComponent(result.output)}`;
      const res = await client.request<{ value?: unknown[]; '@odata.count'?: number }>({ method: 'GET', path, headers: { Prefer: `odata.include-annotations="*"${result.headers?.Prefer ? `,${result.headers.Prefer}` : ''}` }, operation: 'Test converted query' });
      const rows = res.data?.value ?? [];
      setRun({ ok: true, text: `HTTP ${res.status} · ${rows.length} row(s) in ${Math.round(res.durationMs)} ms${typeof res.data?.['@odata.count'] === 'number' ? ` · total ${res.data['@odata.count']}` : ''}\n\n${JSON.stringify(rows.slice(0, 3), null, 2)}${rows.length > 3 ? `\n… ${rows.length - 3} more row(s)` : ''}` });
    } catch (e) {
      setRun({ ok: false, text: `${describeError(e).title}: ${describeError(e).message}` });
    } finally {
      setBusy('');
    }
  };

  const copy = async (text: string, what: string) => {
    const ok = await copyToClipboard(text);
    notify({ tone: ok ? 'success' : 'error', title: ok ? `${what} copied` : 'Copy failed' });
  };

  const outLang = dir === 'fetch-to-odata' ? 'plaintext' : 'xml';
  const full = result?.output && dir === 'fetch-to-odata' ? `${env.url}/api/data/${env.apiVersion || 'v9.2'}/${result.output}` : result?.output;

  const body = (
    <div className="grid min-h-0 flex-1 gap-3 overflow-auto p-4 lg:grid-cols-2">
      <Card className="flex min-h-[320px] flex-col p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[13px] font-medium">
          {dir === 'fetch-to-odata' ? 'FetchXML' : 'OData (Web API) query'}
          <span className="ml-auto flex gap-1">
            {dir === 'fetch-to-odata' && <Button size="xs" variant="ghost" onClick={() => { try { setInput(formatXml(input)); } catch { notify({ tone: 'error', title: 'Cannot format invalid XML' }); } }}><Wand2 /> Format</Button>}
            <Button size="xs" variant="ghost" onClick={() => { setInput(dir === 'fetch-to-odata' ? SAMPLE_FETCH : SAMPLE_ODATA); setResult(null); }}>Sample</Button>
          </span>
        </div>
        <div className="min-h-[260px] flex-1"><CodeEditor value={input} onChange={(v) => { setInput(v); }} language={dir === 'fetch-to-odata' ? 'xml' : 'plaintext'} /></div>
        <div className="flex items-center gap-2 border-t border-border px-3 py-2">
          <Button onClick={() => void convert()} disabled={!input.trim() || !!busy}>{busy && busy !== 'Running…' ? <Loader2 className="animate-spin" /> : <ArrowLeftRight />} Convert</Button>
          {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
        </div>
      </Card>

      <Card className="flex min-h-[320px] flex-col p-0">
        <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-[13px] font-medium">
          {dir === 'fetch-to-odata' ? 'OData (Web API) query' : 'FetchXML'}
          <span className="ml-auto flex gap-1">
            <Button size="xs" variant="ghost" disabled={!result?.output} onClick={() => void copy(result!.output, dir === 'fetch-to-odata' ? 'Query' : 'FetchXML')}><Copy /> Copy</Button>
            {dir === 'fetch-to-odata' && <Button size="xs" variant="ghost" disabled={!full} onClick={() => void copy(full!, 'Full URL')}><Copy /> Copy URL</Button>}
            <Button size="xs" variant="ghost" disabled={!result?.output || !!busy} onClick={() => void test()}><Play /> Test run</Button>
          </span>
        </div>
        <div className="min-h-[200px] flex-1"><CodeEditor value={result?.output ?? ''} language={outLang} readOnly /></div>
        {result?.headers?.Prefer && <div className="border-t border-border px-3 py-1 text-[11px] text-muted-foreground">Send header <code className="font-mono">Prefer: {result.headers.Prefer}</code></div>}
      </Card>

      <div className="space-y-2 lg:col-span-2">
        {result?.error && <Notice tone="danger" title="Cannot convert">{result.error}</Notice>}
        {result && !result.error && !result.warnings.length && <Notice tone="success" title="Converted">Every part of the query was converted.</Notice>}
        {!!result?.warnings.length && <Notice tone="warning" title={`${result.warnings.length} note(s) — check before relying on the result`}><ul className="list-disc pl-5 text-xs">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></Notice>}
        {run && <Notice tone={run.ok ? 'info' : 'danger'} title={run.ok ? 'Test run' : 'Test run failed'}><pre className="max-h-64 overflow-auto whitespace-pre-wrap font-mono text-[11px]">{run.text}</pre></Notice>}
      </div>
    </div>
  );

  const tabs = <Tabs value={dir} onChange={(v) => switchDir(v as Direction)} className="border-0" items={[{ value: 'fetch-to-odata', label: 'FetchXML → OData' }, { value: 'odata-to-fetch', label: 'OData → FetchXML' }]} />;
  if (compact) return <div className="flex min-h-0 flex-1 flex-col">{tabs}{body}</div>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ArrowLeftRight className="size-5" />} title="FetchXML ⇄ OData" subtitle="Convert a FetchXML query to a Dataverse Web API query and back, using this environment’s metadata for entity sets, lookups and relationships." />
      <div className="border-b border-border px-4">{tabs}</div>
      {body}
    </div>
  );
}
