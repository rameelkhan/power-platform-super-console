import * as React from 'react';
import { BarChart3, ExternalLink, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { AuditService, type AuditEntry } from '../../../shared/services/AuditService';
import { NavigationService } from '../../../shared/services/NavigationService';
import { ExportService } from '../../../shared/services/ExportService';
import { isGuid, normalizeGuid } from '../../../shared/utils/guid';
import { Badge, Button, Card, Field, Tabs, Textarea, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, KeyValueGrid, LoadingState, Notice, PanelHeader, StateBadge } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { DateConditionFilter } from '../../components/DateConditionFilter';
import { dateProblem, dateRange, type DateCondition } from '../../../shared/utils/dateCondition';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { ChangesTable } from './AuditHistory';
import { mapLimit } from '../../../shared/utils/parallel';

type Tab = 'config' | 'review' | 'analysis' | 'retention';

interface ReviewRow { id: string; entries: AuditEntry[] | null; error?: string; deleted?: number }

function countBy<T>(list: T[], key: (t: T) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const x of list) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
}

function Bars({ title, data }: { title: string; data: [string, number][] }) {
  const max = Math.max(1, ...data.map((d) => d[1]));
  return (
    <Card className="p-3">
      <div className="mb-2 text-xs font-medium text-muted-foreground">{title}</div>
      <div className="space-y-1">
        {data.slice(0, 15).map(([k, v]) => (
          <div key={k} className="flex items-center gap-2 text-xs">
            <span className="w-40 truncate" title={k}>{k}</span>
            <div className="h-2.5 flex-1 rounded bg-muted"><div className="h-2.5 rounded bg-primary" style={{ width: `${(v / max) * 100}%` }} /></div>
            <span className="w-10 text-right font-mono">{v}</span>
          </div>
        ))}
        {!data.length && <span className="text-xs text-muted-foreground">No data</span>}
      </div>
    </Card>
  );
}

export default function AuditAdmin(_: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [tab, setTab] = React.useState<Tab>('config');
  const [entity, setEntity] = React.useState('');
  const config = useAsync(client && tab === 'config' ? () => AuditService.configuration(client, entity || undefined) : null, [client, tab, entity]);
  const [ids, setIds] = React.useState('');
  const [review, setReview] = React.useState<ReviewRow[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [analysis, setAnalysis] = React.useState<AuditEntry[] | null>(null);
  const [when, setWhen] = React.useState<DateCondition>({ op: 'last-x-days', days: 30 });
  const [analysisError, setAnalysisError] = React.useState<unknown>(null);
  const { confirm, dialog } = useConfirm();

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const parsedIds = Array.from(new Set(ids.split(/[\s,;]+/).map(normalizeGuid).filter(Boolean)));

  const runReview = async () => {
    setBusy(true);
    const rows: ReviewRow[] = parsedIds.map((id) => ({ id, entries: null }));
    setReview(rows);
    await mapLimit(parsedIds, async (_, i) => {
      try {
        rows[i] = { id: rows[i].id, entries: await AuditService.recordHistory(client, entity, rows[i].id) };
      } catch (e) {
        rows[i] = { id: rows[i].id, entries: [], error: (e as Error).message };
      }
      setReview([...rows]);
    }, 4);
    setBusy(false);
  };

  const runAnalysis = async () => {
    setBusy(true);
    setAnalysisError(null);
    try {
      const range = dateRange(when);
      const from = range.from?.toISOString(), before = range.before?.toISOString();
      let all: AuditEntry[] = [];
      let next: string | undefined;
      do {
        const r = await AuditService.query(client, { entity: entity || undefined, from, before, pageSize: 500 }, next);
        all = [...all, ...r.entries];
        next = r.nextLink;
      } while (next && all.length < 10000);
      setAnalysis(all);
    } catch (e) {
      setAnalysisError(e);
    } finally {
      setBusy(false);
    }
  };

  const deleteSelected = async () => {
    const list = Array.from(selected);
    const ok = await confirm({
      title: `Delete ALL audit history for ${list.length} record(s)?`,
      destructive: true,
      typeToConfirm: 'DELETE AUDIT',
      confirmLabel: 'Delete audit history',
      message: (
        <div className="space-y-2">
          <p>This calls the documented <code>DeleteRecordChangeHistory</code> action for each selected <code>{entity}</code> record. Audit history is permanently removed; it is not edited or rewritten.</p>
          <p className="text-xs text-muted-foreground">Requires the privilege to delete record change history (typically System Administrator). Export the history first if you need to retain it.</p>
        </div>
      ),
    });
    if (!ok) return;
    setBusy(true);
    const next = [...review];
    for (const id of list) {
      const i = next.findIndex((r) => r.id === id);
      try {
        const count = await AuditService.deleteRecordHistory(client, entity, id);
        next[i] = { ...next[i], deleted: count ?? 0 };
      } catch (e) {
        next[i] = { ...next[i], error: (e as Error).message };
      }
      setReview([...next]);
    }
    setBusy(false);
    notify({ tone: 'info', title: 'Audit deletion finished', message: 'See the result column. Results reflect the Dataverse responses only.' });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ShieldAlert className="size-5" />} title="Audit Administration" subtitle="Supported audit operations only: review, export, configuration inspection, analysis and documented deletion." />
      <div className="space-y-2 px-4 pt-2">
        <Notice tone="warning" title="Historical audit values cannot be modified">
          Audit records are system-generated compliance records. Dataverse provides no supported API to edit old/new values, and PPSC will never rewrite them or claim to have done so.
          Supported alternatives: export and annotate audit data externally, correct the <i>current</i> record value (which creates a new audit entry), or delete a record's full change history with <code>DeleteRecordChangeHistory</code> where policy permits.
        </Notice>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs<Tab> panelId="audit-admin" value={tab} onChange={setTab} className="border-0" items={[{ value: 'config', label: 'Configuration' }, { value: 'review', label: 'Bulk review & deletion' }, { value: 'analysis', label: 'Analysis & reporting' }, { value: 'retention', label: 'Retention' }]} />
          <div className="w-56"><EntityPicker value={entity} onChange={setEntity} placeholder={tab === 'analysis' ? 'All tables' : 'Choose a table…'} /></div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4" {...tabPanel('audit-admin', tab)}>
        {tab === 'config' && (config.loading ? <LoadingState /> : config.error ? <ErrorState error={config.error} /> : config.data && (
          <div className="space-y-3">
            <Card className="p-3">
              <KeyValueGrid
                items={[
                  ['Organization auditing', <StateBadge key="a" on={!!config.data.orgAuditEnabled} />],
                  ['User access auditing', <StateBadge key="u" on={!!config.data.userAccessAudit} />],
                  ['Read auditing', <StateBadge key="r" on={!!config.data.readAudit} />],
                  ['Retention (days)', config.data.retentionDays === -1 || config.data.retentionDays === null ? 'Forever' : String(config.data.retentionDays)],
                  ...(entity ? ([['Table auditing', <StateBadge key="e" on={!!config.data.entityAuditEnabled} />]] as [React.ReactNode, React.ReactNode][]) : []),
                ]}
              />
            </Card>
            {config.data.attributes && (
              <Card>
                <DataTable dense rows={config.data.attributes} rowKey={(a) => a.logicalName} columns={[{ key: 'logicalName', header: 'Column', render: (a) => <code className="font-mono text-xs text-violet">{a.logicalName}</code> }, { key: 'displayName', header: 'Display name' }, { key: 'auditEnabled', header: 'Auditing', render: (a) => <StateBadge on={a.auditEnabled} label={a.auditEnabled ? 'On' : 'Off'} /> }]} />
              </Card>
            )}
            <Notice tone="info">This view is read-only. To enable or disable auditing for tables and columns use the <b>Auditing Manager</b> tool; organization-wide settings live in the Power Platform admin center.</Notice>
          </div>
        ))}

        {tab === 'review' && (
          <div className="space-y-3">
            <Card className="space-y-2 p-3">
              <Field label="Record GUIDs (one per line, comma or space separated)" hint={`${parsedIds.length} valid GUID(s)`}>
                <Textarea rows={4} className="font-mono text-xs" value={ids} onChange={(e) => setIds(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!entity || !parsedIds.length || busy} onClick={() => void runReview()}>{busy && <Loader2 className="animate-spin" />} Load histories</Button>
                <Button size="sm" variant="outline" disabled={!review.length} onClick={() => ExportService.json(`audit-review-${entity}`, review)}>Export</Button>
                <Button size="sm" variant="outline" disabled={!selected.size} onClick={() => { for (const id of selected) void NavigationService.open(NavigationService.recordUrl(env, entity, id)); }}><ExternalLink /> Open selected ({selected.size})</Button>
                <Button size="sm" variant="destructive" disabled={!selected.size || busy} onClick={() => void deleteSelected()}><Trash2 /> Delete history of selected</Button>
              </div>
            </Card>
            <DataTable
              rows={review}
              rowKey={(r) => r.id}
              selectable
              selected={selected}
              onSelectedChange={setSelected}
              empty={<EmptyState title="No records loaded" />}
              renderExpanded={(r) => (
                <div className="space-y-2">
                  {(r.entries ?? []).map((e) => (
                    <div key={e.auditId} className="rounded border border-border p-2">
                      <div className="mb-1 text-xs"><Badge variant="outline">{e.operationLabel}</Badge> {new Date(e.createdOn).toLocaleString()} · {e.userName}</div>
                      <ChangesTable changes={e.changes} />
                    </div>
                  ))}
                </div>
              )}
              columns={[
                { key: 'id', header: 'Record', render: (r) => <code className="font-mono text-xs">{r.id}</code> },
                { key: 'entries', header: 'Audit entries', value: (r) => r.entries?.length ?? -1, render: (r) => (r.entries === null ? <Loader2 className="size-3.5 animate-spin" /> : r.entries.length) },
                { key: 'last', header: 'Last change', render: (r) => (r.entries?.[0] ? new Date(r.entries[0].createdOn).toLocaleString() : '—') },
                { key: 'result', header: 'Result', render: (r) => (r.error ? <span className="text-xs text-destructive">{r.error}</span> : r.deleted !== undefined ? <Badge variant="warning">Deleted {r.deleted} entries</Badge> : '') },
              ]}
            />
            {parsedIds.some((x) => !isGuid(x)) && <Notice tone="warning">Some values are not GUIDs and were ignored.</Notice>}
          </div>
        )}

        {tab === 'analysis' && (
          <div className="space-y-3">
            <Card className="flex flex-wrap items-end gap-2 p-3">
              <Field label="Changed on"><DateConditionFilter withTime anyTime={false} value={when} onChange={setWhen} label="Changed on" /></Field>
              <Button size="sm" disabled={busy || !!dateProblem(when)} onClick={() => void runAnalysis()}>{busy ? <Loader2 className="animate-spin" /> : <BarChart3 />} Analyse (max 10,000 entries)</Button>
              {analysis && <Button size="sm" variant="outline" onClick={() => ExportService.csv('audit-analysis', analysis.map((e) => ({ createdOn: e.createdOn, operation: e.operationLabel, operation__value: e.operation, user: e.userName, user__id: e.userId, objectName: e.objectName, objectId: e.objectId, objectType: e.objectType, attributes: e.changes.map((c) => c.attribute).join(' ') })))}>Export report</Button>}
            </Card>
            {analysisError ? <ErrorState error={analysisError} /> : analysis && (
              <div className="grid gap-3 lg:grid-cols-2">
                <Card className="p-3 lg:col-span-2 text-[13px]"><b>{analysis.length}</b> audit entries · {new Set(analysis.map((e) => e.objectId)).size} records · {new Set(analysis.map((e) => e.userId)).size} users</Card>
                <Bars title="By user" data={countBy(analysis, (e) => e.userName ?? e.userId ?? 'unknown')} />
                <Bars title="By operation" data={countBy(analysis, (e) => e.operationLabel)} />
                <Bars title="Most changed attributes" data={countBy(analysis.flatMap((e) => e.changes), (c) => c.attribute)} />
                <Bars title="By table" data={countBy(analysis, (e) => e.objectType ?? '—')} />
                <Bars title="By day" data={countBy(analysis, (e) => e.createdOn.slice(0, 10)).sort((a, b) => b[0].localeCompare(a[0]))} />
              </div>
            )}
          </div>
        )}

        {tab === 'retention' && (
          <div className="max-w-3xl space-y-3">
            <Notice tone="info" title="Supported retention and deletion options">
              <ul className="ml-4 list-disc space-y-1 text-[13px]">
                <li><b>Retention period</b> — configured per environment in the Power Platform admin center (Settings → Audit settings). Current value is shown on the Configuration tab.</li>
                <li><b>Delete a record's change history</b> — <code>DeleteRecordChangeHistory</code> (available on the Bulk review tab, with typed confirmation).</li>
                <li><b>Delete audit logs by date / table / type</b> — use the admin center "Free up capacity / Delete logs" experience, which runs as a system job.</li>
                <li><b>Long-term retention</b> — export audit data (CSV/JSON here, or Azure Synapse Link) before deleting.</li>
              </ul>
            </Notice>
            <Button variant="outline" onClick={() => chrome.tabs.create({ url: 'https://admin.powerplatform.microsoft.com/environments' })}><ExternalLink /> Open Power Platform admin center</Button>
          </div>
        )}
      </div>
      {dialog}
    </div>
  );
}
