import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { Pencil, Plus, RefreshCw, Trash2, Variable } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useAsync, useClient } from '../../hooks/useEnv';
import { EnvironmentVariableService, validateEnvVarValue, type EnvironmentVariable } from '../../../shared/services/EnvironmentVariableService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Field, Select, Textarea } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, KeyValueGrid, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { Dialog, useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

function ValueCell({ v, muted }: { v: string | null; muted?: boolean }) {
  if (v === null || v === undefined) return <span className="italic text-muted-foreground">not set</span>;
  return <code className={cn('line-clamp-2 break-all font-mono text-xs', muted && 'text-muted-foreground')}>{v}</code>;
}

function Solutions({ id }: { id: string }) {
  const client = useClient();
  const s = useAsync(client ? () => EnvironmentVariableService.relatedSolutions(client, id) : null, [client, id]);
  if (s.loading) return <span className="text-xs text-muted-foreground">Loading solutions…</span>;
  if (s.error) return <span className="text-xs text-destructive">Solutions unavailable</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {(s.data ?? []).map((x) => <Badge key={x.solutionId} variant={x.isManaged ? 'secondary' : 'default'} title={x.uniqueName}>{x.friendlyName} {x.version && `v${x.version}`}{x.isManaged ? ' (managed)' : ''}</Badge>)}
      {!s.data?.length && <span className="text-xs text-muted-foreground">No solution components found</span>}
    </div>
  );
}

export default function EnvironmentVariables({ compact }: FeatureProps) {
  const client = useClient();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const list = useAsync(client ? () => EnvironmentVariableService.list(client) : null, [client]);
  const [q, setQ] = React.useState('');
  const [type, setType] = React.useState('');
  const [editing, setEditing] = React.useState<{ v: EnvironmentVariable; target: 'current' | 'default' } | null>(null);
  const [draft, setDraft] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const { confirm, dialog } = useConfirm();

  if (!client) return <EmptyState title="No environment selected" />;

  const rows = (list.data ?? []).filter((v) => {
    const t = q.trim().toLowerCase();
    if (type && v.typeLabel !== type) return false;
    return !t || matchesQuery(t, v.schemaName, v.displayName) || (v.effectiveValue ?? '').toLowerCase().includes(t);
  });

  const startEdit = (v: EnvironmentVariable, target: 'current' | 'default') => {
    setEditing({ v, target });
    setDraft((target === 'current' ? v.currentValue ?? v.defaultValue : v.defaultValue) ?? '');
  };

  const save = async () => {
    if (!editing) return;
    const { v, target } = editing;
    const err = validateEnvVarValue(v.type, draft);
    if (err) return notifyError('Invalid value', new Error(err));
    const ok = await confirm({
      title: target === 'current' ? (v.valueId ? 'Update current environment value?' : 'Create current environment value?') : 'Update default value?',
      message: (
        <div className="space-y-1">
          <div><code className="font-mono">{v.schemaName}</code></div>
          <div className="text-xs">Before: <ValueCell v={target === 'current' ? v.currentValue : v.defaultValue} /></div>
          <div className="text-xs">After: <ValueCell v={draft} /></div>
          {target === 'default' && v.isManaged && <Notice tone="warning">This definition is managed; changing the default creates an unmanaged customization layer.</Notice>}
        </div>
      ),
      confirmLabel: 'Save',
    });
    if (!ok) return;
    setSaving(true);
    try {
      if (target === 'current') await EnvironmentVariableService.setValue(client, v, draft);
      else await EnvironmentVariableService.updateDefault(client, v, draft);
      notify({ tone: 'success', title: 'Environment variable saved', message: v.schemaName });
      setEditing(null);
      list.reload();
    } catch (e) {
      notifyError('Save failed', e);
    } finally {
      setSaving(false);
    }
  };

  const remove = async (v: EnvironmentVariable) => {
    if (!(await confirm({ title: 'Delete current environment value?', message: `${v.schemaName} will fall back to its default value (${v.defaultValue ?? 'not set'}).`, confirmLabel: 'Delete value', destructive: true }))) return;
    try {
      await EnvironmentVariableService.deleteValue(client, v);
      notify({ tone: 'success', title: 'Current value deleted', message: v.schemaName });
      list.reload();
    } catch (e) {
      notifyError('Delete failed', e);
    }
  };

  const table = (
    <DataTable
      className="flex-1"
      rows={rows}
      rowKey={(r) => r.definitionId}
      empty={list.loading ? <LoadingState /> : <EmptyState title="No environment variables" />}
      renderExpanded={compact ? undefined : (v) => (
        <div className="grid gap-3 md:grid-cols-2">
          <KeyValueGrid
            items={[
              ['Schema name', <span key="s" className="inline-flex items-center"><code className="font-mono">{v.schemaName}</code><CopyButton value={v.schemaName} label="schema name" /></span>],
              ['Description', v.description || '—'],
              ['Type', v.typeLabel],
              ['Definition ID', <code key="d" className="font-mono text-xs">{v.definitionId}</code>],
              ['Value row ID', v.valueId ? <code key="v" className="font-mono text-xs">{v.valueId}</code> : '—'],
              ['Managed', v.isManaged ? 'Yes' : 'No'],
            ]}
          />
          <div className="space-y-2">
            <div><div className="text-xs font-semibold text-muted-foreground">Default value (definition)</div><pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-xs">{v.defaultValue ?? '—'}</pre></div>
            <div><div className="text-xs font-semibold text-muted-foreground">Current environment value</div><pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-background p-2 font-mono text-xs">{v.currentValue ?? '— (falls back to default)'}</pre></div>
            <div><div className="text-xs font-semibold text-muted-foreground">Related solutions</div><Solutions id={v.definitionId} /></div>
          </div>
        </div>
      )}
      columns={[
        { key: 'schemaName', header: 'Schema name', render: (v) => <div><div className="font-mono text-[12px] text-violet">{v.schemaName}</div>{!compact && <div className="text-xs text-muted-foreground">{v.displayName}</div>}</div> },
        ...(compact ? [] : [{ key: 'typeLabel', header: 'Type', render: (v: EnvironmentVariable) => <Badge variant="outline">{v.typeLabel}</Badge>, width: '90px' }]),
        ...(compact ? [] : [{ key: 'defaultValue', header: 'Default value', render: (v: EnvironmentVariable) => <ValueCell v={v.defaultValue} muted={v.currentValue !== null} /> }]),
        { key: 'currentValue', header: compact ? 'Effective value' : 'Current value', render: (v) => (compact ? <ValueCell v={v.effectiveValue} /> : <ValueCell v={v.currentValue} />) },
        {
          key: 'actions',
          header: '',
          sortable: false,
          width: compact ? '60px' : '120px',
          render: (v) => (
            <div className="flex justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
              <CopyButton value={v.schemaName} label="schema name" />
              {v.type !== 100000005 && <Button size="iconSm" variant="ghost" title={v.valueId ? 'Edit current value' : 'Create current value'} onClick={() => startEdit(v, 'current')}>{v.valueId ? <Pencil /> : <Plus />}</Button>}
              {!compact && v.valueId && <Button size="iconSm" variant="ghost" title="Delete current value" onClick={() => void remove(v)}><Trash2 /></Button>}
            </div>
          ),
        },
      ]}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && (
        <PanelHeader
          icon={<Variable className="size-5" />}
          title="Environment Variable Manager"
          subtitle="environmentvariabledefinition (default value) vs environmentvariablevalue (current environment value)."
          actions={
            <>
              <Button size="sm" variant="outline" onClick={() => ExportService.csv('environment-variables', rows.map(({ definitionId, schemaName, displayName, type, typeLabel, defaultValue, currentValue }) => ({ displayName, definitionId, schemaName, type: typeLabel, type__value: type, defaultValue, currentValue })))}>Export CSV</Button>
              <Button size="sm" variant="outline" onClick={list.reload}><RefreshCw /> Refresh</Button>
            </>
          }
        />
      )}
      <div className={cn('flex flex-wrap gap-2 border-b border-border', compact ? 'p-2' : 'px-4 py-2')}>
        <SearchInput value={q} onChange={setQ} className="min-w-[200px] flex-1" placeholder="Search schema name, display name or value" />
        {!compact && (
          <Select value={type} onChange={(e) => setType(e.target.value)} className="w-36" aria-label="Type">
            <option value="">All types</option>
            {['String', 'Number', 'Boolean', 'JSON', 'Data source', 'Secret'].map((x) => <option key={x}>{x}</option>)}
          </Select>
        )}
        {!compact && <span className="self-center text-xs text-muted-foreground">{rows.length} of {list.data?.length ?? 0}</span>}
      </div>
      {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : compact ? <div className="max-h-[400px] overflow-auto">{table}</div> : table}
      <Dialog
        open={!!editing}
        onOpenChange={(o) => !o && setEditing(null)}
        title={editing ? `${editing.target === 'current' ? 'Current environment value' : 'Default value'} — ${editing.v.schemaName}` : ''}
        footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={() => void save()} disabled={saving}>Review & save</Button></>}
      >
        {editing && (
          <div className="space-y-2">
            <Field label={`Value (${editing.v.typeLabel})`} error={validateEnvVarValue(editing.v.type, draft) ?? undefined}>
              {editing.v.type === 100000002 ? (
                <Select value={draft} onChange={(e) => setDraft(e.target.value)}><option value="yes">yes</option><option value="no">no</option></Select>
              ) : (
                <Textarea rows={editing.v.type === 100000003 ? 12 : 4} className="font-mono text-xs" value={draft} onChange={(e) => setDraft(e.target.value)} />
              )}
            </Field>
            {editing.target === 'current' && <Button size="xs" variant="link" onClick={() => startEdit(editing.v, 'default')}>Edit the default value instead</Button>}
          </div>
        )}
      </Dialog>
      {dialog}
    </div>
  );
}
