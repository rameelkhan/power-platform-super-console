import * as React from 'react';
import { Database, Download, Edit3, ExternalLink, Eye, ListChecks, Pencil, RefreshCw, RotateCcw, Send, Undo2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';
import { RecordEditorService, buildUpdatePayload, columnValue, displayValue, resetAttribute, setProposed, toEditorValue, validateChangeSet, type InspectedRecord } from '../../../shared/services/recordEditor/RecordEditorService';
import { DataverseUpdateExecutionService, type UpdateExecutionOutcome } from '../../../shared/services/recordEditor/DataverseUpdateExecutionService';
import { defaultExecutionOptions } from '../../../shared/dataverse/executionHeaders';
import type { ChangeSet, EditorAttribute, EditorKind, EditorValue } from '../../../shared/services/recordEditor/types';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { parseFormLayout, pickLabel, type LayoutCell, type LayoutSection } from '../../../shared/services/recordEditor/FormLayoutService';
import { readFormXml } from '../../../shared/services/TranslationService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { PageService } from '../../../shared/services/PageService';
import { NavigationService } from '../../../shared/services/NavigationService';
import { ExportService } from '../../../shared/services/ExportService';
import { isGuid } from '../../../shared/utils/guid';
import { Badge, Button, Card, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { matchesQuery } from '../../../shared/utils/search';
import { EmptyState, ErrorState, LoadingState, LogicalNameBadge, Notice, PanelHeader, SearchInput } from '../../components/common';
import { RecordTargetPicker } from '../../components/EnvironmentWidgets';
import { Dialog } from '../../components/Dialog';
import { AttributeEditor } from './editors/AttributeEditorFactory';
import { UpdatePreviewDialog, UpdateResultPanel } from './UpdateComponents';
import { cn } from '../../lib/cn';

type Filter = 'all' | 'editable' | 'readonly' | 'empty' | 'modified' | 'required';
type Mode = 'view' | 'inline' | 'all';
type View = 'form' | 'attributes' | 'filler';
const FormDataFiller = React.lazy(() => import('../formFiller/FormDataFiller'));

function rawText(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

function serverRaw(attr: EditorAttribute, rec: Record<string, any>): unknown {
  return columnValue(attr, rec).raw;
}

function serverFormatted(attr: EditorAttribute, rec: Record<string, any>): string | undefined {
  return columnValue(attr, rec).formatted;
}

/** Kinds whose stored value is an id/number and whose label lives in a formatted annotation. */
const CODED_KINDS = new Set(['lookup', 'customer', 'owner', 'choice', 'multichoice', 'state', 'status', 'boolean']);

/** Value cell: stored value first (GUID / option number), label underneath; derived columns marked. */
function ValueCell({ attr, rec }: { attr: EditorAttribute; rec: Record<string, any> }) {
  const v = columnValue(attr, rec);
  if (v.raw === null || v.raw === undefined) return <span className="italic text-muted-foreground">null</span>;
  if (CODED_KINDS.has(attr.valueKind)) {
    return (
      <div>
        <code className="break-all font-mono text-[12px] text-cyan">{rawText(v.raw)}</code>
        {v.formatted !== undefined && <div className="text-xs text-muted-foreground">{v.formatted}</div>}
      </div>
    );
  }
  return (
    <div>
      <span>{v.formatted ?? rawText(v.raw)}</span>
      {v.derived && <div className="text-[12px] text-muted-foreground">derived from {v.derived}</div>}
    </div>
  );
}

/** Compact, read-only variant for the popup. */
function CompactInspector({ openTool }: FeatureProps) {
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const [q, setQ] = React.useState('');
  const [data, setData] = React.useState<InspectedRecord | null>(null);
  const [err, setErr] = React.useState<unknown>(null);
  React.useEffect(() => {
    if (!client || !ctx?.entityName || !ctx.recordId) return;
    RecordEditorService.load(client, ctx.entityName, ctx.recordId).then(setData, setErr);
  }, [client, ctx?.entityName, ctx?.recordId]);
  if (!ctx?.recordId) return <EmptyState title="No record open" message="Open a record in the CRM tab, or use the full console to inspect any record by ID." />;
  if (err) return <ErrorState error={err} />;
  if (!data) return <LoadingState label="Retrieving all attributes…" />;
  const rows = data.attributes.filter((a) => matchesQuery(q, a.displayName, a.logicalName, a.schemaName));
  return (
    <div className="space-y-2 p-2">
      <div className="flex gap-2">
        <SearchInput value={q} onChange={setQ} className="flex-1" />
        <Button size="sm" onClick={() => openTool?.('all-attributes', { entity: data.entity, id: data.id })}><Edit3 /> Edit in console</Button>
      </div>
      <div className="max-h-[380px] overflow-auto rounded-md border border-border">
        {rows.map((a) => (
          <div key={a.logicalName} className="flex items-start gap-2 border-b border-border/50 px-2 py-1 text-xs">
            <code className="w-36 shrink-0 truncate font-mono text-violet" title={a.displayName}>{a.logicalName}</code>
            <span className="min-w-0 flex-1 break-words">
              {rawText(serverRaw(a, data.record))}
              {CODED_KINDS.has(a.valueKind) && serverFormatted(a, data.record) !== undefined && <span className="text-muted-foreground"> · {serverFormatted(a, data.record)}</span>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RecordInspector(props: FeatureProps) {
  return props.compact ? <CompactInspector {...props} /> : <FullInspector {...props} />;
}

function FullInspector(props: FeatureProps) {
  const { params } = props;
  const env = useActiveEnv();
  const client = useClient();
  const impersonation = useActiveImpersonation();
  const ctx = useAppStore((s) => s.pageContext);
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  const notify = useAppStore((s) => s.notify);
  const showLogicalDefault = useAppStore((s) => s.settings.showLogicalNamesByDefault);

  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [inspected, setInspected] = React.useState<InspectedRecord | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<unknown>(null);
  const [changes, setChanges] = React.useState<ChangeSet>({});
  const [filter, setFilter] = React.useState<Filter>('all');
  const [typeFilter, setTypeFilter] = React.useState<string>('');
  const [q, setQ] = React.useState('');
  const [mode, setMode] = React.useState<Mode>('view');
  const [editing, setEditing] = React.useState<EditorAttribute | null>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [options, setOptions] = React.useState<DataverseUpdateExecutionOptions>(defaultExecutionOptions);
  const [outcome, setOutcome] = React.useState<UpdateExecutionOutcome | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [formAttrs, setFormAttrs] = React.useState<Set<string> | null>(null);
  const [images, setImages] = React.useState<Record<string, string | null>>({});
  const [logicalFirst, setLogicalFirst] = React.useState(showLogicalDefault);
  const [view, setView] = React.useState<View>((params?.view as View) || 'attributes');
  const [formId, setFormId] = React.useState('');
  const forms = useAsync(client && inspected && view === 'form' ? () => MetadataService.getForms(client, inspected.entity).then((f) => f.filter((x) => x.type === 2)) : null, [client, inspected?.entity, view]);
  const langs = useAsync(client && view === 'form' ? () => MetadataService.languages(client) : null, [client, view]);
  const activeFormId = formId || forms.data?.find((f) => f.isdefault)?.formid || forms.data?.[0]?.formid || '';
  const layoutState = useAsync(client && view === 'form' && activeFormId ? async () => parseFormLayout((await readFormXml(client, activeFormId, { published: true })).formxml) : null, [client, activeFormId, view]);

  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);

  const load = React.useCallback(
    async (e = entity, i = id, keepOutcome = false) => {
      if (!client || !e || !isGuid(i)) return;
      setLoading(true);
      setError(null);
      if (!keepOutcome) setOutcome(null);
      try {
        const r = await RecordEditorService.load(client, e, i);
        setInspected(r);
        setChanges({});
        setImages({});
        // Mark which attributes are loaded on the open form (do not confuse with all table attributes).
        if (ctx?.isCrmPage && ctx.origin === client.env.id && ctx.entityName === e && ctx.recordId === r.id) {
          const f = await PageService.exec<{ attributes?: { name: string }[] }>('getFormMap', [true], { tabId: ctx.tabId }).catch(() => null);
          setFormAttrs(f?.attributes ? new Set(f.attributes.map((x) => x.name)) : null);
        } else setFormAttrs(null);
        for (const a of r.attributes.filter((x) => x.valueKind === 'image' && r.record[x.logicalName] !== undefined)) {
          void RecordEditorService.imagePreview(client, r, a.logicalName).then((src) => setImages((m) => ({ ...m, [a.logicalName]: src })));
        }
      } catch (err) {
        setError(err);
        setInspected(null);
      } finally {
        setLoading(false);
      }
    },
    [client, entity, id, ctx],
  );

  React.useEffect(() => {
    if (params?.entity && params?.id) void load(params.entity, params.id);
    else if (!entity && ctx?.isCrmPage && ctx.entityName && ctx.recordId && env && ctx.origin === env.id) {
      setEntity(ctx.entityName);
      setId(ctx.recordId);
      void load(ctx.entityName, ctx.recordId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params?.entity, params?.id, client]);

  if (!env || !client) return <EmptyState title="No environment selected" />;
  if (view === 'filler') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PanelHeader icon={<Database className="size-5" />} title="Record Workbench — Inspector & Editor" subtitle="Test data for the form open in the CRM tab." />
        <div className="border-b border-border px-4 py-1"><Tabs<View> panelId="record-view" value={view} onChange={setView} className="border-0" items={VIEW_ITEMS} /></div>
        <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('record-view', view)}><React.Suspense fallback={<LoadingState label="Loading…" />}><FormDataFiller {...props} compact={false} /></React.Suspense></div>
      </div>
    );
  }

  const attrs = inspected?.attributes ?? [];
  const rec = inspected?.record ?? {};
  const originalOf = (a: EditorAttribute) => toEditorValue(a, rec);
  const currentOf = (a: EditorAttribute): EditorValue => (a.logicalName in changes ? changes[a.logicalName].proposed : originalOf(a));
  const change = (a: EditorAttribute, v: EditorValue) => setChanges((cs) => setProposed(cs, a, originalOf(a), v));
  const recordForEditor = { ...rec, __proposedState: changes.statecode ? changes.statecode.proposed : rec.statecode };

  const types = Array.from(new Set(attrs.map((a) => a.typeName))).sort();
  const t = q.trim().toLowerCase();
  const visible = attrs.filter((a) => {
    if (t && !matchesQuery(q, a.displayName, a.logicalName, a.schemaName, a.typeName) && !rawText(serverRaw(a, rec)).toLowerCase().includes(t)) return false;
    if (typeFilter && a.typeName !== typeFilter) return false;
    switch (filter) {
      case 'editable': return a.editable;
      case 'readonly': return !a.editable;
      case 'empty': return serverRaw(a, rec) === null;
      case 'modified': return a.logicalName in changes;
      case 'required': return a.requiredLevel === 'SystemRequired' || a.requiredLevel === 'ApplicationRequired';
      default: return true;
    }
  });
  const changeList = Object.values(changes);
  const blockingErrors = inspected ? validateChangeSet(changes, attrs, rec) : {};
  const authName = identity && !('error' in identity) ? identity.fullName : undefined;

  const openPreview = (fresh = true) => {
    // Every update starts with normal execution — never inherit previous suppression.
    if (fresh) setOptions(defaultExecutionOptions());
    setPreviewOpen(true);
  };

  const execute = async () => {
    if (!inspected) return;
    setBusy(true);
    try {
      const built = buildUpdatePayload(changes, attrs, inspected.entitySets);
      const result = await DataverseUpdateExecutionService.execute(client, inspected, built, options);
      setOutcome(result);
      setPreviewOpen(false);
      if (result.ok) {
        notify({ tone: 'success', title: 'Record updated', message: `${result.attributes.length} attribute(s) confirmed by Dataverse (HTTP ${result.status}). Reloaded from server.` });
        await load(inspected.entity, inspected.id, true); // refresh with server-returned values
      }
    } catch (e) {
      setOutcome({ ok: false, status: 0, durationMs: 0, files: [], attributes: [], options, suppressionRelated: false, error: { message: (e as Error).message, status: 0 } });
      setPreviewOpen(false);
    } finally {
      setBusy(false);
      setOptions(defaultExecutionOptions());
    }
  };

  const exportRows = () =>
    attrs.map((a) => ({
      displayName: a.displayName,
      logicalName: a.logicalName,
      type: a.typeName,
      formattedValue: serverFormatted(a, rec) ?? '',
      rawValue: rawText(serverRaw(a, rec)),
      lookupEntity: rec[`_${a.logicalName}_value@Microsoft.Dynamics.CRM.lookuplogicalname`] ?? '',
      editable: a.editable,
      requiredLevel: a.requiredLevel,
      secured: a.isSecured,
      onForm: formAttrs ? formAttrs.has(a.logicalName) : '',
    }));

  const statusBadges = (a: EditorAttribute) => (
    <div className="flex flex-wrap gap-1">
      {a.editable ? <Badge variant="success">Editable</Badge> : <Badge variant="secondary" title={a.readOnlyReason}>Read-only</Badge>}
      {a.requiredLevel === 'SystemRequired' && <Badge variant="destructive">Required</Badge>}
      {a.requiredLevel === 'ApplicationRequired' && <Badge variant="warning">Business req.</Badge>}
      {a.isSecured && <Badge variant="cyan">Secured</Badge>}
      {a.logicalName in changes && <Badge>Modified</Badge>}
      {formAttrs && (formAttrs.has(a.logicalName) ? <Badge variant="outline">On form</Badge> : null)}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<Database className="size-5" />}
        title="Record Workbench — Inspector & Editor"
        subtitle="Edit a record through its form layout or through every column. Both views share one change set, one validation and one update engine."
        actions={
          inspected && (
            <>
              <Button size="sm" variant="outline" onClick={() => void load(inspected.entity, inspected.id)} disabled={loading}><RefreshCw /> Refresh</Button>
              <Button size="sm" variant="outline" onClick={() => ExportService.json(`${inspected.entity}-${inspected.id}`, exportRows())}><Download /> JSON</Button>
              <Button size="sm" variant="outline" onClick={() => ExportService.csv(`${inspected.entity}-${inspected.id}`, exportRows())}><Download /> CSV</Button>
              <Button size="sm" variant="ghost" onClick={() => void NavigationService.open(NavigationService.recordUrl(env, inspected.entity, inspected.id))}><ExternalLink /> Open</Button>
            </>
          )
        }
      />
      <div className="border-b border-border px-4 py-1"><Tabs<View> value={view} onChange={setView} className="border-0" items={VIEW_ITEMS} /></div>
      <div className="border-b border-border px-4 py-2">
        <RecordTargetPicker entity={entity} id={id} onChange={(e, i) => { setEntity(e); setId(i); }} onSubmit={() => void load()} busy={loading} submitLabel="Retrieve all attributes" />
      </div>

      {loading && !inspected ? (
        <LoadingState label="Retrieving record and attribute metadata…" />
      ) : error ? (
        <ErrorState error={error} onRetry={() => void load()} />
      ) : !inspected ? (
        <EmptyState title="Select a record" message="Choose a table and record GUID, or use the record open in the CRM tab." icon={<Database className="size-8" />} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-panel/50 px-4 py-2">
            <div className="mr-2 min-w-0">
              <div className="truncate font-medium">{inspected.primaryName || '(no primary name)'}</div>
              <div className="font-mono text-[12px] text-muted-foreground">{inspected.entity} · {inspected.id} · {attrs.length} attributes{formAttrs ? ` · ${formAttrs.size} on form` : ''}</div>
            </div>
            <Tabs<Filter> panelId="record-filter"
              value={filter}
              onChange={setFilter}
              className="border-0"
              items={[
                { value: 'all', label: 'All', count: attrs.length },
                { value: 'editable', label: 'Editable', count: attrs.filter((a) => a.editable).length },
                { value: 'readonly', label: 'Read-only' },
                { value: 'empty', label: 'Empty' },
                { value: 'modified', label: 'Modified', count: changeList.length },
                { value: 'required', label: 'Required' },
              ]}
            />
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-7 w-40" aria-label="Data type filter">
              <option value="">All data types</option>
              {types.map((x) => <option key={x} value={x}>{x}</option>)}
            </Select>
            <SearchInput value={q} onChange={setQ} placeholder="Search display name, logical name or value" className="w-72" />
            <div className="ml-auto flex items-center gap-1 rounded-md bg-secondary p-0.5">
              {([['view', Eye, 'View'], ['inline', Pencil, 'Inline edit'], ['all', ListChecks, 'Edit all']] as const).map(([m, Icon, label]) => (
                <Button key={m} size="xs" variant={mode === m ? 'default' : 'ghost'} onClick={() => setMode(m)}><Icon /> {label}</Button>
              ))}
            </div>
            <Button size="xs" variant="ghost" onClick={() => setLogicalFirst(!logicalFirst)}>{logicalFirst ? 'Show display names first' : 'Show logical names first'}</Button>
          </div>

          {outcome && (
            <div className="px-4 pt-3">
              <UpdateResultPanel
                outcome={outcome}
                env={env}
                entity={inspected.entity}
                recordId={inspected.id}
                onDismiss={() => setOutcome(null)}
                onRetryWithoutSuppression={() => { setOutcome(null); openPreview(true); }}
              />
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('record-filter', filter)}>
            {view === 'form' ? (
              <FormView
                forms={forms.data ?? []} formId={activeFormId} onFormId={setFormId} loading={forms.loading || layoutState.loading} error={forms.error ?? layoutState.error}
                layout={layoutState.data} attrs={attrs} q={q} rec={rec} changes={changes} blockingErrors={blockingErrors} client={client} recordForEditor={recordForEditor} images={images}
                prefer={langs.data ? [langs.data.base] : [1033]} originalOf={originalOf} currentOf={currentOf} onChange={change} onReset={(n) => setChanges((cs) => resetAttribute(cs, n))}
              />
            ) : mode === 'all' ? (
              <div className="grid gap-2 p-4 md:grid-cols-2 2xl:grid-cols-3">
                {visible.filter((a) => a.editable).map((a) => {
                  const ce = changes[a.logicalName];
                  return (
                    <Card key={a.logicalName} className={cn('space-y-1.5 p-2.5', ce && 'border-primary/60')}>
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium">{logicalFirst ? a.logicalName : a.displayName || a.logicalName}</span>
                        <Badge variant="outline">{a.typeName}</Badge>
                        {ce && <Button size="iconSm" variant="ghost" title="Reset" className="ml-auto" onClick={() => setChanges((cs) => resetAttribute(cs, a.logicalName))}><Undo2 /></Button>}
                      </div>
                      {!logicalFirst && <code className="font-mono text-[12px] text-violet">{a.logicalName}</code>}
                      <AttributeEditor attr={a} value={currentOf(a)} onChange={(v) => change(a, v)} client={client} record={recordForEditor} invalid={!!ce?.validation.error} imagePreview={images[a.logicalName]} />
                      {ce?.validation.error && <div className="text-xs text-destructive">{ce.validation.error}</div>}
                      {ce?.validation.warning && !ce.validation.error && <div className="text-xs text-warning">{ce.validation.warning}</div>}
                      {blockingErrors[a.logicalName] && !ce?.validation.error && <div className="text-xs text-destructive">{blockingErrors[a.logicalName]}</div>}
                    </Card>
                  );
                })}
                {!visible.some((a) => a.editable) && <EmptyState title="No editable attributes match the filter" />}
              </div>
            ) : (
              <table className="w-full text-[13px]">
                <thead className="sticky top-0 z-10 bg-panel text-left text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th scope="col" className="px-3 py-1.5">{logicalFirst ? 'Logical name' : 'Display name'}</th>
                    <th scope="col" className="px-2 py-1.5">Type</th>
                    <th scope="col" className="px-2 py-1.5">{mode === 'inline' ? 'Value (editable)' : 'Value'}</th>
                    <th scope="col" className="px-2 py-1.5">Raw value</th>
                    <th scope="col" className="px-2 py-1.5">Status</th>
                    <th scope="col" className="w-16 px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {visible.map((a) => {
                    const ce = changes[a.logicalName];
                    const raw = serverRaw(a, rec);
                    const lookupEntity = rec[`_${a.logicalName}_value@Microsoft.Dynamics.CRM.lookuplogicalname`];
                    return (
                      <tr key={a.logicalName} className={cn('border-b border-border/50 align-top hover:bg-secondary/30', ce && 'bg-primary/5')}>
                        <td className="px-3 py-1.5">
                          {logicalFirst ? <LogicalNameBadge name={a.logicalName} display={a.displayName} /> : (
                            <div>
                              <div className="font-medium">{a.displayName || <span className="text-muted-foreground">(no label)</span>}</div>
                              <LogicalNameBadge name={a.logicalName} display={a.displayName} />
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-1.5">
                          <Badge variant="outline">{a.typeName}</Badge>
                          {a.dateTimeBehavior && <div className="mt-0.5 text-[12px] text-muted-foreground">{a.dateTimeBehavior}</div>}
                          {a.sourceType === 1 && <div className="text-[12px] text-muted-foreground">Calculated</div>}
                          {a.sourceType === 2 && <div className="text-[12px] text-muted-foreground">Rollup</div>}
                        </td>
                        <td className="min-w-[260px] px-2 py-1.5">
                          {mode === 'inline' && a.editable ? (
                            <div>
                              <AttributeEditor attr={a} value={currentOf(a)} onChange={(v) => change(a, v)} client={client} record={recordForEditor} invalid={!!ce?.validation.error} imagePreview={images[a.logicalName]} />
                              {ce?.validation.error && <div className="text-xs text-destructive">{ce.validation.error}</div>}
                              {ce?.validation.warning && !ce.validation.error && <div className="text-xs text-warning">{ce.validation.warning}</div>}
                              {blockingErrors[a.logicalName] && !ce?.validation.error && <div className="text-xs text-destructive">{blockingErrors[a.logicalName]}</div>}
                            </div>
                          ) : (
                            <div className="break-words">
                              {ce ? (
                                <>
                                  <div className="text-muted-foreground line-through">{displayValue(a, ce.original)}</div>
                                  <div className="font-medium text-success">{displayValue(a, ce.proposed)}</div>
                                </>
                              ) : a.valueKind === 'image' && images[a.logicalName] ? (
                                <img src={images[a.logicalName]!} alt={a.logicalName} className="h-10 w-10 rounded object-cover" />
                              ) : (
                                <ValueCell attr={a} rec={rec} />
                              )}
                            </div>
                          )}
                        </td>
                        <td className="max-w-[280px] px-2 py-1.5">
                          <code className="break-all font-mono text-[12px] text-muted-foreground">{rawText(raw)}</code>
                          {lookupEntity && <div className="text-[12px] text-cyan">→ {lookupEntity}</div>}
                        </td>
                        <td className="px-2 py-1.5">{statusBadges(a)}</td>
                        <td className="px-2 py-1.5">
                          <div className="flex gap-0.5">
                            {a.editable && mode === 'view' && <Button size="iconSm" variant="ghost" title="Edit" onClick={() => setEditing(a)}><Pencil /></Button>}
                            {ce && <Button size="iconSm" variant="ghost" title="Reset" onClick={() => setChanges((cs) => resetAttribute(cs, a.logicalName))}><Undo2 /></Button>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div className={cn('flex flex-wrap items-center gap-2 border-t border-border px-4 py-2', changeList.length ? 'bg-primary/10' : 'bg-panel')}>
            <span className="text-[13px]">
              {changeList.length ? <><b>{changeList.length}</b> pending change(s) — original values are kept until Dataverse confirms the update.</> : <span className="text-muted-foreground">No pending changes.</span>}
            </span>
            {Object.keys(blockingErrors).length > 0 && <Badge variant="destructive">{Object.keys(blockingErrors).length} validation error(s)</Badge>}
            {impersonation && <Badge variant="impersonation">Will run as {impersonation.target.fullname}</Badge>}
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="ghost" disabled={!changeList.length} onClick={() => setFilter('modified')}>Modified only</Button>
              <Button size="sm" variant="outline" disabled={!changeList.length} onClick={() => setChanges({})}><RotateCcw /> Reset all</Button>
              <Button size="sm" variant="outline" disabled={!changeList.length} onClick={() => { setChanges({}); setMode('view'); }}>Discard</Button>
              <Button size="sm" disabled={!changeList.length} onClick={() => openPreview(true)}><Send /> Review & submit</Button>
            </div>
          </div>

          <Dialog
            open={!!editing}
            onOpenChange={(v) => !v && setEditing(null)}
            title={editing ? `Edit ${editing.displayName || editing.logicalName}` : ''}
            description={editing ? `${editing.logicalName} · ${editing.typeName}${editing.maxLength ? ` · max ${editing.maxLength}` : ''}${editing.requiredLevel !== 'None' ? ` · ${editing.requiredLevel}` : ''}` : undefined}
            footer={
              <>
                {editing && editing.logicalName in changes && <Button variant="ghost" onClick={() => setChanges((cs) => resetAttribute(cs, editing.logicalName))}>Reset</Button>}
                <Button onClick={() => setEditing(null)}>Done</Button>
              </>
            }
          >
            {editing && (
              <div className="space-y-2">
                <div className="text-xs text-muted-foreground">Original: {displayValue(editing, originalOf(editing))}</div>
                <AttributeEditor attr={editing} value={currentOf(editing)} onChange={(v) => change(editing, v)} client={client} record={recordForEditor} autoFocus invalid={!!changes[editing.logicalName]?.validation.error} imagePreview={images[editing.logicalName]} />
                {changes[editing.logicalName]?.validation.error && <Notice tone="danger">{changes[editing.logicalName].validation.error}</Notice>}
                {changes[editing.logicalName]?.validation.warning && <Notice tone="warning">{changes[editing.logicalName].validation.warning}</Notice>}
                {(editing.kind === 'status' || editing.kind === 'state') && <Notice tone="info">State and Status Reason must be changed together; Status Reason options are filtered to the selected state.</Notice>}
                {editing.kind === 'file' && <Notice tone="info">File columns are uploaded with the dedicated file API after the record PATCH; suppression headers apply to the PATCH only.</Notice>}
              </div>
            )}
          </Dialog>

          <UpdatePreviewDialog
            open={previewOpen}
            onBack={() => setPreviewOpen(false)}
            onCancel={() => { setPreviewOpen(false); setOptions(defaultExecutionOptions()); }}
            onConfirm={() => void execute()}
            env={env}
            entity={inspected.entity}
            recordId={inspected.id}
            primaryName={inspected.primaryName}
            changes={changeList}
            attributes={attrs}
            options={options}
            onOptionsChange={setOptions}
            authenticatedName={authName}
            impersonation={impersonation}
            blockingErrors={blockingErrors}
            busy={busy}
          />
        </>
      )}
    </div>
  );
}


const VIEW_ITEMS: { value: View; label: React.ReactNode }[] = [
  { value: 'form', label: 'Form view' },
  { value: 'attributes', label: 'All attributes' },
  { value: 'filler', label: 'Test data (live form)' },
];

interface FormViewProps {
  forms: { formid: string; name: string }[]; formId: string; onFormId: (id: string) => void; loading: boolean; error: unknown;
  layout?: ReturnType<typeof parseFormLayout>; attrs: EditorAttribute[]; q: string; rec: Record<string, any>; changes: ChangeSet; blockingErrors: Record<string, string>;
  client: NonNullable<ReturnType<typeof useClient>>; recordForEditor: Record<string, any>; images: Record<string, string | null>; prefer: number[];
  originalOf: (a: EditorAttribute) => EditorValue; currentOf: (a: EditorAttribute) => EditorValue; onChange: (a: EditorAttribute, v: EditorValue) => void; onReset: (name: string) => void;
}

/**
 * Renders the record through a form layout. Hidden and disabled form controls are shown
 * (and flagged) and stay editable here: the form only describes layout, security decides access.
 * Edits go to the same change set as the All attributes view.
 */
function FormView(p: FormViewProps) {
  const byName = React.useMemo(() => new Map(p.attrs.map((a) => [a.logicalName, a])), [p.attrs]);
  const t = p.q.trim().toLowerCase();
  const renderCell = (c: LayoutCell, key: string) => {
    const a = c.attribute ? byName.get(c.attribute) : undefined;
    const label = pickLabel(c.labels, p.prefer, c.attribute ?? c.controlId);
    if (t && !matchesQuery(p.q, label, c.attribute, ...Object.values(c.labels ?? {}), a?.displayName, a?.schemaName)) return null;
    const ce = a ? p.changes[a.logicalName] : undefined;
    return (
      <div key={key} className={cn('space-y-1 rounded-md border border-border/60 p-2', ce && 'border-primary/60', !c.visible && 'bg-muted/30')}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-medium">{label}</span>
          {c.attribute ? <LogicalNameBadge name={c.attribute} display={label} /> : <Badge variant="secondary" title="This control is not bound to a Dataverse column">no column · {c.controlType}</Badge>}
          {!c.visible && <Badge variant="warning" title={`Hidden by the ${c.hiddenBy}`}>hidden on form ({c.hiddenBy})</Badge>}
          {c.disabled && <Badge variant="secondary">read-only on form</Badge>}
          {a && <Badge variant="outline">{a.typeName}</Badge>}
          {ce && <Button size="iconSm" variant="ghost" title="Reset" className="ml-auto" onClick={() => p.onReset(a!.logicalName)}><Undo2 /></Button>}
        </div>
        {a ? (
          a.editable ? (
            <>
              <AttributeEditor attr={a} value={p.currentOf(a)} onChange={(v) => p.onChange(a, v)} client={p.client} record={p.recordForEditor} invalid={!!ce?.validation.error} imagePreview={p.images[a.logicalName]} />
              {(ce?.validation.error || p.blockingErrors[a.logicalName]) && <div className="text-xs text-destructive">{ce?.validation.error ?? p.blockingErrors[a.logicalName]}</div>}
              {ce?.validation.warning && !ce.validation.error && <div className="text-xs text-warning">{ce.validation.warning}</div>}
            </>
          ) : <div className="text-[13px]"><ValueCell attr={a} rec={p.rec} /><div className="text-[12px] text-muted-foreground">Not writable: {a.readOnlyReason ?? 'read-only column'}</div></div>
        ) : c.attribute ? <div className="text-xs text-muted-foreground">Column “{c.attribute}” was not found in the table metadata.</div> : null}
      </div>
    );
  };
  const section = (s: LayoutSection, key: string) => {
    const cells = s.cells.map((c, i) => renderCell(c, `${key}-${c.id}-${i}`)).filter(Boolean);
    if (!cells.length) return null;
    return (
      <div key={key} className="space-y-1.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">{pickLabel(s.labels, p.prefer, s.name)}{!s.visible && <Badge variant="warning">hidden</Badge>}</div>
        <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">{cells}</div>
      </div>
    );
  };
  const onForm = new Set(p.layout?.attributes ?? []);
  const notOnForm = p.attrs.filter((a) => !onForm.has(a.logicalName) && a.editable).length;
  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted-foreground">Form</span>
        <Select value={p.formId} onChange={(e) => p.onFormId(e.target.value)} className="h-7 w-64" aria-label="Form">{p.forms.map((f) => <option key={f.formid} value={f.formid}>{f.name}</option>)}</Select>
        {p.layout && <span className="text-xs text-muted-foreground">{p.layout.attributes.length} columns on this form · {notOnForm} more editable columns in All attributes</span>}
      </div>
      {p.loading ? <LoadingState label="Loading form layout…" /> : p.error ? <ErrorState error={p.error} /> : !p.layout ? <EmptyState title="No main form found for this table" message="Use the All attributes view." /> : (
        <>
          {p.layout.header && section(p.layout.header, 'header') && <Card className="p-3"><div className="mb-2 text-xs font-semibold">Header</div>{section(p.layout.header, 'header')}</Card>}
          {p.layout.tabs.map((tab) => {
            const secs = tab.sections.map((s) => section(s, `${tab.id}-${s.id}`)).filter(Boolean);
            if (!secs.length) return null;
            return (
              <Card key={tab.id} className={cn('space-y-3 p-3', !tab.visible && 'opacity-80')}>
                <div className="flex items-center gap-2 text-[14px] font-semibold">{pickLabel(tab.labels, p.prefer, tab.name)}{!tab.visible && <Badge variant="warning">hidden tab</Badge>}</div>
                {secs}
              </Card>
            );
          })}
        </>
      )}
    </div>
  );
}

export type { EditorKind };
