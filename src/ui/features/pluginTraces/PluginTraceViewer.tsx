import * as React from 'react';
import { DateConditionFilter } from '../../components/DateConditionFilter';
import { Bug, Download, Loader2, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useAsync, useClient } from '../../hooks/useEnv';
import { PluginTraceService, TRACE_LEVELS, type PluginTrace, type TraceFilter, type TraceLevel } from '../../../shared/services/PluginTraceService';
import { orderKeys } from '../../../shared/utils/csv';
import { ExportService } from '../../../shared/services/ExportService';
import { formatDuration } from '../../../shared/utils/format';
import { Badge, Button, Checkbox, Field, Input, Select } from '../../components/ui/primitives';
import { EntityPicker } from '../../components/TablePicker';
import { CopyButton, EmptyState, ErrorState, FilterPanel, GuidText, KeyValueGrid, LoadingState, Notice, PanelHeader } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { useActiveEnv } from '../../hooks/useEnv';
import { ANY_DATE, dateProblem, dateRange, type DateCondition } from '../../../shared/utils/dateCondition';
import { cn } from '../../lib/cn';

function TraceDetails({ t }: { t: PluginTrace }) {
  return (
    <div className="space-y-2">
      <KeyValueGrid
        items={[
          ['Correlation ID', <GuidText key="c" value={t.correlationId} label="correlation ID" />],
          ['Request ID', <GuidText key="r" value={t.requestId} label="request ID" />],
          ['Step ID', <GuidText key="s" value={t.pluginStepId} label="step ID" />],
          ['Mode', t.mode],
          ['Depth', t.depth],
          ['Operation type', t.operationType],
          ['Start', t.startTime ? new Date(t.startTime).toLocaleString() : '—'],
        ]}
      />
      {t.exception && (
        <div>
          <div className="flex items-center text-xs font-semibold text-destructive">Exception / stack trace <CopyButton value={t.exception} label="exception" /></div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-destructive/30 bg-background p-2 font-mono text-[12px]">{t.exception}</pre>
        </div>
      )}
      {t.messageBlock && (
        <div>
          <div className="flex items-center text-xs font-semibold text-muted-foreground">Trace message block <CopyButton value={t.messageBlock} label="trace" /></div>
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 font-mono text-[12px]">{t.messageBlock}</pre>
        </div>
      )}
      {t.profile && (
        <div>
          <div className="text-xs font-semibold text-muted-foreground">Profile</div>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-background p-2 font-mono text-[12px]">{t.profile}</pre>
        </div>
      )}
    </div>
  );
}

export default function PluginTraceViewer({ compact }: FeatureProps) {
  const client = useClient();
  const notifyError = useAppStore((s) => s.notifyError);
  const notify = useAppStore((s) => s.notify);
  const env = useActiveEnv();
  const { confirm, dialog } = useConfirm();
  const [pendingLevel, setPendingLevel] = React.useState<TraceLevel | null>(null);
  const [savingLevel, setSavingLevel] = React.useState(false);
  const [filter, setFilter] = React.useState<TraceFilter>({});
  const [when, setWhen] = React.useState<DateCondition>(ANY_DATE);
  const [applied, setApplied] = React.useState<TraceFilter>({});
  const [traces, setTraces] = React.useState<PluginTrace[]>([]);
  const [next, setNext] = React.useState<string | undefined>();
  const [count, setCount] = React.useState<number | undefined>();
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const setting = useAsync(client && !compact ? () => PluginTraceService.settings(client) : null, [client]);

  const applyLevel = async () => {
    if (!client || pendingLevel === null) return;
    const prod = env?.type === 'PROD';
    const ok = await confirm({
      title: `Set plug-in trace logging to ${TRACE_LEVELS[pendingLevel].label}?`,
      confirmLabel: `Set to ${TRACE_LEVELS[pendingLevel].label}`,
      typeToConfirm: prod && pendingLevel === 2 ? env!.name : undefined,
      message: (
        <div className="space-y-2 text-[13px]">
          <p>This changes the setting for the <b>whole organization</b> ({env?.name}), for every user.</p>
          <p>{TRACE_LEVELS[pendingLevel].hint}</p>
          {prod && <p className="text-warning">This is a production environment. Prefer Exception, and set it back as soon as you have what you need.</p>}
        </div>
      ),
    });
    if (!ok) return;
    setSavingLevel(true);
    try {
      const now = await PluginTraceService.setLevel(client, pendingLevel);
      notify({ tone: now === pendingLevel ? 'success' : 'warning', title: now === pendingLevel ? `Trace logging is now ${TRACE_LEVELS[pendingLevel].label}` : 'The setting did not change', message: now === pendingLevel ? undefined : 'Dataverse kept the previous value. Check your privileges (System Administrator is needed).' });
      setPendingLevel(null);
      setting.reload();
    } catch (e) {
      notifyError('Could not change trace logging', e);
    } finally {
      setSavingLevel(false);
    }
  };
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
              <Button size="sm" variant="outline" onClick={() => ExportService.csv('plugin-traces', traces.map(({ messageBlock, exception, profile: _profile, ...r }) => orderKeys({ ...r, exception: exception?.slice(0, 2000), messageBlock: messageBlock?.slice(0, 2000) }, ['typeName', 'id'])))}><Download /> CSV (loaded)</Button>
              <Button size="sm" variant="outline" onClick={() => void loadAll()}><Download /> JSON (up to 5,000)</Button>
              <Button size="sm" variant="outline" onClick={() => void load(false)}><RefreshCw /> Refresh</Button>
            </>
          }
        />
      )}
      {!compact && (
        <div className="mx-4 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border p-2.5 text-[13px]" data-testid="trace-setting">
          <span className="font-medium">Trace logging for this organization</span>
          <Select value={String(pendingLevel ?? setting.data?.level ?? 0)} onChange={(e) => setPendingLevel(Number(e.target.value) as TraceLevel)} className="w-40" aria-label="Trace logging level" disabled={!setting.data || savingLevel}>
            {([0, 1, 2] as TraceLevel[]).map((l) => <option key={l} value={l}>{TRACE_LEVELS[l].label}</option>)}
          </Select>
          <Button size="sm" disabled={!setting.data || pendingLevel === null || pendingLevel === setting.data.level || savingLevel} onClick={() => void applyLevel()}>{savingLevel && <Loader2 className="animate-spin" />} Apply</Button>
          <span className="min-w-0 flex-1 text-xs text-muted-foreground">{TRACE_LEVELS[(pendingLevel ?? setting.data?.level ?? 0) as TraceLevel].hint}</span>
        </div>
      )}
      {setting.data?.level === 0 && <Notice tone="warning" className="mx-4 mt-2">Plug-in trace logging is <b>Off</b> for this organization, so no new traces are collected. Choose <b>Exception</b> or <b>All</b> above.</Notice>}
      {setting.data?.level === 2 && <Notice tone="info" className="mx-4 mt-2">Trace logging is set to <b>All</b>. Switch it back to <b>Exception</b> when you finish debugging.</Notice>}
      {dialog}
      <FilterPanel onReset={() => { setFilter({}); setWhen(ANY_DATE); setApplied({}); }} className={compact ? 'px-2' : undefined}>
        <Field label="Plugin type" className="w-56"><Input value={filter.typeName ?? ''} onChange={(e) => set({ typeName: e.target.value || undefined })} placeholder="contains…" /></Field>
        {!compact && <Field label="Message" className="w-28"><Input value={filter.messageName ?? ''} onChange={(e) => set({ messageName: e.target.value || undefined })} placeholder="Update" /></Field>}
        {!compact && <Field label="Table" className="w-52"><EntityPicker value={filter.entity ?? ''} onChange={(v) => set({ entity: v || undefined })} placeholder="All tables" /></Field>}
        {!compact && <Field label="Correlation ID" className="w-72"><Input value={filter.correlationId ?? ''} onChange={(e) => set({ correlationId: e.target.value || undefined })} className="font-mono" /></Field>}
        {!compact && <Field label="Exception contains" className="w-48"><Input value={filter.exceptionText ?? ''} onChange={(e) => set({ exceptionText: e.target.value || undefined })} /></Field>}
        {!compact && <Field label="Created on"><DateConditionFilter withTime value={when} onChange={setWhen} label="Created on" /></Field>}
        <div className="pb-1.5"><Checkbox checked={!!filter.onlyExceptions} onChange={(v) => set({ onlyExceptions: v || undefined })} label="Exceptions only" /></div>
        <Button size="sm" disabled={!!dateProblem(when)} onClick={() => { const r = dateRange(when); setApplied({ ...filter, from: r.from?.toISOString(), before: r.before?.toISOString() }); }}>Apply</Button>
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
              { key: 'typeName', header: 'Plugin type', render: (t) => <span className="break-all font-mono text-[12px]">{t.typeName.split(',')[0]}</span> },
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
