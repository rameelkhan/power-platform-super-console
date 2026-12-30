import * as React from 'react';
import { Check, ExternalLink, FilePlus2, Pencil, RotateCcw, Save, Undo2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import {
  RecordEditorService,
  buildUpdatePayload,
  missingRequired,
  resetAttribute,
  setProposed,
  toEditorValue,
  validateChangeSet,
  type InspectedRecord,
} from '../../../shared/services/recordEditor/RecordEditorService';
import { DataverseUpdateExecutionService } from '../../../shared/services/recordEditor/DataverseUpdateExecutionService';
import { defaultExecutionOptions } from '../../../shared/dataverse/executionHeaders';
import type { ChangeSet, EditorAttribute, EditorValue } from '../../../shared/services/recordEditor/types';
import { NavigationService } from '../../../shared/services/NavigationService';
import { recordUrl } from '../../../shared/utils/url';
import { isGuid } from '../../../shared/utils/guid';
import { Badge, Button, Card, Input, Select, Tabs } from '../../components/ui/primitives';
import { matchesQuery } from '../../../shared/utils/search';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { EntityPicker } from '../../components/TablePicker';
import { Dialog } from '../../components/Dialog';
import { AdvancedUpdateOptions } from '../recordInspector/UpdateComponents';
import { BusinessLogicControlService } from '../../../shared/services/BusinessLogicControlService';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { AttributeEditor } from '../recordInspector/editors/AttributeEditorFactory';
import { cn } from '../../lib/cn';

type Mode = 'create' | 'update';
type Filter = 'all' | 'required' | 'changed';

const REQUIRED = new Set(['ApplicationRequired', 'SystemRequired']);

/**
 * Create a new record, or update an existing one, with the same
 * metadata-driven editors as the Record Inspector. Only changed fields are
 * sent; nothing is written until the user confirms.
 */
export default function CreateUpdateRecord({ params, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const confirmProd = useAppStore((s) => s.settings.confirmWritesInProduction);

  const startEntity = params?.entity ?? ctx?.entityName ?? '';
  const startId = params?.id ?? (params?.entity ? '' : ctx?.recordId ?? '');
  const [mode, setMode] = React.useState<Mode>(params?.mode === 'update' || (params?.id && isGuid(params.id)) ? 'update' : 'create');
  const [entity, setEntity] = React.useState(startEntity);
  const [recordId, setRecordId] = React.useState(startId);

  const [schema, setSchema] = React.useState<InspectedRecord | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [loadError, setLoadError] = React.useState<unknown>(null);
  const [cs, setCs] = React.useState<ChangeSet>({});
  const [q, setQ] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [typed, setTyped] = React.useState('');
  const [exec, setExec] = React.useState<DataverseUpdateExecutionOptions>(() => defaultExecutionOptions());
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<unknown>(null);
  const [created, setCreated] = React.useState<{ id: string; entity: string; files: { column: string; ok: boolean; error?: string }[] } | null>(null);

  const load = React.useCallback(async (m: Mode, ent: string, id: string) => {
    if (!client || !ent) return;
    if (m === 'update' && !isGuid(id)) return;
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    setCs({});
    try {
      setSchema(m === 'create' ? await RecordEditorService.loadForCreate(client, ent) : await RecordEditorService.load(client, ent, id));
    } catch (e) {
      setSchema(null);
      setLoadError(e);
    } finally {
      setLoading(false);
    }
  }, [client]);

  // Create mode loads the table as soon as one is chosen.
  React.useEffect(() => {
    if (mode === 'create' && entity) void load('create', entity, '');
  }, [mode, entity, load]);
  // Update mode opened with a record (e.g. the current one) loads it straight away.
  React.useEffect(() => {
    if (mode === 'update' && entity && isGuid(recordId)) void load('update', entity, recordId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const attrs = schema?.attributes ?? [];
  const record = schema?.record ?? {};
  const original = (a: EditorAttribute): EditorValue => (mode === 'create' ? null : toEditorValue(a, record));
  const current = (a: EditorAttribute): EditorValue => (cs[a.logicalName] ? cs[a.logicalName].proposed : original(a));
  const onChange = (a: EditorAttribute, v: EditorValue) => setCs((prev) => setProposed(prev, a, original(a), v));

  const settable = attrs.filter((a) => a.editable);
  const rows = settable
    .filter((a) => matchesQuery(q, a.displayName, a.logicalName, a.schemaName, a.typeName))
    .filter((a) => (filter === 'required' ? REQUIRED.has(a.requiredLevel) : filter === 'changed' ? !!cs[a.logicalName] : true))
    .sort((x, y) => Number(REQUIRED.has(y.requiredLevel)) - Number(REQUIRED.has(x.requiredLevel)) || (x.displayName || x.logicalName).localeCompare(y.displayName || y.logicalName));

  const errors = schema ? validateChangeSet(cs, attrs, record) : {};
  const changeCount = Object.keys(cs).length;
  const missing = mode === 'create' && schema ? missingRequired(cs, attrs) : [];
  const isProd = env.type === 'PROD' && confirmProd;
  const canSave = !!schema && changeCount > 0 && !Object.keys(errors).length && !saving;

  const switchMode = (m: Mode) => {
    setMode(m);
    setSchema(null);
    setCs({});
    setCreated(null);
    setSaveError(null);
    if (m === 'update' && entity && isGuid(recordId)) void load('update', entity, recordId);
  };

  const execute = async () => {
    if (!schema) return;
    setSaving(true);
    setSaveError(null);
    try {
      const built = buildUpdatePayload(cs, attrs, schema.entitySets);
      if (mode === 'create') {
        const r = await RecordEditorService.create(client, schema, built, exec);
        setCreated({ id: r.id, entity: schema.entity, files: r.files });
        setCs({});
        notify({ tone: r.files.every((f) => f.ok) ? 'success' : 'warning', title: `${schema.entity} created`, message: r.id });
      } else {
        const outcome = await DataverseUpdateExecutionService.execute(client, schema, built, exec);
        if (!outcome.ok) throw new Error(outcome.error?.message ?? 'Update failed');
        notify({ tone: 'success', title: `${schema.entity} updated`, message: `${outcome.attributes.length} column(s) saved.` });
        await load('update', schema.entity, schema.id);
      }
      setConfirmOpen(false);
      setExec(defaultExecutionOptions()); // never carried over to the next write
    } catch (e) {
      setSaveError(e);
    } finally {
      setSaving(false);
    }
  };

  const openRecord = (ent: string, id: string) => void NavigationService.open(recordUrl(env.url, ent, id), { newTab: true });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && (
        <PanelHeader
          icon={<FilePlus2 className="size-5" />}
          title="Create / Update Record"
          subtitle="Create a new record or update an existing one. Only the fields you change are sent."
        />
      )}
      <div className={cn('space-y-2 border-b border-border', compact ? 'p-2' : 'px-4 py-2')}>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs value={mode} onChange={(v) => switchMode(v as Mode)} className="border-0" items={[{ value: 'create', label: 'Create' }, { value: 'update', label: 'Update' }]} />
          {mode === 'create' ? (
            <div className="w-64"><EntityPicker value={entity} onChange={(v) => { setEntity(v); setCreated(null); }} placeholder="Table to create a record in…" /></div>
          ) : (
            <RecordTargetPicker entity={entity} id={recordId} onChange={(e, i) => { setEntity(e); setRecordId(i); }} onSubmit={() => void load('update', entity, recordId)} busy={loading} />
          )}
        </div>
        {schema && (
          <div className="flex flex-wrap items-center gap-2">
            <SearchInput value={q} onChange={setQ} placeholder="Search display or logical name" className="w-56" />
            <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="w-40" aria-label="Show fields">
              <option value="all">All fields ({settable.length})</option>
              <option value="required">Required</option>
              <option value="changed">Changed ({changeCount})</option>
            </Select>
            {mode === 'update' && schema.primaryName && <span className="truncate text-[13px] text-muted-foreground">Record: <b className="text-foreground">{schema.primaryName}</b></span>}
          </div>
        )}
      </div>

      <div className={cn('min-h-0 flex-1 overflow-auto', compact ? 'p-2' : 'p-4')}>
        {created && (
          <Notice tone="success" title={`Record created in ${created.entity}`} className="mb-3">
            <div className="flex flex-wrap items-center gap-2">
              <code className="font-mono">{created.id}</code>
              <CopyButton value={created.id} label="record ID" />
              <Button size="xs" variant="outline" onClick={() => openRecord(created.entity, created.id)}><ExternalLink /> Open in CRM</Button>
              <Button size="xs" variant="outline" onClick={() => { setRecordId(created.id); setEntity(created.entity); setCreated(null); setMode('update'); void load('update', created.entity, created.id); }}><Pencil /> Edit this record</Button>
            </div>
            {created.files.filter((f) => !f.ok).map((f) => <div key={f.column} className="text-destructive">File {f.column}: {f.error}</div>)}
          </Notice>
        )}
        {loading ? <LoadingState label={mode === 'create' ? 'Loading table columns…' : 'Loading record…'} /> : loadError ? <ErrorState error={loadError} onRetry={() => void load(mode, entity, recordId)} /> : !schema ? (
          <EmptyState title={mode === 'create' ? 'Choose a table' : 'Choose a record'} message={mode === 'create' ? 'Pick the table to create a record in. Required fields are listed first.' : 'Enter a table and record ID, or use the record open in the CRM tab.'} />
        ) : !rows.length ? <EmptyState title="No matching fields" /> : (
          <Card className="divide-y divide-border/60">
            {rows.map((a) => {
              const changed = !!cs[a.logicalName];
              const err = errors[a.logicalName];
              return (
                <div key={a.logicalName} className={cn('grid items-start gap-2 px-3 py-2', compact ? 'grid-cols-1' : 'grid-cols-[minmax(180px,260px)_1fr_auto]', changed && 'bg-primary/5')}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 text-[13px] font-medium">
                      <span className="truncate">{a.displayName || a.logicalName}</span>
                      {REQUIRED.has(a.requiredLevel) && <span className="text-destructive" title="Business required">*</span>}
                    </div>
                    <div className="flex items-center gap-1 text-[12px] text-muted-foreground">
                      <code className="truncate font-mono text-violet">{a.logicalName}</code>
                      <Badge variant="outline" className="shrink-0">{a.typeName}</Badge>
                    </div>
                  </div>
                  <div className="min-w-0">
                    <AttributeEditor attr={a} value={current(a)} onChange={(v) => onChange(a, v)} client={client} record={record} invalid={!!err} />
                    {err && <div className="mt-0.5 text-xs text-destructive">{err}</div>}
                    {!err && cs[a.logicalName]?.validation.warning && <div className="mt-0.5 text-xs text-warning">{cs[a.logicalName].validation.warning}</div>}
                  </div>
                  <div className="flex justify-end">
                    {changed && <Button size="iconSm" variant="ghost" title="Undo this change" aria-label={`Undo ${a.logicalName}`} onClick={() => setCs((p) => resetAttribute(p, a.logicalName))}><Undo2 /></Button>}
                  </div>
                </div>
              );
            })}
          </Card>
        )}
      </div>

      {schema && (
        <div className={cn('flex flex-wrap items-center gap-2 border-t border-border bg-sidebar', compact ? 'p-2' : 'px-4 py-2')}>
          <span className="text-[13px] text-muted-foreground">{changeCount} field{changeCount === 1 ? '' : 's'} {mode === 'create' ? 'set' : 'changed'}</span>
          {missing.length > 0 && <span className="text-xs text-warning" title={missing.map((m) => m.logicalName).join(', ')}>{missing.length} required field{missing.length === 1 ? '' : 's'} empty</span>}
          <div className="ml-auto flex gap-2">
            <Button size="sm" variant="outline" disabled={!changeCount || saving} onClick={() => setCs({})}><RotateCcw /> Reset</Button>
            <Button size="sm" disabled={!canSave} onClick={() => { setTyped(''); setSaveError(null); setConfirmOpen(true); }}>
              {mode === 'create' ? <><FilePlus2 /> Create record</> : <><Save /> Save changes</>}
            </Button>
          </div>
        </div>
      )}

      <Dialog
        open={confirmOpen}
        onOpenChange={(v) => !saving && setConfirmOpen(v)}
        title={mode === 'create' ? `Create ${schema?.entity ?? ''} record?` : `Update ${schema?.entity ?? ''} record?`}
        description={`${env.name}${mode === 'update' && schema ? ` · ${schema.id}` : ''}`}
        footer={
          <>
            <Button variant="outline" disabled={saving} onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button disabled={saving || (isProd && typed !== env.name)} onClick={() => void execute()}>
              <Check /> {saving ? 'Saving…' : mode === 'create' ? 'Create' : 'Save'}
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-[13px]">
          <div className="max-h-60 overflow-auto rounded border border-border">
            <table className="w-full text-xs">
              <tbody>
                {Object.values(cs).map((e) => {
                  const a = attrs.find((x) => x.logicalName === e.logicalName);
                  return (
                    <tr key={e.logicalName} className="border-b border-border/50">
                      <td className="px-2 py-1 font-mono text-violet">{e.logicalName}</td>
                      <td className="px-2 py-1 break-all">{previewValue(a, e.proposed)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {missing.length > 0 && <Notice tone="warning">Required fields without a value: {missing.map((m) => m.displayName || m.logicalName).join(', ')}. Dataverse may reject the record unless they are filled by a default or plug-in.</Notice>}
          {isProd && (
            <div className="space-y-1">
              <div className="text-xs text-muted-foreground">Production confirmation — type <code className="rounded bg-muted px-1 font-mono text-foreground">{env.name}</code>:</div>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type environment name to confirm" />
            </div>
          )}
          <AdvancedUpdateOptions value={exec} onChange={setExec} showPresets hideConcurrency={mode === 'create'} />
          {saveError ? <>
            <ErrorState error={saveError} />
            {BusinessLogicControlService.explainFailure(saveError, exec) && <Notice tone="warning">{BusinessLogicControlService.explainFailure(saveError, exec)}</Notice>}
          </> : null}
        </div>
      </Dialog>
    </div>
  );
}

function previewValue(a: EditorAttribute | undefined, v: EditorValue): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'object' && !Array.isArray(v)) {
    if ('entity' in v) return `${v.name ? `${v.name} ` : ''}(${v.entity} ${v.id})`;
    if ('fileName' in v) return `${v.fileName} (${Math.round(v.size / 1024)} KB)`;
  }
  if (Array.isArray(v)) return v.map((n) => a?.options?.find((o) => o.value === n)?.label ?? n).join(', ');
  const opt = typeof v === 'number' ? a?.options?.find((o) => o.value === v) : undefined;
  if (opt) return `${opt.label} (${v})`;
  if (typeof v === 'boolean') return v ? a?.trueLabel ?? 'Yes' : a?.falseLabel ?? 'No';
  return String(v);
}
