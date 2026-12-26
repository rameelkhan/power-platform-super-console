import * as React from 'react';
import { ListChecks, Loader2, Plus, Search, Square, Trash2, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';
import { AttributeMetadataResolver } from '../../../shared/services/recordEditor/AttributeMetadataResolver';
import { displayValue } from '../../../shared/services/recordEditor/RecordEditorService';
import type { EditorValue } from '../../../shared/services/recordEditor/types';
import { MetadataService } from '../../../shared/services/MetadataService';
import { BulkFetchService, assignmentProblems, bulkColumns, onlyTargets, uniqueTargets, type BulkAssignment } from '../../../shared/services/BulkFetchService';
import { parseFetchXml, validateXml } from '../../../shared/services/fetchxml/FetchXmlModel';
import { SavedFetchQueries } from '../../../shared/services/fetchxml/FetchXmlQueryService';
import { previewDml, runDml, type DmlOutcome, type DmlPreview } from '../../../shared/services/sql/engine';
import type { DeletePlan, UpdatePlan } from '../../../shared/services/sql/translator';
import type { DataverseUpdateExecutionOptions } from '../../../shared/types/dataverse';
import { ExportService } from '../../../shared/services/ExportService';
import { Badge, Button, Checkbox, Field, Select, Tabs, Textarea, tabPanel } from '../../components/ui/primitives';
import { EmptyState, ErrorState, GuidText, Notice, PanelHeader } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { AttributeEditor } from '../recordInspector/editors/AttributeEditorFactory';

type Kind = 'update' | 'delete';
const starter = (entity?: string) => `<fetch>\n  <entity name="${entity || 'account'}">\n    <filter>\n      <condition attribute="createdon" operator="last-x-days" value="7" />\n    </filter>\n  </entity>\n</fetch>`;

/** Update or delete the records a FetchXML query finds: write the query, look at the records, untick some, run. */
export default function BulkFetch({ params, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const imp = useActiveImpersonation();
  const readOnly = useAppStore((s) => s.settings.readOnlyMode) || !!env?.readOnly;
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();
  const [xml, setXml] = React.useState(params?.xml ?? starter(params?.entity));
  const [kind, setKind] = React.useState<Kind>('update');
  const [changes, setChanges] = React.useState<BulkAssignment[]>([]);
  const [preview, setPreview] = React.useState<DmlPreview | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [outcome, setOutcome] = React.useState<DmlOutcome | null>(null);
  const [error, setError] = React.useState<unknown>(null);
  const [busy, setBusy] = React.useState('');
  const [stopOnError, setStopOnError] = React.useState(true);
  const [bypassLogic, setBypassLogic] = React.useState(false);
  const [suppressFlows, setSuppressFlows] = React.useState(false);
  const abort = React.useRef<AbortController | null>(null);

  const parsed = React.useMemo(() => parseFetchXml(xml), [xml]);
  const issues = React.useMemo(() => validateXml(xml).filter((i) => i.level === 'error'), [xml]);
  const entity = parsed.model?.entity ?? '';
  const saved = useAsync(() => SavedFetchQueries.list(), []);
  // The name comes from text being typed: only a table that exists is looked up.
  const attrs = useAsync(client && entity ? async () => ((await MetadataService.listEntities(client)).some((e) => e.LogicalName === entity) ? AttributeMetadataResolver.resolve(client, entity) : []) : null, [client, entity]);
  const columns = React.useMemo(() => bulkColumns(attrs.data ?? []), [attrs.data]);

  const context = `${client?.env.id ?? ''}|${imp?.target.systemuserid ?? ''}`;
  const contextRef = React.useRef(context);
  contextRef.current = context;
  const forget = () => { setPreview(null); setPicked(new Set()); setOutcome(null); setError(null); };
  // A preview belongs to one query, one change, one environment and one identity.
  React.useEffect(() => { abort.current?.abort(); forget(); }, [xml, kind, changes, context]);
  React.useEffect(() => { setChanges([]); }, [entity, client?.env.id]);
  React.useEffect(() => { setBypassLogic(false); setSuppressFlows(false); }, [context]);
  React.useEffect(() => () => abort.current?.abort(), []);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const problems = assignmentProblems(changes);
  const ready = !issues.length && !!entity && (kind === 'delete' || (changes.length > 0 && !Object.keys(problems).length));
  const execution: DataverseUpdateExecutionOptions = { bypassBusinessLogicExecution: { customSync: bypassLogic, customAsync: bypassLogic }, suppressCallbackRegistrationExpanderJob: suppressFlows };
  const skipped = [bypassLogic && 'custom plug-ins and workflows', suppressFlows && 'Power Automate flows'].filter(Boolean).join(' and ');

  const find = async () => {
    forget();
    const c = new AbortController();
    abort.current = c;
    setBusy('Finding records…');
    try {
      const plan = await BulkFetchService.plan(client, xml, kind === 'delete' ? { kind } : { kind, assignments: changes });
      const p = uniqueTargets(await previewDml(client, plan, { allowWithoutWhere: true, signal: c.signal, onProgress: (n) => setBusy(`Finding records… ${n}`) }));
      if (c.signal.aborted) return;
      setPreview(p);
      setPicked(new Set(p.targets.map((t) => t.id)));
    } catch (e) {
      if (!c.signal.aborted) setError(e);
    } finally {
      if (abort.current === c) setBusy('');
    }
  };

  const plan = preview?.plan as UpdatePlan | DeletePlan | undefined;
  const run = async () => {
    if (!preview || !plan || !picked.size) return;
    const chosen = onlyTargets(preview, picked);
    const startedIn = context;
    const word = kind === 'delete' ? 'DELETE' : 'UPDATE';
    const all = !plan.hasWhere;
    const ok = await confirm({
      title: `${kind === 'delete' ? 'Delete' : 'Update'} ${chosen.count} ${plan.table} record${chosen.count === 1 ? '' : 's'}?`,
      destructive: true, confirmLabel: `${kind === 'delete' ? 'Delete' : 'Update'} ${chosen.count}`,
      typeToConfirm: (all || chosen.count > 50 || skipped) && env.type !== 'PROD' ? word : undefined,
      message: <>Environment <b>{env.name}</b>{imp ? <>, as <b>{imp.target.fullname}</b></> : null}. {kind === 'delete' ? 'They are permanently deleted, together with the related records Dataverse removes with them.' : 'Records are changed one by one. Those already changed stay changed if a later one fails.'}
        {all && <Notice tone="danger" className="mt-2" title="The query has no filter">It selects records from the whole {plan.table} table.</Notice>}
        {skipped && <Notice tone="danger" className="mt-2" title="Business logic will be skipped">Dataverse will not run {skipped} for these records.</Notice>}</>,
      details: kind === 'update' ? <ul className="space-y-0.5 text-xs">{changes.map((c) => <li key={c.attribute.logicalName}><code className="font-mono text-violet">{c.attribute.logicalName}</code> → {c.value === null ? <i>empty</i> : displayValue(c.attribute, c.value)}</li>)}</ul> : undefined,
    });
    if (!ok) return;
    if (contextRef.current !== startedIn) { notifyError('Nothing was changed', new Error('The environment or impersonation changed while waiting for confirmation. Find the records again.')); return; }
    const c = new AbortController();
    abort.current = c;
    setBusy(`0 of ${chosen.count}`);
    try {
      const o = await runDml(client, chosen, { stopOnError, execution, signal: c.signal, onProgress: (d, t) => setBusy(`${d} of ${t}`) });
      // These records were just changed or deleted: running again needs a new look.
      setPreview(null);
      setOutcome(o);
    } catch (e) {
      setError(e);
    } finally {
      if (abort.current === c) setBusy('');
    }
  };

  const setValue = (name: string, value: EditorValue) => setChanges((cur) => cur.map((x) => (x.attribute.logicalName === name ? { ...x, value } : x)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ListChecks className="size-5" />} title="Bulk Update from FetchXML" subtitle="Update or delete the records a query finds. Nothing changes before you have seen them."
        actions={openTool && <Button size="sm" variant="outline" disabled={!!issues.length} onClick={() => openTool('fetchxml-builder', { xml })}>Edit in FetchXML Builder</Button>} />
      <div className="min-h-0 flex-1 space-y-5 overflow-auto p-4">
        {readOnly && <Notice tone="warning">Read-only mode is on. You can look, but not change anything.</Notice>}
        <section className="max-w-4xl space-y-2" aria-labelledby="bulk-1">
          <h2 id="bulk-1" className="text-[14px] font-medium">1. Which records</h2>
          {!!saved.data?.length && (
            <Field label="Use a saved query" className="w-72"><Select value="" onChange={(e) => { const s = saved.data!.find((x) => x.id === e.target.value); if (s) setXml(s.xml); }}><option value="">Choose…</option>{saved.data.map((s) => <option key={s.id} value={s.id}>{s.folder ? `${s.folder} / ` : ''}{s.name}</option>)}</Select></Field>
          )}
          <Field label="FetchXML" hint="Filters, joins, order and top are used as written. The columns do not matter." error={parsed.error ?? issues[0]?.message}>
            <Textarea value={xml} onChange={(e) => setXml(e.target.value)} disabled={!!busy} rows={9} spellCheck={false} className="font-mono text-[12px]" />
          </Field>
        </section>
        <section className="max-w-4xl space-y-3" aria-labelledby="bulk-2">
          <h2 id="bulk-2" className="text-[14px] font-medium">2. What to do</h2>
          <Tabs<Kind> panelId="bulk-kind" label="What to do" value={kind} onChange={(k) => !busy && setKind(k)} items={[{ value: 'update', label: 'Update' }, { value: 'delete', label: 'Delete' }]} />
          <div className="space-y-3" {...tabPanel('bulk-kind', kind)}>
            {kind === 'delete' ? <p className="text-[13px] text-muted-foreground">The records are deleted for good. Export them first if you may need them again.</p> : (
              <>
                {changes.map(({ attribute: a, value }) => (
                  <div key={a.logicalName} className="flex items-start gap-3">
                    <div className="w-56 shrink-0 pt-1"><div className="truncate text-[13px] font-medium">{a.displayName || a.logicalName}</div><code className="font-mono text-[12px] text-violet">{a.logicalName}</code></div>
                    <div className="min-w-0 flex-1">
                      <AttributeEditor attr={a} value={value} client={client} record={{ __proposedState: changes.find((c) => c.attribute.logicalName === 'statecode')?.value }} invalid={!!problems[a.logicalName]} onChange={(v) => setValue(a.logicalName, v)} />
                      {problems[a.logicalName] ? <div role="alert" className="mt-1 text-xs text-destructive">{problems[a.logicalName]}</div> : value === null && <div className="mt-1 text-xs text-warning">Empty: the column will be cleared.</div>}
                    </div>
                    <Button size="iconSm" variant="ghost" aria-label={`Do not change ${a.displayName || a.logicalName}`} disabled={!!busy} onClick={() => setChanges((cur) => cur.filter((x) => x.attribute !== a))}><X /></Button>
                  </div>
                ))}
                <Field label="Add a column to change" className="w-80">
                  <Select value="" disabled={!columns.length || !!busy} onChange={(e) => { const a = columns.find((x) => x.logicalName === e.target.value); if (a) setChanges((cur) => [...cur, { attribute: a, value: a.kind === 'boolean' ? false : null }]); }}>
                    <option value="">{attrs.loading ? 'Loading columns…' : columns.length ? 'Choose a column…' : 'No table'}</option>
                    {columns.filter((a) => !changes.some((c) => c.attribute.logicalName === a.logicalName)).map((a) => <option key={a.logicalName} value={a.logicalName}>{a.displayName || a.logicalName} ({a.logicalName})</option>)}
                  </Select>
                </Field>
                {!changes.length && !!columns.length && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Plus className="size-3.5" /> Every record gets the same value.</p>}
              </>
            )}
          </div>
          <div className="flex items-center gap-3">
            <Button disabled={!ready || !!busy} onClick={() => void find()}><Search /> Find the records</Button>
            {busy && <><span role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{busy}</span><Button size="sm" variant="outline" onClick={() => abort.current?.abort()}><Square /> Stop</Button></>}
          </div>
        </section>
        {error ? <ErrorState error={error} /> : null}
        {preview && plan && (
          <section className="space-y-3" aria-labelledby="bulk-3">
            <h2 id="bulk-3" className="text-[14px] font-medium">3. Check and run</h2>
            {plan.warnings.map((w) => <Notice key={w} tone="warning">{w}</Notice>)}
            {!plan.hasWhere && <Notice tone="danger" title="The query has no filter">It selects records from the whole {plan.table} table.</Notice>}
            {!preview.count ? <EmptyState title="No record matches" message="Nothing to change." /> : (
              <>
                <div role="status" className="text-[13px]"><b className="font-medium">{picked.size}</b> of {preview.count} records ticked</div>
                <DataTable className="max-h-[380px] rounded-md border border-border" rows={preview.targets} rowKey={(t) => t.id} rowLabel={(t) => t.name || t.id} selectable selected={picked} onSelectedChange={(s) => !busy && setPicked(s)}
                  columns={[
                    { key: 'name', header: 'Record', render: (t) => t.name || <i className="text-muted-foreground">no name</i> },
                    { key: 'id', header: 'ID', render: (t) => <GuidText value={t.id} label="record ID" />, width: '320px' },
                  ]} />
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <Checkbox checked={stopOnError} onChange={setStopOnError} disabled={!!busy} label="Stop at the first error" />
                  <Checkbox checked={bypassLogic} onChange={setBypassLogic} disabled={!!busy} label="Bypass custom business logic" />
                  <Checkbox checked={suppressFlows} onChange={setSuppressFlows} disabled={!!busy} label="Suppress Power Automate flows" />
                </div>
                <Button variant="destructive" disabled={readOnly || !picked.size || !!busy} onClick={() => void run()}>{kind === 'delete' ? <Trash2 /> : <ListChecks />} {kind === 'delete' ? 'Delete' : 'Update'} {picked.size} record{picked.size === 1 ? '' : 's'}…</Button>
              </>
            )}
          </section>
        )}
        {outcome && (
          <section className="max-w-4xl space-y-2" aria-label="Result">
            <Notice tone={outcome.failed.length ? 'danger' : outcome.notAttempted ? 'warning' : 'success'} title={`${outcome.succeeded} of ${outcome.total} ${outcome.operation === 'delete' ? 'deleted' : 'updated'}`}>
              {outcome.failed.length} failed, {outcome.notAttempted} not attempted. {outcome.stoppedReason}
            </Notice>
            {!!outcome.failed.length && <><ul className="space-y-1 text-xs">{outcome.failed.slice(0, 50).map((f) => <li key={f.record}>{f.record}: <span className="text-destructive">{f.error}</span></li>)}</ul>
              <Button size="xs" variant="outline" onClick={() => ExportService.csv('bulk-errors', outcome.failed.map((f) => ({ record: f.record, error: f.error })))}>Export errors <Badge variant="secondary">{outcome.failed.length}</Badge></Button></>}
          </section>
        )}
      </div>
      {dialog}
    </div>
  );
}
