import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { describeError } from '../../../shared/dataverse/errors';
import { MetadataService } from '../../../shared/services/MetadataService';
import { isDeferred } from '../../../shared/services/migration/DependencyService';
import { buildFetchXml, FetchXmlService, NO_VALUE_OPERATORS, OPERATOR_LABELS, validateFetchXml, withPaging } from '../../../shared/services/migration/FetchXmlService';
import { effectiveFetchXml } from '../../../shared/services/migration/MigrationEngine';
import { isDefaultSelected, isLookupInfo, isSelectable, MigrationMetadata } from '../../../shared/services/migration/MigrationMetadata';
import { syncLookupRules } from '../../../shared/services/migration/MigrationPlanService';
import type { AttributeInfo, FilterCondition, FilterOperator, LookupRule, MigrationPlan, TableConfig } from '../../../shared/services/migration/types';
import { newId } from '../../../shared/utils/guid';
import { useAsync } from '../../hooks/useEnv';
import { Badge, Button, Card, Checkbox, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { EmptyState, Notice, SearchInput } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { cn } from '../../lib/cn';

export interface TableStepProps {
  plan: MigrationPlan;
  table: TableConfig;
  update: (patch: Partial<TableConfig>) => void;
  /** Client used for metadata / previews of the source side (null in JSON import). */
  source: DataverseClient | null;
  target: DataverseClient | null;
  readOnlyConfig?: boolean;
}

const CATEGORY_VARIANT: Record<string, 'success' | 'secondary' | 'warning' | 'destructive' | 'cyan' | 'outline'> = {
  writable: 'success', special: 'cyan', 'primary-key': 'cyan', system: 'secondary', 'read-only': 'secondary', calculated: 'warning', rollup: 'warning', virtual: 'outline', unsupported: 'destructive',
};

// ---------------------------------------------------------------- attributes

export function AttributesStep({ table, update }: TableStepProps) {
  const [q, setQ] = React.useState('');
  const [show, setShow] = React.useState<'all' | 'selected' | 'writable'>('all');
  const infos = table.attributeInfo ?? [];
  const selectable = infos.filter(isSelectable);
  const sel = new Set(table.attributes);
  const visible = selectable.filter((a) => {
    const s = q.trim().toLowerCase();
    if (s && !matchesQuery(s, a.displayName, a.logicalName)) return false;
    if (show === 'selected') return sel.has(a.logicalName);
    if (show === 'writable') return a.category === 'writable';
    return true;
  });
  const setAttrs = (list: string[]) => update(syncLookupRules({ ...table, attributes: Array.from(new Set(list)) }, infos));
  if (!infos.length) return <EmptyState title="No column metadata" message="Column metadata is loaded from the source (or from the JSON file)." />;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <SearchInput className="w-64" value={q} onChange={setQ} placeholder="Search columns…" />
        <Select className="w-40" value={show} onChange={(e) => setShow(e.target.value as typeof show)} aria-label="Show">
          <option value="all">All readable</option>
          <option value="selected">Selected</option>
          <option value="writable">Writable</option>
        </Select>
        <Button size="sm" variant="outline" onClick={() => setAttrs([...table.attributes, ...visible.map((a) => a.logicalName)])}>Select all</Button>
        <Button size="sm" variant="outline" onClick={() => setAttrs(table.attributes.filter((a) => !visible.some((v) => v.logicalName === a)))}>Deselect all</Button>
        <Button size="sm" variant="ghost" onClick={() => setAttrs(infos.filter(isDefaultSelected).map((a) => a.logicalName))}>Reset to writable defaults</Button>
        <span className="ml-auto text-xs text-muted-foreground">{table.attributes.length} selected · primary key <code>{table.primaryIdAttribute}</code> always included</span>
      </div>
      <DataTable
        dense
        rows={visible}
        rowKey={(a) => a.logicalName}
        selectable
        selected={new Set(visible.filter((a) => sel.has(a.logicalName)).map((a) => a.logicalName))}
        onSelectedChange={(s) => setAttrs([...table.attributes.filter((a) => !visible.some((v) => v.logicalName === a)), ...Array.from(s)])}
        columns={[
          { key: 'displayName', header: 'Display name' },
          { key: 'logicalName', header: 'Logical name', render: (a) => <code className="font-mono text-xs text-violet">{a.logicalName}</code> },
          { key: 'type', header: 'Type', render: (a) => <span className="text-xs">{a.type}{a.targets?.length ? ` → ${a.targets.join(', ')}` : ''}</span> },
          { key: 'flags', header: 'Flags', render: (a) => (
            <span className="flex flex-wrap gap-1">
              {a.isPrimaryName && <Badge variant="cyan">Primary name</Badge>}
              {(a.required === 'ApplicationRequired' || a.required === 'SystemRequired') && <Badge variant="warning">Required</Badge>}
            </span>
          ) },
          { key: 'category', header: 'Migration', render: (a) => <span title={a.note}><Badge variant={CATEGORY_VARIANT[a.category] ?? 'outline'}>{a.category}</Badge></span> },
          { key: 'note', header: 'Handling', render: (a) => <span className="text-[12px] text-muted-foreground">{a.note ?? (a.validForCreate === false ? 'Update only' : a.validForUpdate === false ? 'Create only' : '')}</span> },
        ]}
      />
      <Notice tone="info">
        Only <b>writable</b> columns go into create/update payloads (validated again against the target). <code>statecode/statuscode</code> are applied in a separate request when “Apply status” is on, and
        <code> createdon</code> can be preserved through <code>overriddencreatedon</code>. Calculated, rollup, system and virtual columns can be exported but are never written.
      </Notice>
    </div>
  );
}

// ---------------------------------------------------------------- filters

const OPERATORS = Object.keys(OPERATOR_LABELS) as FilterOperator[];

export function FiltersStep({ table, update, source }: TableStepProps) {
  const infos = (table.attributeInfo ?? []).filter((a) => a.validForRead !== false && a.category !== 'virtual');
  const lookups = infos.filter(isLookupInfo);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ count?: string; sample?: Record<string, unknown>[]; error?: string; validation?: string[] } | null>(null);
  const b = table.filter.builder;
  const setBuilder = (patch: Partial<typeof b>) => update({ filter: { ...table.filter, builder: { ...b, ...patch } } });
  const setCond = (id: string, patch: Partial<FilterCondition>) => setBuilder({ conditions: b.conditions.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  const generated = buildFetchXml(table, table.attributes, b);

  const run = async (kind: 'count' | 'sample' | 'validate') => {
    setBusy(true);
    setResult(null);
    try {
      const v = table.filter.mode === 'fetchxml' ? validateFetchXml(table.filter.fetchXml, table.logicalName) : { ok: true, errors: [], warnings: [] };
      if (!v.ok) {
        setResult({ validation: v.errors });
        return;
      }
      if (!source) {
        setResult({ validation: [...v.warnings, 'Structure is valid. Connect the source to validate against Dataverse.'] });
        return;
      }
      const entities = await MetadataService.listEntities(source);
      const pkOf = (e: string) => entities.find((x) => x.LogicalName === e)?.PrimaryIdAttribute ?? `${e}id`;
      const { xml } = effectiveFetchXml(table, pkOf);
      const set = table.entitySetName ?? (await MetadataService.entitySetName(source, table.logicalName));
      if (kind === 'sample') {
        const p = await FetchXmlService.page<Record<string, unknown>>(source, set, withPaging(xml, 1, 10));
        setResult({ sample: p.rows, validation: v.warnings });
      } else {
        const c = await FetchXmlService.count(source, set, xml, table.primaryIdAttribute);
        setResult({ count: c.capped ? '50,000+ (aggregate limit)' : c.count.toLocaleString(), validation: kind === 'validate' ? ['FetchXML accepted by Dataverse.', ...v.warnings] : v.warnings });
      }
    } catch (e) {
      const d = describeError(e);
      setResult({ error: `${d.title}: ${d.message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select className="w-52" value={table.filter.mode} onChange={(e) => update({ filter: { ...table.filter, mode: e.target.value as 'builder' | 'fetchxml' } })} aria-label="Filter mode">
          <option value="builder">Filter builder</option>
          <option value="fetchxml">FetchXML (advanced)</option>
        </Select>
        {table.filter.mode === 'builder' && (
          <Button size="sm" variant="outline" onClick={() => update({ filter: { ...table.filter, mode: 'fetchxml', fetchXml: generated } })}>Edit as FetchXML</Button>
        )}
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run('validate')}>{busy && <Loader2 className="animate-spin" />} Validate</Button>
          <Button size="sm" variant="outline" disabled={busy || !source} onClick={() => void run('count')}>Count records</Button>
          <Button size="sm" variant="outline" disabled={busy || !source} onClick={() => void run('sample')}>Preview 10 records</Button>
        </div>
      </div>

      {table.filter.mode === 'builder' ? (
        <Card className="space-y-2 p-3">
          <div className="flex items-center gap-2 text-[13px]">
            Match
            <Select className="w-24" value={b.type} onChange={(e) => setBuilder({ type: e.target.value as 'and' | 'or' })} aria-label="Group type">
              <option value="and">ALL (AND)</option>
              <option value="or">ANY (OR)</option>
            </Select>
            of these conditions {b.conditions.length === 0 && <span className="text-muted-foreground">(no conditions — all records)</span>}
          </div>
          {b.conditions.map((c) => (
            <ConditionRow key={c.id} c={c} infos={infos} lookups={lookups} source={source} onChange={(p) => setCond(c.id, p)} onRemove={() => setBuilder({ conditions: b.conditions.filter((x) => x.id !== c.id) })} />
          ))}
          <Button size="sm" variant="outline" onClick={() => setBuilder({ conditions: [...b.conditions, { id: newId(), attribute: '', operator: 'eq', value: '' }] })}><Plus /> Add condition</Button>
          <details className="text-xs">
            <summary className="cursor-pointer text-muted-foreground">Generated FetchXML</summary>
            <pre className="mt-1 max-h-60 overflow-auto rounded bg-muted p-2 font-mono text-[12px]">{generated}</pre>
          </details>
        </Card>
      ) : (
        <Field label={`FetchXML for ${table.logicalName}`} hint="The <attribute> list is replaced by the columns selected for this table; paging is handled automatically. Use link-entity for related-table filters.">
          <Textarea rows={14} className="font-mono text-xs" value={table.filter.fetchXml} onChange={(e) => update({ filter: { ...table.filter, fetchXml: e.target.value } })} spellCheck={false} />
        </Field>
      )}

      {result && (
        <Card className="space-y-2 p-3 text-[13px]">
          {result.error && <div className="text-destructive">{result.error}</div>}
          {result.validation?.map((v, i) => <div key={i} className={cn(/error|must|not match|parse/i.test(v) ? 'text-destructive' : 'text-muted-foreground')}>{v}</div>)}
          {result.count && <div>Matching records: <b>{result.count}</b></div>}
          {result.sample && (
            <div className="max-h-72 overflow-auto">
              <table className="text-xs">
                <thead><tr>{[table.primaryIdAttribute, ...table.attributes.slice(0, 8)].map((a) => <th scope="col" key={a} className="px-2 text-left font-mono">{a}</th>)}</tr></thead>
                <tbody>
                  {result.sample.map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      {[table.primaryIdAttribute, ...table.attributes.slice(0, 8)].map((a) => {
                        const v = r[`${a}@OData.Community.Display.V1.FormattedValue`] ?? r[`_${a}_value@OData.Community.Display.V1.FormattedValue`] ?? r[a] ?? r[`_${a}_value`];
                        return <td key={a} className="max-w-[200px] truncate px-2">{v === undefined || v === null ? '' : String(v)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!result.sample.length && <span className="text-muted-foreground">No records match.</span>}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}

function ConditionRow({ c, infos, lookups, source, onChange, onRemove }: { c: FilterCondition; infos: AttributeInfo[]; lookups: AttributeInfo[]; source: DataverseClient | null; onChange: (p: Partial<FilterCondition>) => void; onRemove: () => void }) {
  const related = useAsync(source && c.via ? () => MigrationMetadata.attributes(source, c.via!.entity) : null, [source, c.via?.entity]);
  const list = c.via ? (related.data ?? []).filter((a) => a.validForRead !== false && a.category !== 'virtual') : infos;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        className="w-56"
        aria-label="Table"
        value={c.via ? `${c.via.lookup}|${c.via.entity}` : ''}
        onChange={(e) => {
          const [lookup, entity] = e.target.value.split('|');
          onChange({ via: e.target.value ? { lookup, entity } : undefined, attribute: '' });
        }}
      >
        <option value="">This table</option>
        {lookups.flatMap((l) => (l.targets ?? []).map((t) => <option key={`${l.logicalName}|${t}`} value={`${l.logicalName}|${t}`}>Related: {l.logicalName} → {t}</option>))}
      </Select>
      <Select className="w-56" aria-label="Column" value={c.attribute} onChange={(e) => onChange({ attribute: e.target.value })}>
        <option value="">— column —</option>
        {list.map((a) => <option key={a.logicalName} value={a.logicalName}>{a.displayName} ({a.logicalName})</option>)}
      </Select>
      <Select className="w-44" aria-label="Operator" value={c.operator} onChange={(e) => onChange({ operator: e.target.value as FilterOperator })}>
        {OPERATORS.map((o) => <option key={o} value={o}>{OPERATOR_LABELS[o]}</option>)}
      </Select>
      {!NO_VALUE_OPERATORS.has(c.operator) && <Input className="w-56" aria-label="Value" value={c.value ?? ''} onChange={(e) => onChange({ value: e.target.value })} placeholder={c.operator.includes('x-days') ? 'Number of days' : c.operator === 'in' ? 'a, b, c' : 'Value (dates: YYYY-MM-DD)'} />}
      <Button size="iconSm" variant="ghost" onClick={onRemove} aria-label="Remove condition"><Trash2 /></Button>
    </div>
  );
}

// ---------------------------------------------------------------- lookups

export function LookupsStep({ plan, table, update, target, source }: TableStepProps) {
  const rules = table.lookupRules;
  const setRule = (i: number, patch: Partial<LookupRule>) => update({ lookupRules: rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const metaClient = target ?? source;
  if (!rules.length) return <EmptyState title="No lookup columns selected" message="Select lookup, customer or owner columns in the Attributes step to configure their resolution." />;
  return (
    <div className="space-y-2">
      <Notice tone="info">
        Each rule resolves one (lookup column → referenced table) pair. Records migrated in this run are always matched through the source→target GUID map first.
        A lookup is only set when <b>exactly one</b> target record matches; zero or several matches follow the configured behaviour and are reported.
        Owner lookups only match owner / Entra security-group teams.
      </Notice>
      <div className="overflow-auto">
        <table className="w-full text-[12px]">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th scope="col" className="p-1">Source lookup</th><th scope="col" className="p-1">Target table</th><th scope="col" className="p-1">Strategy</th><th scope="col" className="p-1">Matching column / key</th>
              <th scope="col" className="p-1">GUID first</th><th scope="col" className="p-1">Unresolved</th><th scope="col" className="p-1">Multiple matches</th><th scope="col" className="p-1">Pass</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => {
              const auto = isDeferred({ ...r, deferred: false }, table, plan);
              return (
                <tr key={`${r.attribute}|${r.targetEntity}`} className="border-t border-border align-top">
                  <td className="p-1"><code className="font-mono text-violet">{r.attribute}</code></td>
                  <td className="p-1"><Badge variant="outline">{r.targetEntity}</Badge></td>
                  <td className="p-1">
                    <Select className="h-7 w-36 text-xs" value={r.strategy} onChange={(e) => setRule(i, { strategy: e.target.value as LookupRule['strategy'] })} aria-label="Strategy">
                      <option value="guid">GUID</option>
                      <option value="name">Primary name</option>
                      <option value="attribute">Column</option>
                      <option value="alternateKey">Alternate key</option>
                    </Select>
                  </td>
                  <td className="p-1">
                    {r.strategy === 'attribute' && <MatchColumnInput client={metaClient} entity={r.targetEntity} value={r.matchAttribute ?? ''} onChange={(v) => setRule(i, { matchAttribute: v })} />}
                    {r.strategy === 'alternateKey' && <AltKeySelect client={metaClient} entity={r.targetEntity} value={r.alternateKey ?? ''} onChange={(v) => setRule(i, { alternateKey: v })} />}
                    {r.strategy === 'name' && <span className="text-muted-foreground">primary name{r.matchAttribute ? ` (${r.matchAttribute})` : ''}</span>}
                    {r.strategy === 'guid' && <span className="text-muted-foreground">same GUID</span>}
                  </td>
                  <td className="p-1"><Checkbox checked={r.tryGuidFirst || r.strategy === 'guid'} disabled={r.strategy === 'guid'} onChange={(v) => setRule(i, { tryGuidFirst: v })} /></td>
                  <td className="p-1">
                    <Select className="h-7 w-32 text-xs" value={r.onUnresolved} onChange={(e) => setRule(i, { onUnresolved: e.target.value as LookupRule['onUnresolved'] })} aria-label="Unresolved behaviour">
                      <option value="omit">Leave empty</option>
                      <option value="null">Set null</option>
                      <option value="skip-record">Skip record</option>
                      <option value="fail">Fail record</option>
                    </Select>
                  </td>
                  <td className="p-1">
                    <Select className="h-7 w-32 text-xs" value={r.onMultiple} onChange={(e) => setRule(i, { onMultiple: e.target.value as LookupRule['onMultiple'] })} aria-label="Multiple behaviour">
                      <option value="fail">Fail record</option>
                      <option value="null">Set null</option>
                      <option value="skip-record">Skip record</option>
                    </Select>
                  </td>
                  <td className="p-1">
                    <Checkbox checked={!!r.deferred || auto} disabled={auto && !r.deferred} onChange={(v) => setRule(i, { deferred: v })} label={<span className="text-[12px]">{auto && !r.deferred ? 'Relink (auto)' : 'Relink pass'}</span>} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rules.some((r) => r.attribute === 'ownerid' && r.onUnresolved === 'omit') && (
        <Notice tone="warning">ownerid “Leave empty” makes the importing user the owner of records whose owner is not found. This is reported per record.</Notice>
      )}
    </div>
  );
}

function MatchColumnInput({ client, entity, value, onChange }: { client: DataverseClient | null; entity: string; value: string; onChange: (v: string) => void }) {
  const attrs = useAsync(client ? () => MigrationMetadata.attributes(client, entity) : null, [client, entity]);
  const id = React.useId();
  return (
    <>
      <Input className="h-7 w-44 font-mono text-xs" list={id} value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder={entity === 'systemuser' ? 'domainname / internalemailaddress' : 'column'} aria-label="Matching column" />
      <datalist id={id}>{(attrs.data ?? []).filter((a) => a.validForRead !== false && !isLookupInfo(a)).map((a) => <option key={a.logicalName} value={a.logicalName}>{a.displayName}</option>)}</datalist>
    </>
  );
}

function AltKeySelect({ client, entity, value, onChange }: { client: DataverseClient | null; entity: string; value: string; onChange: (v: string) => void }) {
  const keys = useAsync(client ? () => MigrationMetadata.alternateKeys(client, entity) : null, [client, entity]);
  return (
    <Select className="h-7 w-44 text-xs" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Alternate key">
      <option value="">— key —</option>
      {(keys.data ?? []).map((k) => <option key={k.logicalName} value={k.logicalName}>{k.displayName} ({k.keyAttributes.join('+')})</option>)}
    </Select>
  );
}

// ---------------------------------------------------------------- identity / GUID strategy

const STRATEGIES = [
  { value: 'preserve', title: 'Preserve source GUID', text: 'Creates target records with the same primary key as the source (PATCH + If-None-Match). Lookups between migrated tables keep working by GUID. Some system tables do not accept client-supplied ids — the API error is reported per record.' },
  { value: 'new', title: 'Generate new GUID', text: 'Dataverse assigns a new id (POST). A source→target GUID map is kept for this run and used to resolve lookups that point to these records. Optional duplicate-matching columns prevent re-creating records on reruns.' },
  { value: 'upsert', title: 'Upsert', text: 'Creates or updates in one call, identified by the source GUID or a target alternate key (PATCH without If-Match). With an alternate key, the target GUID may differ from the source.' },
] as const;

export function IdentityStep({ plan, table, update, target, source }: TableStepProps & { setPlan: (p: MigrationPlan) => void }) {
  const op = table.operation;
  const set = (patch: Partial<typeof op>) => update({ operation: { ...op, ...patch } });
  const keys = useAsync((target ?? source) ? () => MigrationMetadata.alternateKeys((target ?? source)!, table.logicalName) : null, [target, source, table.logicalName]);
  const plainCols = table.attributes.filter((a) => {
    const i = table.attributeInfo?.find((x) => x.logicalName === a);
    return i && !isLookupInfo(i);
  });
  return (
    <div className="space-y-3">
      <div className="grid gap-2 lg:grid-cols-3">
        {STRATEGIES.map((s) => (
          <button key={s.value} type="button" onClick={() => set({ identity: s.value })} className={cn('rounded-lg border p-3 text-left', op.identity === s.value ? 'border-primary bg-primary/10' : 'border-border hover:bg-secondary')}>
            <div className="font-semibold">{s.title}</div>
            <div className="mt-1 text-xs text-muted-foreground">{s.text}</div>
          </button>
        ))}
      </div>
      <Card className="grid gap-3 p-3 md:grid-cols-3">
        {op.identity !== 'upsert' && (
          <Field label="When the target record already exists">
            <Select value={op.onExisting} onChange={(e) => set({ onExisting: e.target.value as typeof op.onExisting })}>
              <option value="update">Update existing record</option>
              <option value="skip">Skip existing record</option>
              <option value="conflict">Report conflict (fail)</option>
            </Select>
          </Field>
        )}
        {op.identity === 'new' && (
          <Field label="Duplicate-matching columns (all must match)" hint="Without columns every run creates new records.">
            <select multiple className="h-24 w-full rounded-md border border-input bg-background text-xs" value={op.matchAttributes} onChange={(e) => set({ matchAttributes: Array.from(e.target.selectedOptions).map((o) => o.value) })}>
              {plainCols.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
        )}
        {op.identity === 'upsert' && (
          <Field label="Identify target records by" hint={keys.error ? 'Could not load alternate keys.' : undefined}>
            <Select value={op.upsertKey} onChange={(e) => set({ upsertKey: e.target.value })}>
              <option value="guid">Source GUID</option>
              {(keys.data ?? []).map((k) => <option key={k.logicalName} value={k.logicalName}>Alternate key: {k.displayName} ({k.keyAttributes.join(' + ')}){k.status && k.status !== 'Active' ? ` — ${k.status}` : ''}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Page size (records per FetchXML page)"><Input type="number" min={1} max={5000} value={op.pageSize} onChange={(e) => set({ pageSize: Math.max(1, Math.min(5000, Number(e.target.value) || 250)) })} /></Field>
        <Field label="Parallel writes" hint="1–16. Dataverse throttles (429) are retried with Retry-After."><Input type="number" min={1} max={16} value={op.parallelism} onChange={(e) => set({ parallelism: Math.max(1, Math.min(16, Number(e.target.value) || 4)) })} /></Field>
        <Field label="Max records (0 = all)"><Input type="number" min={0} value={op.maxRecords} onChange={(e) => set({ maxRecords: Math.max(0, Number(e.target.value) || 0) })} /></Field>
        <div className="space-y-1.5 md:col-span-3">
          <Checkbox checked={op.applyState} onChange={(v) => set({ applyState: v })} label="Apply status (statecode / statuscode) after create/update — select both columns" />
          <Checkbox checked={op.preserveCreatedOn} onChange={(v) => set({ preserveCreatedOn: v })} label="Preserve Created On via overriddencreatedon (create only — select createdon)" />
          <Checkbox checked={op.bypassCustomLogic} onChange={(v) => set({ bypassCustomLogic: v })} label="Bypass custom plug-ins/workflows (CustomSync + CustomAsync, requires prvBypassCustomBusinessLogic; PATCH writes only)" />
          <Checkbox checked={op.suppressFlows} onChange={(v) => set({ suppressFlows: v })} label="Suppress Power Automate triggers (PATCH writes only)" />
          {(op.bypassCustomLogic || op.suppressFlows) && op.identity === 'new' && <Notice tone="warning">New-GUID creates use POST; suppression headers are only sent on PATCH (updates, relink and status writes).</Notice>}
        </div>
      </Card>
      <PlanOptions plan={plan} />
    </div>
  );
}

/** Read-only summary; plan options are edited on the Sequence step. */
function PlanOptions({ plan }: { plan: MigrationPlan }) {
  return (
    <div className="text-xs text-muted-foreground">
      Plan options: fail-fast <b>{plan.options.failFast ? 'on' : 'off'}</b> · staged lookups <b>{plan.options.stagedLookups ? 'on' : 'off'}</b> · auto-defer forward references <b>{plan.options.autoDeferForwardReferences ? 'on' : 'off'}</b> (change on the Sequence step).
    </div>
  );
}
