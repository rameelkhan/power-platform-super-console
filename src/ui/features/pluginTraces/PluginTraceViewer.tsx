import * as React from 'react';
import { Bug, Download, Loader2, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useAsync, useClient } from '../../hooks/useEnv';
import { PluginTraceService, type PluginTrace, type TraceFilter } from '../../../shared/services/PluginTraceService';
import { ExportService } from '../../../shared/services/ExportService';
import { formatDuration } from '../../../shared/utils/format';
import { Badge, Button, Checkbox, Field, Input } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, FilterPanel, GuidText, KeyValueGrid, LoadingState, Notice, PanelHeader } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { cn } from '../../lib/cn';

function TraceDetails({ t }: { t: PluginTrace }) {
  return (
    <div className="space-y-2">
      <KeyValueGrid
        items={[
          ['Correlation ID', <GuidText key="c" value={t.correlationId} label="correlation ID" />],
          ['Request ID', <GuidText key="r" value={t.requestId} label="request ID" />],
          ['Step ID', <GuidText key="s" value={t.pluginStepId} label="step ID" />],
          ['Mode / depth', `${t.mode} · depth ${t.depth} · ${t.operationType}`],
          ['Start', t.startTime ? new Date(t.startTime).toLocaleString() : '—'],
        ]}
      />
      {t.exception && (
        <div>
          <div className="flex items-center text-xs font-semibold text-destructive">Exception / stack trace <CopyButton value={t.exception} label="exception" /></div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-destructive/30 bg-background p-2 font-mono text-[11px]">{t.exception}</pre>
        </div>
      )}
      {t.messageBlock && (
        <div>
          <div className="flex items-center text-xs font-semibold text-muted-foreground">Trace message block <CopyButton value={t.messageBlock} label="trace" /></div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 font-mono text-[11px]">{t.messageBlock}</pre>
        </div>
      )}
      {t.profile && (
        <div>
          <div className="text-xs font-semibold text-muted-foreground">Profile</div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 font-mono text-[11px]">{t.profile}</pre>
        </div>
      )}
    </div>
  );
}

export default function PluginTraceViewer({ compact }: FeatureProps) {
  const client = useClient();
  const notifyError = useAppStore((s) => s.notifyError);
  const [filter, setFilter] = React.useState<TraceFilter>({});
  const [applied, setApplied] = React.useState<TraceFilter>({});
  const [traces, setTraces] = React.useState<PluginTrace[]>([]);
  const [next, setNext] = React.useState<string | undefined>();
  const [count, setCount] = React.useState<number | undefined>();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const setting = useAsync(client && !compact ? () => PluginTraceService.settings(client) : null, [client]);
  const pageSize = compact ? 20 : 50;

  const load = React.useCallback(
    async (more: boolean) => {
      if (!client) return;
      setLoading(true);
      setError(null);
      try {
        const r = await PluginTraceService.page(client, applied, pageSize, more ? next : undefined);
        setTraces((cur) => (more ? [...cur, ...r.traces] : r.traces));
        setNext(r.nextLink);
        if (!more) setCount(r.count);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [client, applied, next, pageSize],
  );

  React.useEffect(() => {
    void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, applied]);

  if (!client) return <EmptyState title="No environment selected" />;
  const set = (p: Partial<TraceFilter>) => setFilter((f) => ({ ...f, ...p }));

  const loadAll = async () => {
    let link = next;
    let all = [...traces];
    try {
      while (link && all.length < 5000) {
        const r = await PluginTraceService.page(client, applied, 500, link);
        all = [...all, ...r.traces];
        link = r.nextLink;
      }
      ExportService.json('plugin-traces', all);
    } catch (e) {
      notifyError('Export failed', e);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && (
        <PanelHeader
          icon={<Bug className="size-5" />}
          title="Plugin Trace Log Viewer"
          subtitle={setting.data ? `Organization trace setting: ${setting.data.label}` : 'plugintracelog'}
          actions={
            <>
              <Button size="sm" variant="outline" onClick={() => ExportService.csv('plugin-traces', traces.map(({ messageBlock, exception, profile: _profile, ...r }) => ({ ...r, exception: exception?.slice(0, 2000), messageBlock: messageBlock?.slice(0, 2000) })))}><Download /> CSV (loaded)</Button>
              <Button size="sm" variant="outline" onClick={() => void loadAll()}><Download /> JSON (up to 5,000)</Button>
              <Button size="sm" variant="outline" onClick={() => void load(false)}><RefreshCw /> Refresh</Button>
            </>
          }
        />
      )}
      {setting.data?.level === 0 && <Notice tone="warning" className="mx-4 mt-2">Plug-in trace logging is <b>Off</b> for this organization. Enable it in System Settings → Customization to collect new traces.</Notice>}
      <FilterPanel onReset={() => { setFilter({}); setApplied({}); }} className={compact ? 'px-2' : undefined}>
        <Field label="Plugin type" className="w-56"><Input value={filter.typeName ?? ''} onChange={(e) => set({ typeName: e.target.value || undefined })} placeholder="contains…" /></Field>
        {!compact && <Field label="Message" className="w-28"><Input value={filter.messageName ?? ''} onChange={(e) => set({ messageName: e.target.value || undefined })} placeholder="Update" /></Field>}
        {!compact && <Field label="Entity" className="w-32"><Input value={filter.entity ?? ''} onChange={(e) => set({ entity: e.target.value || undefined })} placeholder="account" /></Field>}
        {!compact && <Field label="Correlation ID" className="w-72"><Input value={filter.correlationId ?? ''} onChange={(e) => set({ correlationId: e.target.value || undefined })} className="font-mono" /></Field>}
        {!compact && <Field label="Exception contains" className="w-48"><Input value={filter.exceptionText ?? ''} onChange={(e) => set({ exceptionText: e.target.value || undefined })} /></Field>}
        {!compact && <Field label="From" className="w-44"><Input type="datetime-local" value={filter.from ?? ''} onChange={(e) => set({ from: e.target.value || undefined })} /></Field>}
        {!compact && <Field label="To" className="w-44"><Input type="datetime-local" value={filter.to ?? ''} onChange={(e) => set({ to: e.target.value || undefined })} /></Field>}
        <div className="pb-1.5"><Checkbox checked={!!filter.onlyExceptions} onChange={(v) => set({ onlyExceptions: v || undefined })} label="Exceptions only" /></div>
        <Button size="sm" onClick={() => setApplied({ ...filter })}>Apply</Button>
      </FilterPanel>
      {error ? (
        <ErrorState error={error} onRetry={() => void load(false)} />
      ) : (
        <>
          <DataTable
            className={cn('flex-1', compact && 'max-h-[360px]')}
            dense
            rows={traces}
            rowKey={(t) => t.id}
            empty={loading ? <LoadingState /> : <EmptyState title="No trace logs match" />}
            rowClassName={(t) => (t.hasException ? 'bg-destructive/5' : undefined)}
            renderExpanded={(t) => <TraceDetails t={t} />}
            columns={[
              { key: 'createdOn', header: 'Created', render: (t) => <span className="whitespace-nowrap text-xs">{new Date(t.createdOn).toLocaleString()}</span>, width: '150px' },
              { key: 'typeName', header: 'Plugin type', render: (t) => <span className="break-all font-mono text-[11px]">{t.typeName.split(',')[0]}</span> },
              { key: 'messageName', header: 'Message', render: (t) => <Badge variant="outline">{t.messageName}</Badge> },
              ...(compact ? [] : [{ key: 'primaryEntity', header: 'Entity', render: (t: PluginTrace) => <code className="font-mono text-xs">{t.primaryEntity}</code> }]),
              { key: 'durationMs', header: 'Duration', render: (t) => (t.durationMs !== null ? <span className={cn('text-xs', t.durationMs > 2000 && 'text-warning')}>{formatDuration(t.durationMs)}</span> : '—'), value: (t) => t.durationMs ?? -1 },
              ...(compact ? [] : [{ key: 'mode', header: 'Mode', render: (t: PluginTrace) => <span className="text-xs">{t.mode} · d{t.depth}</span> }]),
              { key: 'hasException', header: 'Result', render: (t) => (t.hasException ? <Badge variant="destructive">Exception</Badge> : <Badge variant="success">OK</Badge>), value: (t) => Number(t.hasException) },
              ...(compact ? [] : [{ key: 'correlationId', header: 'Correlation', sortable: false, render: (t: PluginTrace) => <span onClick={(e) => e.stopPropagation()}><CopyButton value={t.correlationId} label="correlation ID" /></span>, width: '60px' }]),
            ]}
          />
          <div className="flex items-center gap-2 border-t border-border px-4 py-1.5 text-xs text-muted-foreground">
            Loaded {traces.length}{count !== undefined ? ` of ${count}` : ''}
            {next && <Button size="xs" variant="outline" onClick={() => void load(true)} disabled={loading}>{loading && <Loader2 className="animate-spin" />} Load next page</Button>}
          </div>
        </>
      )}
    </div>
  );
}
