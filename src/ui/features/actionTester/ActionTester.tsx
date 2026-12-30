import * as React from 'react';
import { Copy, Loader2, Play, RefreshCw, Webhook } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { ActionTesterService, buildRequest, type OpParam, type Operation } from '../../../shared/services/ActionTesterService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { Badge, Button, Card, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { JsonViewer } from '../../components/JsonViewer';
import { DatePicker } from '../../components/DatePicker';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

const HINT: Record<string, string> = {
  Boolean: 'true or false', Integer: 'whole number', Picklist: 'option value (number)', Decimal: 'number', Float: 'number', Money: 'number', DateTime: 'date and time', Guid: 'GUID', StringArray: 'comma separated',
  EntityReference: 'table:guid', Entity: 'JSON object', EntityCollection: 'JSON array', String: 'text',
};

type Result = { status: number; ms: number; data: unknown; headers: Record<string, string> } | { error: string; status?: number };

export default function ActionTester({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const { confirm, dialog } = useConfirm();
  const [q, setQ] = React.useState('');
  const [kind, setKind] = React.useState<'all' | 'customapi' | 'action'>('all');
  const [sel, setSel] = React.useState<Operation | null>(null);
  const [inputs, setInputs] = React.useState<Record<string, string>>({});
  const [boundId, setBoundId] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);

  const ops = useAsync(client ? () => ActionTesterService.list(client) : null, [client]);
  const entities = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);

  const ctx = React.useMemo(() => {
    const map = new Map((entities.data ?? []).map((e) => [e.LogicalName, e]));
    return {
      boundId,
      entity: (logical: string) => {
        const e = map.get(logical);
        return { set: e?.EntitySetName ?? `${logical}s`, primaryId: e?.PrimaryIdAttribute ?? `${logical}id` };
      },
    };
  }, [entities.data, boundId]);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const t = q.trim().toLowerCase();
  const rows = (ops.data ?? []).filter((o) => (kind === 'all' || o.source === kind) && (!t || o.name.toLowerCase().includes(t) || o.display.toLowerCase().includes(t) || (o.boundEntity ?? '').includes(t)));
  const built = sel ? buildRequest(sel, inputs, ctx) : null;

  const choose = (o: Operation) => { setSel(o); setInputs({}); setBoundId(''); setResult(null); };

  const send = async () => {
    if (!sel || !built?.ok) return;
    const prod = env.type === 'PROD';
    const writes = built.request.method !== 'GET';
    if (writes || prod) {
      const ok = await confirm({
        title: `Run ${sel.name}?`,
        confirmLabel: 'Run',
        typeToConfirm: prod && writes ? env.name : undefined,
        message: (
          <div className="space-y-2 text-[13px]">
            <p>{sel.source === 'customapi' ? 'Custom API' : 'Custom action'} <code className="font-mono">{sel.name}</code> will run in <b>{env.name}</b>{writes ? ' and may change data' : ''}. Its plug-ins and workflow steps run as they would for any caller.</p>
            <pre className="max-h-40 overflow-auto rounded bg-secondary p-2 font-mono text-[12px]">{built.request.method} /{built.request.path}{built.request.body ? `\n${JSON.stringify(built.request.body, null, 2)}` : ''}</pre>
          </div>
        ),
      });
      if (!ok) return;
    }
    setRunning(true); setResult(null);
    try {
      setResult(await ActionTesterService.run(client, built.request));
    } catch (e) {
      const err = e as Error & { status?: number };
      setResult({ error: err.message, status: err.status });
    } finally {
      setRunning(false);
    }
  };

  const control = (p: OpParam) => {
    const v = inputs[p.name] ?? '';
    const set = (x: string) => setInputs((m) => ({ ...m, [p.name]: x }));
    if (p.kind === 'Boolean') return <Select value={v} onChange={(e) => set(e.target.value)} aria-label={p.name}><option value="">—</option><option value="true">true</option><option value="false">false</option></Select>;
    if (p.kind === 'DateTime') return <DatePicker withTime value={v} onChange={set} ariaLabel={p.name} className="w-full" />;
    if (p.kind === 'Entity' || p.kind === 'EntityCollection') return <Textarea rows={3} value={v} onChange={(e) => set(e.target.value)} className="font-mono text-xs" aria-label={p.name} placeholder={p.kind === 'Entity' ? '{ "name": "Contoso" }' : '[ { "name": "A" } ]'} spellCheck={false} />;
    return <Input value={v} onChange={(e) => set(e.target.value)} aria-label={p.name} placeholder={p.kind === 'EntityReference' && p.entity ? `${p.entity}:guid (or just the guid)` : HINT[p.kind]} className={cn(['Guid', 'EntityReference'].includes(p.kind) && 'font-mono')} />;
  };

  const detail = sel && (
    <div className="space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold">{sel.display}</h2>
        <code className="font-mono text-xs text-muted-foreground">{sel.name}</code>
        <Badge variant="outline">{sel.source === 'customapi' ? 'Custom API' : 'Custom action'}</Badge>
        <Badge variant="secondary">{sel.isFunction ? 'Function (GET)' : 'Action (POST)'}</Badge>
        <Badge variant="secondary">{sel.binding === 'Global' ? 'Global' : sel.binding === 'Entity' ? `Bound to ${sel.boundEntity}` : `Collection of ${sel.boundEntity}`}</Badge>
        {!sel.active && <Badge variant="destructive">{sel.source === 'action' ? 'Not activated' : 'Inactive'}</Badge>}
        {sel.isPrivate && <Badge variant="warning">Private</Badge>}
      </div>
      {sel.description && <p className="text-xs text-muted-foreground">{sel.description}</p>}
      {!sel.active && <Notice tone="warning">This {sel.source === 'action' ? 'action is not activated' : 'API is inactive'}; calling it will most likely fail.</Notice>}
      {sel.source === 'action' && <Notice tone="info">Action parameters are read from the process definition. Mark-as-optional is not stored there, so every parameter is treated as optional; leave a field empty to omit it.</Notice>}

      <Card className="space-y-3 p-3">
        <div className="text-[13px] font-semibold">Request</div>
        {sel.binding === 'Entity' && (
          <Field label={`${sel.boundEntity} record id *`} hint="The record this runs on."><Input value={boundId} onChange={(e) => setBoundId(e.target.value.trim())} className="font-mono" aria-label="Bound record id" placeholder="GUID" /></Field>
        )}
        {sel.request.length ? (
          <div className="grid gap-3 md:grid-cols-2">
            {sel.request.map((p) => (
              <Field key={p.name} label={<span>{p.name}{!p.optional && ' *'} <span className="font-normal text-muted-foreground">· {p.kind}{p.entity ? ` (${p.entity})` : ''}</span></span>}>{control(p)}</Field>
            ))}
          </div>
        ) : <div className="text-xs text-muted-foreground">No input parameters.</div>}
        <div className="rounded-md border border-border bg-secondary/40 p-2">
          <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">Request preview
            {built?.ok && <Button size="xs" variant="ghost" className="ml-auto" onClick={() => void navigator.clipboard.writeText(`${built.request.method} /api/data/${env.apiVersion}/${built.request.path}${built.request.body ? `\n${JSON.stringify(built.request.body, null, 2)}` : ''}`).then(() => notify({ tone: 'success', title: 'Request copied' }))}><Copy /> Copy</Button>}
          </div>
          {built?.ok ? (
            <pre className="max-h-48 overflow-auto font-mono text-[12px]">{built.request.method} /api/data/{env.apiVersion}/{built.request.path}{built.request.body ? `\n${JSON.stringify(built.request.body, null, 2)}` : ''}</pre>
          ) : <ul className="list-disc pl-4 text-xs text-warning">{built?.errors.map((e) => <li key={e}>{e}</li>)}</ul>}
        </div>
        <Button disabled={!built?.ok || running} onClick={() => void send()}>{running ? <Loader2 className="animate-spin" /> : <Play />} {sel.isFunction ? 'Call function' : 'Run action'}</Button>
      </Card>

      {sel.response.length > 0 && <div className="text-xs text-muted-foreground">Returns: {sel.response.map((r) => `${r.name} (${r.kind}${r.entity ? `: ${r.entity}` : ''})`).join(', ')}</div>}

      {running && <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Waiting for Dataverse…</div>}
      {result && (
        <Card className="space-y-2 p-3" data-testid="result">
          {'error' in result ? (
            <>
              <div className="flex items-center gap-2"><Badge variant="destructive">{result.status ? `HTTP ${result.status}` : 'Failed'}</Badge><span className="text-[13px] font-semibold">The call failed</span></div>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs text-destructive">{result.error}</pre>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2"><Badge variant={result.status < 300 ? 'success' : 'warning'}>HTTP {result.status}</Badge><span className="text-xs text-muted-foreground">{Math.round(result.ms)} ms</span></div>
              {result.data === null || result.data === '' ? <div className="text-xs text-muted-foreground">No content returned (the call succeeded).</div> : <JsonViewer value={result.data} defaultOpen={3} />}
            </>
          )}
        </Card>
      )}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<Webhook className="size-5" />} title="Custom Action & Custom API Tester" subtitle="Pick a custom API or custom process action, fill its parameters, preview the request, run it and read the response." actions={<Button size="sm" variant="outline" onClick={() => ops.reload()}><RefreshCw /> Reload list</Button>} />}
      <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[minmax(260px,340px)_1fr]">
        <div className="flex min-h-0 flex-col border-r border-border">
          <div className="space-y-2 border-b border-border p-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search by name or table" />
            <Select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Type"><option value="all">Custom APIs and actions</option><option value="customapi">Custom APIs only</option><option value="action">Custom actions only</option></Select>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {ops.loading && !ops.data ? <LoadingState label="Reading custom APIs and actions…" /> : ops.error ? <ErrorState error={ops.error} onRetry={ops.reload} /> : rows.map((o) => (
              <button key={`${o.source}:${o.id}`} onClick={() => choose(o)} className={cn('block w-full border-b border-border/50 px-3 py-1.5 text-left hover:bg-secondary/50', sel?.id === o.id && sel.source === o.source && 'bg-primary/10')}>
                <div className="flex items-center gap-1"><code className="truncate font-mono text-[12px]">{o.name}</code>{!o.active && <Badge variant="destructive">Off</Badge>}</div>
                <div className="truncate text-[12px] text-muted-foreground">{o.source === 'customapi' ? 'API' : 'Action'} · {o.isFunction ? 'function' : 'action'} · {o.binding === 'Global' ? 'global' : o.boundEntity} · {o.request.length} in / {o.response.length} out</div>
              </button>
            ))}
            {ops.data && !rows.length && <div className="p-4 text-center text-xs text-muted-foreground">Nothing matches.</div>}
          </div>
          <div className="border-t border-border px-3 py-1 text-[12px] text-muted-foreground">{rows.length} of {ops.data?.length ?? 0}</div>
        </div>
        <div className="min-h-0 overflow-auto">{sel ? detail : <EmptyState title="Select a custom API or action" message="Its parameters appear here, with a live preview of the request." icon={<Webhook className="size-8" />} />}</div>
      </div>
      {dialog}
    </div>
  );
}
