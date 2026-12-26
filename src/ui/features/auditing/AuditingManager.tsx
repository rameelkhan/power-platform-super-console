import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { CheckCircle2, Loader2, RefreshCw, RotateCcw, ShieldCheck, ShieldOff, XCircle } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import {
  AuditingManagerService,
  type AuditAttributeRow,
  type AuditChangeResult,
  type AuditTableRow,
  type AuditTarget,
} from '../../../shared/services/AuditingManagerService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Card, Checkbox, Field, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, LogicalNameBadge, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

type TableFilter = 'all' | 'enabled' | 'disabled' | 'custom' | 'standard';
type AttrFilter = 'all' | 'enabled' | 'disabled' | 'changeable' | 'locked';

interface PendingChange { target: AuditTarget; enabled: boolean; label: string }

const targetKey = (t: AuditTarget) => (t.kind === 'table' ? `t:${t.table}` : `a:${t.table}.${t.attribute}`);

export default function AuditingManager(_: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const { confirm, dialog } = useConfirm();

  const [force, setForce] = React.useState(0);
  const org = useAsync(client ? () => AuditingManagerService.orgSettings(client) : null, [client, force]);
  const tables = useAsync(client ? () => AuditingManagerService.listTables(client, force > 0) : null, [client, force]);

  const [tableSearch, setTableSearch] = React.useState('');
  const [tableFilter, setTableFilter] = React.useState<TableFilter>('all');
  const [table, setTable] = React.useState<string>('');
  const attrs = useAsync(client && table ? () => AuditingManagerService.listAttributes(client, table, force > 0) : null, [client, table, force]);

  const [attrSearch, setAttrSearch] = React.useState('');
  const [attrFilter, setAttrFilter] = React.useState<AttrFilter>('all');
  const [typeFilter, setTypeFilter] = React.useState('');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [solution, setSolution] = React.useState('');
  const [publish, setPublish] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [results, setResults] = React.useState<{ change: PendingChange; result: AuditChangeResult }[] | null>(null);
  const [publishInfo, setPublishInfo] = React.useState<string | null>(null);

  React.useEffect(() => setSelected(new Set()), [table]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Select or detect a Dataverse environment first." />;

  const tableRow = tables.data?.find((t) => t.logicalName === table);
  const q = tableSearch.trim().toLowerCase();
  const visibleTables = (tables.data ?? []).filter((t) => {
    if (q && !matchesQuery(q, t.displayName, t.logicalName)) return false;
    if (tableFilter === 'enabled') return t.auditEnabled;
    if (tableFilter === 'disabled') return !t.auditEnabled;
    if (tableFilter === 'custom') return t.isCustom;
    if (tableFilter === 'standard') return !t.isCustom;
    return true;
  });

  const aq = attrSearch.trim().toLowerCase();
  const types = Array.from(new Set((attrs.data ?? []).map((a) => a.dataType))).sort();
  const visibleAttrs = (attrs.data ?? []).filter((a) => {
    if (aq && !matchesQuery(aq, a.displayName, a.logicalName)) return false;
    if (typeFilter && a.dataType !== typeFilter) return false;
    if (attrFilter === 'enabled') return a.auditEnabled;
    if (attrFilter === 'disabled') return !a.auditEnabled;
    if (attrFilter === 'changeable') return a.canChange;
    if (attrFilter === 'locked') return !a.canChange;
    return true;
  });

  const execute = async (changes: PendingChange[], title: string) => {
    if (!changes.length) return;
    const enabling = changes.filter((c) => c.enabled).length;
    const disabling = changes.length - enabling;
    const tablesAffected = new Set(changes.map((c) => c.target.table)).size;
    const tableLevel = changes.filter((c) => c.target.kind === 'table').length;
    const ok = await confirm({
      title,
      destructive: disabling > 0,
      confirmLabel: 'Apply auditing changes',
      typeToConfirm: env.type === 'PROD' ? env.name : undefined,
      message: (
        <div className="space-y-2">
          <p>
            <b>{tablesAffected}</b> table(s) · <b>{tableLevel}</b> table-level change(s) · <b>{changes.length - tableLevel}</b> column change(s).
          </p>
          <p>
            {enabling > 0 && <Badge variant="success">ENABLE auditing: {enabling}</Badge>}{' '}
            {disabling > 0 && <Badge variant="destructive">DISABLE auditing: {disabling}</Badge>}
          </p>
          <div className="max-h-40 overflow-auto rounded border border-border p-2 font-mono text-[12px]">
            {changes.map((c) => <div key={targetKey(c.target)}>{c.enabled ? '＋' : '－'} {c.label}</div>)}
          </div>
          <p className="text-xs text-muted-foreground">
            Each definition is retrieved in full, only <code>IsAuditEnabled</code> is changed, and it is written back with <code>PUT</code> + <code>MSCRM.MergeLabels: true</code>.
            {publish ? ' The affected tables are published afterwards.' : ' Publishing is disabled — publish customizations yourself.'}
            {!org.data?.isAuditEnabled && ' Organization auditing is OFF: no audit data is recorded until it is enabled.'}
          </p>
        </div>
      ),
    });
    if (!ok) return;
    setBusy(true);
    setResults(null);
    setPublishInfo(null);
    setProgress({ done: 0, total: changes.length });
    const out = await AuditingManagerService.apply(client, changes.map((c) => ({ target: c.target, enabled: c.enabled })), {
      solution,
      publish,
      onProgress: (done, total) => setProgress({ done, total }),
    });
    const merged = out.results.map((result, i) => ({ change: changes[i], result }));
    setResults(merged);
    setPublishInfo(out.published === undefined ? null : out.published ? 'Published affected tables.' : `Publish failed: ${out.publishError}`);
    setProgress(null);
    setBusy(false);
    setSelected(new Set());
    const failed = merged.filter((r) => !r.result.ok).length;
    notify({ tone: failed ? 'warning' : 'success', title: failed ? `${failed} auditing change(s) failed` : 'Auditing updated and verified', message: `${merged.length - failed} succeeded.` });
    setForce((f) => f + 1);
  };

  const tableChange = (t: AuditTableRow, enabled: boolean) =>
    execute([{ target: { kind: 'table', table: t.logicalName }, enabled, label: `${t.logicalName} (table)` }], `${enabled ? 'Enable' : 'Disable'} auditing for table ${t.logicalName}?`);

  const attrChanges = (list: AuditAttributeRow[], enabled: boolean): PendingChange[] =>
    list.filter((a) => a.canChange && a.auditEnabled !== enabled).map((a) => ({ target: { kind: 'attribute', table, attribute: a.logicalName }, enabled, label: `${table}.${a.logicalName}` }));

  const bulk = (enabled: boolean) => {
    const list = (attrs.data ?? []).filter((a) => selected.has(a.logicalName));
    const changes = attrChanges(list, enabled);
    const skipped = list.length - changes.length;
    if (!changes.length) {
      notify({ tone: 'info', title: 'Nothing to change', message: `All ${list.length} selected column(s) are already ${enabled ? 'enabled' : 'disabled'} or locked.` });
      return;
    }
    void execute(changes, `${enabled ? 'Enable' : 'Disable'} auditing for ${changes.length} column(s)${skipped ? ` (${skipped} already set / locked skipped)` : ''}?`);
  };

  const retryFailed = () => {
    if (!results) return;
    void execute(results.filter((r) => !r.result.ok).map((r) => r.change), 'Retry failed auditing changes?');
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<ShieldCheck className="size-5" />}
        title="Auditing Manager"
        subtitle="Enable or disable auditing for tables and individual columns (all column types, including lookup, customer, owner and multi-select choice)."
        actions={<Button size="sm" variant="outline" onClick={() => setForce((f) => f + 1)} disabled={busy}><RefreshCw /> Refresh metadata</Button>}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2 text-[13px]">
        <span className="flex items-center gap-1.5"><EnvTypeBadge type={env.type} color={env.color} /> <b>{env.name}</b></span>
        <code className="text-xs text-muted-foreground">{env.url}</code>
        {org.loading ? <Loader2 className="size-3.5 animate-spin" /> : org.data && (
          <>
            <span>Organization auditing: {org.data.isAuditEnabled ? <Badge variant="success">On</Badge> : <Badge variant="destructive">Off</Badge>}</span>
            <span className="text-xs text-muted-foreground">Retention: {org.data.retentionDays === null || org.data.retentionDays === -1 ? 'Forever' : `${org.data.retentionDays} days`}</span>
            {!org.data.isAuditEnabled && (
              <Button
                size="xs"
                variant="warning"
                disabled={busy}
                onClick={async () => {
                  const ok = await confirm({ title: 'Enable organization auditing?', confirmLabel: 'Enable', typeToConfirm: env.type === 'PROD' ? env.name : undefined, message: 'Sets organization.isauditenabled = true. Table and column audit flags only record data while this is on. Requires the System Administrator / System Customizer role.' });
                  if (!ok || !org.data) return;
                  try {
                    await AuditingManagerService.setOrgAuditing(client, org.data.organizationId, true);
                    notify({ tone: 'success', title: 'Organization auditing enabled' });
                    org.reload();
                  } catch (e) {
                    useAppStore.getState().notifyError('Could not enable organization auditing', e);
                  }
                }}
              >
                Enable organization auditing
              </Button>
            )}
          </>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Input className="h-7 w-48 text-xs" placeholder="Solution unique name (optional)" value={solution} onChange={(e) => setSolution(e.target.value)} aria-label="Solution unique name" />
          <Checkbox checked={publish} onChange={setPublish} label={<span className="text-xs">Publish after changes</span>} />
        </div>
      </div>

      {!org.loading && org.data && !org.data.isAuditEnabled && (
        <Notice tone="warning" className="mx-4 mt-2" title="Organization auditing is disabled">
          Table and column audit settings can still be changed, but nothing is audited until organization auditing is enabled (Power Platform admin center → Settings → Auditing, or the button above).
        </Notice>
      )}

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(260px,340px)_1fr]">
        {/* Table list */}
        <div className="flex min-h-0 flex-col border-r border-border">
          <div className="space-y-2 p-2">
            <SearchInput value={tableSearch} onChange={setTableSearch} placeholder="Search tables…" />
            <Select value={tableFilter} onChange={(e) => setTableFilter(e.target.value as TableFilter)} aria-label="Table filter">
              <option value="all">All tables</option>
              <option value="enabled">Auditing enabled</option>
              <option value="disabled">Auditing disabled</option>
              <option value="custom">Custom tables</option>
              <option value="standard">Standard tables</option>
            </Select>
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {tables.loading ? <LoadingState /> : tables.error ? <ErrorState error={tables.error} onRetry={tables.reload} /> : (
              <ul role="listbox" aria-label="Tables">
                {visibleTables.map((t) => (
                  <li key={t.logicalName}>
                    <button
                      role="option"
                      aria-selected={t.logicalName === table}
                      onClick={() => setTable(t.logicalName)}
                      className={cn('flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-secondary', t.logicalName === table && 'bg-secondary')}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{t.displayName}</span>
                        <code className="block truncate font-mono text-[12px] text-violet">{t.logicalName}</code>
                      </span>
                      {t.auditEnabled ? <Badge variant="success">On</Badge> : <Badge variant="secondary">Off</Badge>}
                    </button>
                  </li>
                ))}
                {!visibleTables.length && <li className="p-3 text-xs text-muted-foreground">No tables match.</li>}
              </ul>
            )}
          </div>
          <div className="border-t border-border px-3 py-1 text-[12px] text-muted-foreground">{visibleTables.length} / {tables.data?.length ?? 0} tables</div>
        </div>

        {/* Table detail */}
        <div className="flex min-h-0 flex-col overflow-auto">
          {!tableRow ? (
            <EmptyState title="Select a table" message="Choose a table on the left to view and change its auditing configuration." />
          ) : (
            <div className="space-y-3 p-4">
              <Card className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{tableRow.displayName}</div>
                  <LogicalNameBadge name={tableRow.logicalName} />
                  <div className="mt-1 flex flex-wrap gap-1">
                    <Badge variant="outline">{tableRow.isCustom ? 'Custom' : 'Standard'}</Badge>
                    {tableRow.isManaged && <Badge variant="outline">Managed</Badge>}
                    {!tableRow.isCustomizable && <Badge variant="warning">Not customizable</Badge>}
                  </div>
                </div>
                <div className="text-[13px]">
                  Table auditing: {tableRow.auditEnabled ? <Badge variant="success">Enabled</Badge> : <Badge variant="destructive">Disabled</Badge>}
                </div>
                <Button size="sm" disabled={busy || !tableRow.canChange || tableRow.auditEnabled} onClick={() => void tableChange(tableRow, true)}><ShieldCheck /> Enable table auditing</Button>
                <Button size="sm" variant="destructive" disabled={busy || !tableRow.canChange || !tableRow.auditEnabled} onClick={() => void tableChange(tableRow, false)}><ShieldOff /> Disable table auditing</Button>
                {!tableRow.canChange && <Notice tone="warning" className="w-full">The publisher locked the table's audit setting (IsAuditEnabled.CanBeChanged = false).</Notice>}
              </Card>
              <Notice tone="info">
                Column auditing is independent of table auditing, but column changes are only recorded while the table <i>and</i> the organization are audited.
              </Notice>

              <Card className="flex flex-wrap items-end gap-2 p-2">
                <SearchInput className="w-64" value={attrSearch} onChange={setAttrSearch} placeholder="Search columns…" />
                <Field label="Status" className="w-40">
                  <Select value={attrFilter} onChange={(e) => setAttrFilter(e.target.value as AttrFilter)}>
                    <option value="all">All</option>
                    <option value="enabled">Auditing enabled</option>
                    <option value="disabled">Auditing disabled</option>
                    <option value="changeable">Changeable</option>
                    <option value="locked">Locked / unsupported</option>
                  </Select>
                </Field>
                <Field label="Data type" className="w-44">
                  <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
                    <option value="">All types</option>
                    {types.map((t) => <option key={t} value={t}>{t}</option>)}
                  </Select>
                </Field>
                <Button size="sm" variant="outline" onClick={() => setSelected(new Set(visibleAttrs.filter((a) => a.canChange).map((a) => a.logicalName)))}>Select all</Button>
                <Button size="sm" variant="outline" onClick={() => setSelected(new Set())}>Deselect all</Button>
                <div className="ml-auto flex gap-2">
                  <Button size="sm" disabled={busy || !selected.size} onClick={() => bulk(true)}><ShieldCheck /> Enable selected ({selected.size})</Button>
                  <Button size="sm" variant="destructive" disabled={busy || !selected.size} onClick={() => bulk(false)}><ShieldOff /> Disable selected</Button>
                </div>
              </Card>

              {progress && (
                <div className="flex items-center gap-2 text-[13px]"><Loader2 className="size-4 animate-spin text-primary" /> Applying {progress.done} / {progress.total}…</div>
              )}

              {attrs.loading ? <LoadingState /> : attrs.error ? <ErrorState error={attrs.error} onRetry={attrs.reload} /> : (
                <DataTable
                  dense
                  rows={visibleAttrs}
                  rowKey={(a) => a.logicalName}
                  selectable
                  selected={selected}
                  onSelectedChange={(s) => setSelected(new Set(Array.from(s).filter((k) => attrs.data?.find((a) => a.logicalName === k)?.canChange)))}
                  rowClassName={(a) => (a.canChange ? undefined : 'opacity-60')}
                  columns={[
                    { key: 'displayName', header: 'Display name' },
                    { key: 'logicalName', header: 'Logical name', render: (a) => <code className="font-mono text-xs text-violet">{a.logicalName}</code> },
                    { key: 'dataType', header: 'Data type', render: (a) => <Badge variant="outline">{a.dataType}</Badge> },
                    { key: 'isPrimary', header: 'Is primary', value: (a) => (a.isPrimaryId ? 2 : a.isPrimaryName ? 1 : 0), render: (a) => (a.isPrimaryId ? <Badge variant="cyan">Primary key</Badge> : a.isPrimaryName ? <Badge variant="cyan">Primary name</Badge> : '') },
                    { key: 'auditEnabled', header: 'Auditing enabled', value: (a) => a.auditEnabled, render: (a) => (a.auditEnabled ? <Badge variant="success">Enabled</Badge> : <Badge variant="secondary">Disabled</Badge>) },
                    {
                      key: 'action',
                      header: 'Action',
                      render: (a) => (a.canChange ? (
                        <Button size="xs" variant={a.auditEnabled ? 'outline' : 'secondary'} disabled={busy} onClick={(e) => { e.stopPropagation(); void execute(attrChanges([a], !a.auditEnabled), `${a.auditEnabled ? 'Disable' : 'Enable'} auditing for ${table}.${a.logicalName}?`); }}>
                          {a.auditEnabled ? 'Disable' : 'Enable'}
                        </Button>
                      ) : <span className="text-[12px] text-muted-foreground" title={a.restriction ?? ''}>{a.restriction}</span>),
                    },
                  ]}
                />
              )}
            </div>
          )}

          {results && (
            <div className="space-y-2 border-t border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14px] font-semibold">Results</h2>
                <Badge variant="success">{results.filter((r) => r.result.ok).length} succeeded</Badge>
                <Badge variant="destructive">{results.filter((r) => !r.result.ok).length} failed</Badge>
                {publishInfo && <span className="text-xs text-muted-foreground">{publishInfo}</span>}
                <div className="ml-auto flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy || !results.some((r) => !r.result.ok)} onClick={retryFailed}><RotateCcw /> Retry failed</Button>
                  <Button size="sm" variant="outline" onClick={() => ExportService.json('auditing-results', results.map((r) => ({ ...r.result, target: r.change.label, requested: r.result.requested ? 'enable' : 'disable' })))}>Export</Button>
                  <Button size="sm" variant="ghost" onClick={() => setResults(null)}>Close</Button>
                </div>
              </div>
              <DataTable
                dense
                rows={results}
                rowKey={(r) => targetKey(r.change.target)}
                columns={[
                  { key: 'status', header: '', render: (r) => (r.result.ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-destructive" />) },
                  { key: 'target', header: 'Table / column', render: (r) => <code className="font-mono text-xs">{r.change.label}</code> },
                  { key: 'op', header: 'Operation', render: (r) => (r.change.enabled ? 'Enable' : 'Disable') },
                  { key: 'verified', header: 'Verified value', render: (r) => (r.result.verifiedValue === undefined ? '—' : r.result.verifiedValue ? 'Enabled' : 'Disabled') },
                  { key: 'msg', header: 'Details', render: (r) => (r.result.ok ? (r.result.unchanged ? 'Already set — no change sent' : 'Updated and verified') : <span className="text-xs text-destructive">{r.result.errorCode ? `${r.result.errorCode}: ` : ''}{r.result.error}</span>) },
                ]}
              />
            </div>
          )}
        </div>
      </div>
      {dialog}
    </div>
  );
}
