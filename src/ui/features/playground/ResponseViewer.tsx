import * as React from 'react';
import { ChevronRight, UserCheck } from 'lucide-react';
import type { DataverseResponse } from '../../../shared/types/dataverse';
import { describeError } from '../../../shared/dataverse/errors';
import { formatBytes, formatDuration } from '../../../shared/utils/format';
import { Badge, Button, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, SearchInput } from '../../components/common';
import { JsonViewer } from '../../components/JsonViewer';
import { CodeEditor } from '../../components/editors';
import { cn } from '../../lib/cn';

export interface PlaygroundResult {
  response?: DataverseResponse<unknown>;
  error?: unknown;
  url: string;
  at: string;
}

function MetadataExplorer({ xml }: { xml: string }) {
  const [q, setQ] = React.useState('');
  const types = React.useMemo(() => {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    return Array.from(doc.getElementsByTagName('EntityType')).map((e) => ({
      name: e.getAttribute('Name') ?? '',
      key: e.getElementsByTagName('PropertyRef')[0]?.getAttribute('Name') ?? '',
      props: Array.from(e.getElementsByTagName('Property')).map((p) => `${p.getAttribute('Name')}: ${p.getAttribute('Type')?.replace('Edm.', '')}`),
      nav: Array.from(e.getElementsByTagName('NavigationProperty')).map((p) => p.getAttribute('Name') ?? ''),
    }));
  }, [xml]);
  const [open, setOpen] = React.useState<string | null>(null);
  const t = q.toLowerCase();
  const list = types.filter((x) => !t || x.name.toLowerCase().includes(t)).slice(0, 300);
  return (
    <div className="space-y-2 p-2">
      <SearchInput value={q} onChange={setQ} placeholder={`Search ${types.length} entity types`} />
      {list.map((e) => (
        <div key={e.name} className="rounded border border-border">
          <button className="flex w-full items-center gap-2 px-2 py-1 text-left text-[13px]" onClick={() => setOpen(open === e.name ? null : e.name)}>
            <ChevronRight className={cn('size-3 transition-transform', open === e.name && 'rotate-90')} />
            <code className="font-mono text-violet">{e.name}</code>
            <span className="text-xs text-muted-foreground">key {e.key} · {e.props.length} props · {e.nav.length} nav</span>
          </button>
          {open === e.name && (
            <div className="grid gap-2 border-t border-border p-2 text-[12px] md:grid-cols-2">
              <div><div className="font-semibold">Properties</div>{e.props.map((p) => <div key={p} className="font-mono">{p}</div>)}</div>
              <div><div className="font-semibold">Navigation properties</div>{e.nav.map((p) => <div key={p} className="font-mono">{p}</div>)}</div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export function ResponseViewer({ result, onNextPage, compact }: { result: PlaygroundResult | null; onNextPage?: (link: string) => void; compact?: boolean }) {
  const [tab, setTab] = React.useState<'pretty' | 'raw' | 'headers' | 'metadata'>('pretty');
  if (!result) return <div className="flex h-full items-center justify-center text-sm text-muted-foreground">Send a request to see the response.</div>;
  const r = result.response;
  const err = result.error ? describeError(result.error) : null;
  const status = r?.status ?? err?.status ?? 0;
  const ok = !!r && status < 400;
  const raw = r?.rawText ?? (result.error && typeof (result.error as any).details === 'object' ? JSON.stringify((result.error as any).details, null, 2) : err?.message ?? '');
  const isMetadata = !!r && /\$metadata/.test(result.url) && raw.trim().startsWith('<');
  const next = r && typeof r.data === 'object' && r.data ? (r.data as any)['@odata.nextLink'] : undefined;
  const count = r && typeof r.data === 'object' && r.data ? (r.data as any)['@odata.count'] : undefined;
  const rows = r && typeof r.data === 'object' && r.data && Array.isArray((r.data as any).value) ? (r.data as any).value.length : undefined;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-xs">
        <Badge variant={ok ? 'success' : 'destructive'} className="text-[12px]">{status || 'ERR'} {r?.statusText ?? err?.title}</Badge>
        {r && <span>{formatDuration(r.durationMs)}</span>}
        {r?.rawText && <span>{formatBytes(new Blob([r.rawText]).size)}</span>}
        {rows !== undefined && <span>{rows} rows</span>}
        {count !== undefined && <span>count {count}</span>}
        {r && <Badge variant="outline" title="Transport">{r.via}</Badge>}
        {r && r.attempts > 1 && <Badge variant="warning">{r.attempts} attempts</Badge>}
        {r?.impersonation.applied ? (
          <Badge variant="impersonation"><UserCheck className="size-3" /> as {r.impersonation.targetName} ({r.impersonation.header})</Badge>
        ) : r ? (
          <Badge variant="secondary" title={r.impersonation.reason}>authenticated identity</Badge>
        ) : null}
        {next && onNextPage && <Button size="xs" variant="outline" onClick={() => onNextPage(next)}>Next page →</Button>}
        <span className="ml-auto min-w-0 max-w-full truncate font-mono text-[12px] text-muted-foreground" title={result.url}>{result.url}</span>
        <CopyButton value={raw} label="response body" />
      </div>
      {err && (
        <div className="border-b border-destructive/30 bg-destructive/10 px-3 py-2 text-xs">
          <div className="font-semibold text-destructive">{err.title}: {err.message}</div>
          {err.hint && <div className="mt-0.5 text-muted-foreground">{err.hint}</div>}
        </div>
      )}
      {!compact && (
        <Tabs panelId="playground-response" value={tab} onChange={setTab} className="px-2" items={[{ value: 'pretty', label: 'Body' }, { value: 'raw', label: 'Raw' }, { value: 'headers', label: 'Headers', count: r ? Object.keys(r.headers).length : 0 }, ...(isMetadata ? [{ value: 'metadata' as const, label: '$metadata explorer' }] : [])]} />
      )}
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('playground-response', tab)}>
        {(tab === 'pretty' || compact) && (r && r.data !== null && typeof r.data === 'object' ? <JsonViewer value={r.data} className="m-2 border-0" defaultOpen={2} /> : <pre className="whitespace-pre-wrap break-all p-3 font-mono text-[12px]">{raw || (r?.status === 204 ? '204 No Content' : '')}</pre>)}
        {tab === 'raw' && !compact && <CodeEditor value={raw} readOnly language={isMetadata ? 'xml' : 'json'} />}
        {tab === 'headers' && !compact && r && (
          <table className="m-2 text-xs">
            <tbody>{Object.entries(r.headers).map(([k, v]) => <tr key={k} className="border-b border-border/50"><td className="py-0.5 pr-4 font-mono text-violet">{k}</td><td className="break-all font-mono">{v}</td></tr>)}</tbody>
          </table>
        )}
        {tab === 'metadata' && isMetadata && <MetadataExplorer xml={raw} />}
      </div>
    </div>
  );
}
