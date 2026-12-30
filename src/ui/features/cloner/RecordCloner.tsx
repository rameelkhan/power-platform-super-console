import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { Copy, ExternalLink, Loader2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useActiveImpersonation, useClient } from '../../hooks/useEnv';
import { CloneService, buildClonePayload, type CloneField, type PreparedClone } from '../../../shared/services/CloneService';
import { NavigationService } from '../../../shared/services/NavigationService';
import type { RelationshipMetadata } from '../../../shared/types/dataverse';
import { isGuid } from '../../../shared/utils/guid';
import { Badge, Button, Card, Checkbox, Input } from '../../components/ui/primitives';
import { EmptyState, ErrorState, GuidText, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { JsonViewer } from '../../components/JsonViewer';
import { DatePicker } from '../../components/DatePicker';
import { isoToLocalInput, isoToWallClockInput, localInputToIso, wallClockInputToIso } from '../recordInspector/editors/AttributeEditorFactory';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

export default function RecordCloner({ compact, params }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const impersonation = useActiveImpersonation();
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [prepared, setPrepared] = React.useState<PreparedClone | null>(null);
  const [fields, setFields] = React.useState<CloneField[]>([]);
  const [overrides, setOverrides] = React.useState<Record<string, string>>({});
  const [children, setChildren] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState('');
  const [result, setResult] = React.useState<{ newId: string; children: { relationship: string; created: number; failed: string[] }[] } | null>(null);
  const [q, setQ] = React.useState('');
  const [showLocked, setShowLocked] = React.useState(false);

  const prepare = React.useCallback(async (e: string, i: string) => {
    if (!client || !e || !isGuid(i)) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const p = await CloneService.prepare(client, e, i);
      setPrepared(p);
      setFields(p.fields);
      setOverrides({});
      setChildren(new Set());
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [client]);

  React.useEffect(() => {
    if (compact && ctx?.entityName && ctx.recordId && !prepared) {
      setEntity(ctx.entityName);
      setId(ctx.recordId);
      void prepare(ctx.entityName, ctx.recordId);
    }
  }, [compact, ctx?.entityName, ctx?.recordId, prepared, prepare]);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const primaryNameAttr = prepared ? fields.find((f) => f.value === prepared.primaryName && typeof f.value === 'string')?.logicalName : undefined;
  const ov: Record<string, unknown> = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== ''));
  const payload = buildClonePayload(fields, ov);
  const selectedRels: RelationshipMetadata[] = (prepared?.childRelationships ?? []).filter((r) => children.has(r.SchemaName));

  const execute = async () => {
    if (!prepared) return;
    const ok = await confirm({
      title: 'Create cloned record?',
      message: (
        <div className="space-y-2">
          <div>A new <code>{prepared.entity}</code> record will be created with {Object.keys(payload).length} column(s){selectedRels.length ? ` and child records for ${selectedRels.length} relationship(s)` : ''}.</div>
          {impersonation && <Notice tone="warning">Created on behalf of <b>{impersonation.target.fullname}</b> (impersonation active).</Notice>}
        </div>
      ),
      confirmLabel: 'Create clone',
      destructive: env.type === 'PROD',
    });
    if (!ok) return;
    setBusy('Creating…');
    try {
      const r = await CloneService.execute(client, prepared, fields, { overrides: ov, childRelationships: selectedRels, onProgress: setBusy });
      setResult(r);
      notify({ tone: 'success', title: 'Record cloned', message: r.newId });
    } catch (e) {
      notifyError('Clone failed', e);
    } finally {
      setBusy('');
    }
  };

  const t = q.trim().toLowerCase();
  const visible = fields.filter((f) => (showLocked || !f.locked) && (!t || matchesQuery(t, f.displayName, f.logicalName)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<Copy className="size-5" />} title="Record Cloner" subtitle="Clone a record (and optionally child records) with field selection and a preview. Primary keys, system-managed and file/image columns are never copied." />}
      {!compact && <div className="border-b border-border px-4 py-2"><RecordTargetPicker entity={entity} id={id} onChange={(e, i) => { setEntity(e); setId(i); }} onSubmit={() => void prepare(entity, id)} submitLabel="Prepare clone" busy={loading} /></div>}
      {loading ? <LoadingState label="Reading record and metadata…" /> : error ? <ErrorState error={error} /> : !prepared ? <EmptyState title={compact ? 'Open a record to clone it' : 'Choose the source record'} /> : (
        <div className={cn('grid min-h-0 flex-1 gap-3 overflow-auto', compact ? 'grid-cols-1 p-2' : 'grid-cols-[1fr_380px] p-4')}>
          <Card className="flex min-h-0 flex-col">
            <div className="flex flex-wrap items-center gap-2 border-b border-border p-2">
              <div className="mr-auto text-[13px]"><b>{prepared.primaryName || prepared.entity}</b> <span className="font-mono text-xs text-muted-foreground">{prepared.sourceId}</span></div>
              <SearchInput value={q} onChange={setQ} className="w-48" />
              <Checkbox checked={showLocked} onChange={setShowLocked} label="Show excluded" />
              <Button size="xs" variant="ghost" onClick={() => setFields(fields.map((f) => (f.locked ? f : { ...f, include: f.value !== null })))}>All</Button>
              <Button size="xs" variant="ghost" onClick={() => setFields(fields.map((f) => ({ ...f, include: false })))}>None</Button>
            </div>
            <div className={cn('min-h-0 flex-1 overflow-auto', compact && 'max-h-64')}>
              {visible.map((f) => (
                <div key={f.logicalName} className={cn('flex items-start gap-2 border-b border-border/50 px-3 py-1.5 text-[13px]', f.locked && 'opacity-60')}>
                  <Checkbox checked={f.include && !f.locked} disabled={!!f.locked || f.value === null} onChange={(v) => setFields(fields.map((x) => (x.logicalName === f.logicalName ? { ...x, include: v } : x)))} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5"><code className="font-mono text-[12px] text-violet">{f.logicalName}</code><Badge variant="outline">{f.type}</Badge></div>
                    <div className="truncate text-xs text-muted-foreground">{f.locked ? f.locked : f.lookup ? `→ ${f.lookup.entity} ${f.formatted ?? f.lookup.id} (via ${f.lookup.navigationProperty})` : f.formatted ?? (f.value === null ? 'null' : String(f.value))}</div>
                  </div>
                  {!f.locked && !f.lookup && f.include && !compact && typeof f.value === 'string' && (
                    f.date
                      ? <DatePicker className="w-52" placeholder="override value" ariaLabel={`Override ${f.logicalName}`} withTime={f.date !== 'day'}
                          value={f.date === 'local' ? isoToLocalInput(overrides[f.logicalName] || null) : f.date === 'wall-clock' ? isoToWallClockInput(overrides[f.logicalName] || null) : overrides[f.logicalName] ?? ''}
                          onChange={(v) => setOverrides({ ...overrides, [f.logicalName]: (f.date === 'local' ? localInputToIso(v) : f.date === 'wall-clock' ? wallClockInputToIso(v) : v) ?? '' })} />
                      : <Input className="h-7 w-48" placeholder="override value" value={overrides[f.logicalName] ?? ''} onChange={(e) => setOverrides({ ...overrides, [f.logicalName]: e.target.value })} />
                  )}
                </div>
              ))}
            </div>
          </Card>
          <div className="space-y-3">
            {primaryNameAttr && !overrides[primaryNameAttr] && <Notice tone="info">Tip: override <code>{primaryNameAttr}</code> (e.g. add "(clone)") so the copy is easy to recognise.</Notice>}
            {!compact && prepared.childRelationships.length > 0 && (
              <Card className="max-h-56 overflow-auto p-2">
                <div className="mb-1 text-xs font-medium text-muted-foreground">Clone related child records (1:N, max 50 each)</div>
                {prepared.childRelationships.map((r) => (
                  <div key={r.SchemaName}><Checkbox checked={children.has(r.SchemaName)} onChange={(v) => { const s = new Set(children); if (v) s.add(r.SchemaName); else s.delete(r.SchemaName); setChildren(s); }} label={<span className="text-xs"><code className="font-mono">{r.ReferencingEntity}</code> via {r.ReferencingAttribute}</span>} /></div>
                ))}
              </Card>
            )}
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">Preview payload (POST {prepared.entity})</div>
              <JsonViewer value={payload} className="max-h-72" defaultOpen={1} />
            </div>
            <Button className="w-full" disabled={!!busy || !Object.keys(payload).length} onClick={() => void execute()}>{busy ? <><Loader2 className="animate-spin" /> {busy}</> : <><Copy /> Create clone</>}</Button>
            {result && (
              <Card className="space-y-1 border-success/50 p-3 text-[13px]">
                <div className="font-semibold text-success">Clone created</div>
                <div>New record ID: <GuidText value={result.newId} label="new record ID" /></div>
                <Button size="sm" variant="outline" onClick={() => void NavigationService.open(NavigationService.recordUrl(env, prepared.entity, result.newId))}><ExternalLink /> Open cloned record</Button>
                {result.children.map((c) => <div key={c.relationship} className="text-xs">{c.relationship}: {c.created} created{c.failed.length ? <span className="text-destructive">, {c.failed.length} failed — {c.failed[0]}</span> : ''}</div>)}
              </Card>
            )}
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}
