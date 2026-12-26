import * as React from 'react';
import { DatePicker } from '../../components/DatePicker';
import { Download, History, Loader2, Undo2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAsync, useClient } from '../../hooks/useEnv';
import { AuditService, AUDIT_OPERATIONS, type AuditChange, type AuditEntry, type AuditQuery } from '../../../shared/services/AuditService';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Field, Input, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, FilterPanel, GuidText, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker, RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { DataTable } from '../../components/DataTable';
import { cn } from '../../lib/cn';
import { canRestore } from '../../../shared/services/AuditRestoreService';
import { RestoreDialog } from './RestoreDialog';

function fmt(v: unknown, formatted?: string): React.ReactNode {
  if (formatted !== undefined && formatted !== null) return formatted;
  if (v === null || v === undefined || v === '') return <span className="italic text-muted-foreground">empty</span>;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v)) return new Date(v).toLocaleString();
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

export function ChangesTable({ changes, attrFilter }: { changes: AuditChange[]; attrFilter?: string }) {
  const rows = attrFilter ? changes.filter((c) => c.attribute.includes(attrFilter)) : changes;
  if (!rows.length) return <div className="text-xs text-muted-foreground">No attribute-level changes recorded for this entry.</div>;
  return (
    <table className="w-full text-[12px]">
      <thead className="text-left text-muted-foreground"><tr><th scope="col" className="w-48 py-1 pr-2">Attribute</th><th scope="col" className="py-1 pr-2">Old value</th><th scope="col" className="py-1">New value</th></tr></thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.attribute} className="border-t border-border/50 align-top">
            <td className="py-1 pr-2"><code className="font-mono text-violet">{c.attribute}</code>{c.lookupEntity && <div className="text-[12px] text-cyan">→ {c.lookupEntity}</div>}</td>
            <td className="py-1 pr-2"><span className="rounded bg-destructive/10 px-1 text-destructive/90">{fmt(c.oldValue, c.oldFormatted)}</span></td>
            <td className="py-1"><span className="rounded bg-success/10 px-1 text-success">{fmt(c.newValue, c.newFormatted)}</span></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function opVariant(op: number) {
  return op === 1 ? 'success' : op === 3 ? 'destructive' : op === 2 ? 'default' : 'secondary';
}

/** Export columns of one side of a change: label, then the stored number or GUID, then the lookup table. */
function auditValue(key: string, label: string | undefined, raw: unknown, table: string | undefined) {
  const stored = raw !== null && typeof raw === 'object' ? JSON.stringify(raw) : raw;
  const present = stored !== null && stored !== undefined && stored !== '';
  return { [key]: label ?? stored, [`${key}__value`]: label !== undefined && present ? stored : '', [`${key}__table`]: present ? table ?? '' : '' };
}

export default function AuditHistory({ params }: FeatureProps) {
  const client = useClient();
  const [mode, setMode] = React.useState<'record' | 'entity'>('record');
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [target, setTarget] = React.useState<{ entity: string; id: string } | null>(params?.entity && params?.id ? { entity: params.entity, id: params.id } : null);
  const [restore, setRestore] = React.useState<AuditEntry | null>(null);
  const [q, setQ] = React.useState('');
  const [attr, setAttr] = React.useState('');
  const [op, setOp] = React.useState('');
  const [user, setUser] = React.useState('');
  const [from, setFrom] = React.useState('');
  const [to, setTo] = React.useState('');
  const recordHist = useAsync<AuditEntry[]>(client && target && mode === 'record' ? () => AuditService.recordHistory(client, target.entity, target.id) : null, [client, target, mode]);

  const [entQuery, setEntQuery] = React.useState<AuditQuery | null>(null);
  const [entRows, setEntRows] = React.useState<AuditEntry[]>([]);
  const [entNext, setEntNext] = React.useState<string | undefined>();
  const [entLoading, setEntLoading] = React.useState(false);
  const [entError, setEntError] = React.useState<unknown>(null);
  const loadEntity = React.useCallback(
    async (query: AuditQuery, more = false) => {
      if (!client) return;
      setEntLoading(true);
      setEntError(null);
      try {
        const r = await AuditService.query(client, query, more ? entNext : undefined);
        setEntRows((cur) => (more ? [...cur, ...r.entries] : r.entries));
        setEntNext(r.nextLink);
      } catch (e) {
        setEntError(e);
      } finally {
        setEntLoading(false);
      }
    },
    [client, entNext],
  );

  if (!client) return <EmptyState title="No environment selected" />;

  const source = mode === 'record' ? recordHist.data ?? [] : entRows;
  const t = q.trim().toLowerCase();
  const rows = source.filter((e) => {
    if (op && String(e.operation) !== op) return false;
    if (user && !(e.userName ?? '').toLowerCase().includes(user.toLowerCase())) return false;
    if (attr && !e.changes.some((c) => c.attribute.includes(attr))) return false;
    if (from && e.createdOn < new Date(from).toISOString()) return false;
    if (to && e.createdOn > new Date(to).toISOString()) return false;
    if (t && !JSON.stringify(e).toLowerCase().includes(t)) return false;
    return true;
  });

  const exportFlat = () =>
    rows.flatMap((e) =>
      (e.changes.length ? e.changes : [{ attribute: '', oldValue: null, newValue: null } as AuditChange]).map((c) => ({
        auditId: e.auditId,
        createdOn: e.createdOn,
        operation: e.operationLabel,
        operation__value: e.operation,
        action: e.actionLabel,
        action__value: e.action,
        user: e.userName,
        user__id: e.userId,
        objectName: e.objectName,
        objectId: e.objectId,
        objectType: e.objectType,
        transactionId: e.transactionId,
        attribute: c.attribute,
        ...auditValue('oldValue', c.oldFormatted, c.oldValue, c.oldLookupEntity ?? c.lookupEntity),
        ...auditValue('newValue', c.newFormatted, c.newValue, c.lookupEntity),
      })),
    );

  const loading = mode === 'record' ? recordHist.loading : entLoading;
  const error = mode === 'record' ? recordHist.error : entError;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<History className="size-5" />}
        title="Audit History Renderer"
        subtitle="RetrieveRecordChangeHistory for records; audit table queries for entity-level review."
        actions={<><Button size="sm" variant="outline" disabled={!rows.length} onClick={() => ExportService.csv('audit-history', exportFlat())}><Download /> CSV</Button><Button size="sm" variant="outline" disabled={!rows.length} onClick={() => ExportService.json('audit-history', rows)}><Download /> JSON</Button></>}
      />
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2">
        <Tabs panelId="audit-history" value={mode} onChange={setMode} className="border-0" items={[{ value: 'record', label: 'Record history' }, { value: 'entity', label: 'Table history' }]} />
        {mode === 'record' ? (
          <RecordTargetPicker entity={entity} id={id} onChange={(e, i) => { setEntity(e); setId(i); }} onSubmit={() => setTarget({ entity, id })} submitLabel="Load history" busy={loading} />
        ) : (
          <div className="flex items-center gap-2">
            <div className="w-56"><EntityPicker value={entity} onChange={setEntity} /></div>
            <Button size="sm" disabled={!entity} onClick={() => { const qy: AuditQuery = { entity, from: from || undefined, to: to || undefined, operation: op ? Number(op) : undefined }; setEntQuery(qy); void loadEntity(qy); }}>Query audit</Button>
          </div>
        )}
      </div>
      <FilterPanel onReset={() => { setQ(''); setAttr(''); setOp(''); setUser(''); setFrom(''); setTo(''); }}>
        <Field label="Search" className="w-56"><SearchInput value={q} onChange={setQ} /></Field>
        <Field label="Attribute" className="w-40"><Input value={attr} onChange={(e) => setAttr(e.target.value.toLowerCase())} className="font-mono" /></Field>
        <Field label="Changed by" className="w-40"><Input value={user} onChange={(e) => setUser(e.target.value)} /></Field>
        <Field label="Operation" className="w-32">
          <Select value={op} onChange={(e) => setOp(e.target.value)}><option value="">Any</option>{Object.entries(AUDIT_OPERATIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </Field>
        <Field label="From" className="w-44"><DatePicker withTime value={from} onChange={setFrom} ariaLabel="From" className="w-full" /></Field>
        <Field label="To" className="w-44"><DatePicker withTime value={to} onChange={setTo} ariaLabel="To" className="w-full" /></Field>
      </FilterPanel>
      <div className="contents" {...tabPanel('audit-history', mode)}>
      {error ? <ErrorState error={error} /> : loading && !source.length ? <LoadingState label="Retrieving audit history…" /> : (
        <>
          <DataTable
            className="flex-1"
            rows={rows}
            rowKey={(e) => e.auditId}
            empty={<EmptyState title={mode === 'record' && !target ? 'Choose a record' : 'No audit entries'} message={mode === 'record' && target ? 'Auditing may be disabled for this table or organization (see Audit Administration).' : undefined} />}
            renderExpanded={(e) => (
              <div className="space-y-2">
                <ChangesTable changes={e.changes} attrFilter={attr} />
                {mode === 'record' && target && canRestore(e) && <Button size="xs" variant="outline" onClick={() => setRestore(e)}><Undo2 /> Restore old values…</Button>}
                <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                  <span>Audit ID <GuidText value={e.auditId} label="audit ID" /></span>
                  {e.transactionId && <span>Transaction <GuidText value={e.transactionId} label="transaction ID" /></span>}
                  {e.detailType && <span>Detail: {e.detailType}</span>}
                </div>
              </div>
            )}
            columns={[
              { key: 'createdOn', header: 'Changed on', render: (e) => <span className="whitespace-nowrap text-xs">{new Date(e.createdOn).toLocaleString()}</span>, width: '160px' },
              { key: 'operation', header: 'Operation', render: (e) => <Badge variant={opVariant(e.operation) as any}>{e.operationLabel}</Badge>, width: '100px' },
              { key: 'actionLabel', header: 'Action', render: (e) => <span className="text-xs">{e.actionLabel}</span> },
              { key: 'userName', header: 'Changed by', render: (e) => <span>{e.userName ?? e.userId}{e.callingUserName && e.callingUserName !== e.userName ? <span className="text-xs text-impersonation"> (via {e.callingUserName})</span> : null}</span> },
              ...(mode === 'entity' ? [{ key: 'objectName', header: 'Record', render: (e: AuditEntry) => <span className="text-xs">{e.objectName ?? e.objectId}</span> }] : []),
              {
                key: 'changes',
                header: 'Changed attributes',
                value: (e) => e.changes.length,
                render: (e) => (
                  <div className="flex flex-wrap gap-1">
                    {e.changes.slice(0, 6).map((c) => <code key={c.attribute} className={cn('rounded bg-muted px-1 font-mono text-[12px]', attr && c.attribute.includes(attr) && 'bg-primary/20')}>{c.attribute}</code>)}
                    {e.changes.length > 6 && <span className="text-xs text-muted-foreground">+{e.changes.length - 6}</span>}
                  </div>
                ),
              },
            ]}
          />
          {mode === 'entity' && entNext && entQuery && (
            <div className="border-t border-border px-4 py-1.5"><Button size="xs" variant="outline" disabled={entLoading} onClick={() => void loadEntity(entQuery, true)}>{entLoading && <Loader2 className="animate-spin" />} Load more</Button></div>
          )}
        </>
      )}
      </div>
      {restore && target && <RestoreDialog key={restore.auditId} entry={restore} entity={target.entity} id={target.id} onClose={() => setRestore(null)} onRestored={() => { setRestore(null); recordHist.reload(); }} />}
      {mode === 'entity' && <Notice tone="info" className="m-2">Table history uses the audit table's <code>changedata</code> column; formatted values are only available in record history.</Notice>}
    </div>
  );
}
