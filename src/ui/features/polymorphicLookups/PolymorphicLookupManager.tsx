import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { GitFork, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import {
  PolymorphicLookupService,
  suggestRelationshipName,
  validSchemaName,
  validateNewLookup,
  type CascadeDelete,
  type LookupColumn,
  type NewLookupDefinition,
} from '../../../shared/services/PolymorphicLookupService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { labelText } from '../../../shared/utils/format';
import { Badge, Button, Card, Checkbox, Field, Input, Select, Textarea } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, LogicalNameBadge, Notice, PanelHeader, PrefixedInput, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { DataTable } from '../../components/DataTable';
import { useConfirm } from '../../components/Dialog';
import { cn } from '../../lib/cn';

type Panel = { kind: 'view'; lookup: string } | { kind: 'create' } | null;

const CASCADE_OPTIONS: { value: CascadeDelete; label: string }[] = [
  { value: 'RemoveLink', label: 'Remove link (clear the lookup)' },
  { value: 'Restrict', label: 'Restrict (block delete of the referenced row)' },
];

/** Datalist-backed table input restricted to tables valid for the lookup. */
function TargetInput({ value, onChange, options, id, placeholder }: { value: string; onChange: (v: string) => void; options: { name: string; label: string }[]; id: string; placeholder?: string }) {
  return (
    <>
      <Input list={id} className="font-mono" value={value} onChange={(e) => onChange(e.target.value.trim().toLowerCase())} placeholder={placeholder ?? 'Referenced table…'} aria-label="Referenced table" />
      <datalist id={id}>{options.map((o) => <option key={o.name} value={o.name}>{o.label}</option>)}</datalist>
    </>
  );
}

export default function PolymorphicLookupManager({ params }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const { confirm, dialog } = useConfirm();

  const [table, setTable] = React.useState(params?.entity ?? '');
  const [tick, setTick] = React.useState(0);
  const [panel, setPanel] = React.useState<Panel>(null);
  const [search, setSearch] = React.useState('');
  const [onlyPoly, setOnlyPoly] = React.useState(false);
  const [solution, setSolution] = React.useState('');
  const [publish, setPublish] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);

  const solutions = useAsync(client ? () => PolymorphicLookupService.solutions(client) : null, [client]);
  const entities = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const lookups = useAsync(client && table ? () => PolymorphicLookupService.listLookups(client, table) : null, [client, table, tick]);
  const validTargets = useAsync(client && table ? () => PolymorphicLookupService.validTargets(client, table) : null, [client, table]);
  const listId = React.useId();

  React.useEffect(() => setPanel(null), [table]);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const prefix = (solutions.data?.find((s) => s.uniqueName === solution)?.prefix ?? '').toLowerCase();
  const labelOf = (n: string) => labelText(entities.data?.find((e) => e.LogicalName === n)?.DisplayName) || n;
  const targetOptions = (validTargets.data ?? []).map((n) => ({ name: n, label: labelOf(n) }));
  const current = panel?.kind === 'view' ? lookups.data?.find((l) => l.logicalName === panel.lookup) : undefined;
  const q = search.trim().toLowerCase();
  const visible = (lookups.data ?? []).filter((l) => (!onlyPoly || l.isPolymorphic) && (!q || matchesQuery(q, l.displayName, l.logicalName, ...l.targets.map((t) => t.referencedEntity))));

  const refresh = () => {
    MetadataService.clearCache(client.env.id);
    setTick((t) => t + 1);
  };

  const finish = async (tables: string[], title: string) => {
    let msg = '';
    if (publish) {
      setBusy('Publishing…');
      const err = await PolymorphicLookupService.publish(client, tables);
      msg = err ? `Publish failed: ${err}` : 'Published.';
    }
    notify({ tone: msg.startsWith('Publish failed') ? 'warning' : 'success', title, message: msg || 'Publish customizations to apply the change in apps.' });
    refresh();
  };

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      notifyError(label.replace(/…$/, ' failed'), e);
    } finally {
      setBusy(null);
    }
  };

  const prodConfirm = env.type === 'PROD' ? env.name : undefined;

  const removeTarget = async (l: LookupColumn, t: LookupColumn['targets'][number]) => {
    const ok = await confirm({
      title: `Remove ${t.referencedEntity} from ${table}.${l.logicalName}?`,
      destructive: true,
      confirmLabel: 'Remove table',
      typeToConfirm: prodConfirm ?? t.referencedEntity,
      message: (
        <div className="space-y-2">
          <p>Deletes the relationship <code>{t.schemaName}</code> (<code>DELETE RelationshipDefinitions</code>). The lookup can then no longer reference <b>{labelOf(t.referencedEntity)}</b> records.</p>
          <p className="text-xs text-muted-foreground">Existing rows that point to {t.referencedEntity} lose that value, and forms, views or code that use the navigation property <code>{t.navigationProperty}</code> stop working. Dataverse blocks the delete if other components depend on the relationship.</p>
        </div>
      ),
    });
    if (!ok) return;
    await run(`Removing ${t.referencedEntity}…`, async () => {
      await PolymorphicLookupService.removeTarget(client, table, l, t);
      await finish([table, t.referencedEntity], `${t.referencedEntity} removed from ${l.logicalName}`);
    });
  };

  const deleteLookup = async (l: LookupColumn) => {
    const ok = await confirm({
      title: `Delete the column ${table}.${l.logicalName}?`,
      destructive: true,
      confirmLabel: 'Delete column',
      typeToConfirm: l.logicalName,
      message: (
        <div className="space-y-2">
          <p>Deletes all {l.targets.length} relationship(s) and the lookup column. <b>All values stored in this column are lost.</b></p>
          <p className="text-xs text-muted-foreground">Remove the column from forms, views, business rules and code first; Dataverse blocks the delete while dependencies exist.</p>
        </div>
      ),
    });
    if (!ok) return;
    await run('Deleting column…', async () => {
      await PolymorphicLookupService.deleteLookup(client, table, l, (m) => setBusy(m));
      setPanel(null);
      await finish([table], `Column ${l.logicalName} deleted`);
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<GitFork className="size-5" />}
        title="Polymorphic Lookup Manager"
        subtitle="Create multi-table lookup columns, add or remove the tables they reference, edit or delete them."
        actions={
          <>
            <Button size="sm" variant="outline" onClick={refresh} disabled={!table}><RefreshCw /> Refresh</Button>
            <Button size="sm" onClick={() => setPanel({ kind: 'create' })} disabled={!table}><Plus /> New multi-table lookup</Button>
          </>
        }
      />
      <div className="flex flex-wrap items-end gap-2 border-b border-border px-4 py-2">
        <Field label="Table" className="w-64"><EntityPicker value={table} onChange={setTable} /></Field>
        <Field label="Solution (gives new names their prefix)" error={solutions.error ? 'The solutions could not be read.' : undefined} className="w-72">
          <Select value={solution} aria-label="Solution" onChange={(e) => setSolution(e.target.value)}>
            <option value="">Choose a solution to create or add</option>
            {(solutions.data ?? []).map((s) => <option key={s.uniqueName} value={s.uniqueName}>{s.friendlyName} ({s.prefix}_)</option>)}
          </Select>
        </Field>
        <Checkbox checked={publish} onChange={setPublish} label={<span className="text-xs">Publish after changes</span>} />
        {busy && <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" /> {busy}</span>}
      </div>

      {!table ? (
        <EmptyState title="Choose a table" message="Pick the table that holds (or will hold) the lookup column." />
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr]">
          <div className="flex min-h-0 flex-col border-r border-border">
            <div className="space-y-2 p-2">
              <SearchInput value={search} onChange={setSearch} placeholder="Search lookups or tables…" />
              <Checkbox checked={onlyPoly} onChange={setOnlyPoly} label={<span className="text-xs">Only multi-table lookups</span>} />
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              {lookups.loading ? <LoadingState /> : lookups.error ? <ErrorState error={lookups.error} onRetry={lookups.reload} /> : (
                <ul aria-label="Lookup columns">
                  {visible.map((l) => (
                    <li key={l.logicalName}>
                      <button onClick={() => setPanel({ kind: 'view', lookup: l.logicalName })} className={cn('w-full px-3 py-1.5 text-left text-[13px] hover:bg-secondary', panel?.kind === 'view' && panel.lookup === l.logicalName && 'bg-secondary')}>
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate">{l.displayName}</span>
                          {l.isPolymorphic && <Badge variant="cyan">{l.targets.length} tables</Badge>}
                          {!l.editable && <Badge variant="outline">read-only</Badge>}
                        </div>
                        <code className="block truncate font-mono text-[12px] text-violet">{l.logicalName}</code>
                        <span className="block truncate text-[12px] text-muted-foreground">→ {l.targets.map((t) => t.referencedEntity).join(', ') || '—'}</span>
                      </button>
                    </li>
                  ))}
                  {!visible.length && <li className="p-3 text-xs text-muted-foreground">No lookup columns match.</li>}
                </ul>
              )}
            </div>
          </div>

          <div className="min-h-0 overflow-auto p-4">
            {panel?.kind === 'create' ? (
              <CreateLookupForm
                key={table}
                table={table}
                prefix={prefix}
                solution={solution}
                targetOptions={targetOptions}
                existingAttributes={(lookups.data ?? []).map((l) => l.logicalName)}
                busy={!!busy}
                onCancel={() => setPanel(null)}
                onCreate={async (def) => {
                  const ok = await confirm({
                    title: `Create ${def.schemaName} on ${table}?`,
                    confirmLabel: 'Create lookup',
                    typeToConfirm: prodConfirm,
                    message: (
                      <div className="space-y-1 text-[13px]">
                        <p>Calls <code>CreatePolymorphicLookupAttribute</code>{def.solution ? <> in solution <b>{def.solution}</b></> : ''}.</p>
                        <ul className="ml-4 list-disc text-xs">{def.targets.map((t) => <li key={t.entity}><code>{t.entity}</code> · relationship <code>{t.relationshipSchemaName}</code> · delete: {t.cascadeDelete}</li>)}</ul>
                      </div>
                    ),
                  });
                  if (!ok) return;
                  await run('Creating lookup…', async () => {
                    if (!(await PolymorphicLookupService.canBeReferencing(client, table))) throw new Error(`${table} cannot hold lookup columns (CanBeReferencing = false).`);
                    for (const t of def.targets) if (!(await PolymorphicLookupService.canBeReferenced(client, t.entity))) throw new Error(`${t.entity} cannot be referenced by a lookup (CanBeReferenced = false).`);
                    const names = await PolymorphicLookupService.relationshipNames(client).catch((): string[] => []);
                    const clash = def.targets.find((t) => names.includes(t.relationshipSchemaName.toLowerCase()));
                    if (clash) throw new Error(`Relationship ${clash.relationshipSchemaName} already exists in this environment.`);
                    await PolymorphicLookupService.create(client, def);
                    setPanel({ kind: 'view', lookup: def.schemaName.toLowerCase() });
                    await finish([table, ...def.targets.map((t) => t.entity)], `Lookup ${def.schemaName} created`);
                  });
                }}
              />
            ) : current ? (
              <LookupDetail
                key={current.logicalName}
                table={table}
                lookup={current}
                prefix={prefix}
                targetOptions={targetOptions.filter((o) => !current.targets.some((t) => t.referencedEntity === o.name))}
                listId={listId}
                busy={!!busy}
                labelOf={labelOf}
                onRemove={(t) => void removeTarget(current, t)}
                onDelete={() => void deleteLookup(current)}
                onAdd={async (target) => {
                  const ok = await confirm({
                    title: `Add ${target.entity} to ${table}.${current.logicalName}?`,
                    confirmLabel: 'Add table',
                    typeToConfirm: prodConfirm,
                    message: <p className="text-[13px]">Creates the 1:N relationship <code>{target.relationshipSchemaName}</code> ({target.entity} → {table}) on the existing lookup column <code>{current.schemaName}</code>. Delete behaviour: {target.cascadeDelete}.</p>,
                  });
                  if (!ok) return false;
                  let done = false;
                  await run(`Adding ${target.entity}…`, async () => {
                    if (!(await PolymorphicLookupService.canBeReferenced(client, target.entity))) throw new Error(`${target.entity} cannot be referenced by a lookup (CanBeReferenced = false).`);
                    await PolymorphicLookupService.addTarget(client, table, current, target, { solution });
                    await finish([table, target.entity], `${target.entity} added to ${current.logicalName}`);
                    done = true;
                  });
                  return done;
                }}
                onSave={async (patch) => {
                  const ok = await confirm({ title: `Update ${table}.${current.logicalName}?`, confirmLabel: 'Save', typeToConfirm: prodConfirm, message: 'The full column definition is retrieved and written back (PUT, merge labels) with only these properties changed.' });
                  if (!ok) return;
                  await run('Saving…', async () => {
                    await PolymorphicLookupService.updateLookup(client, table, current.logicalName, { ...patch, solution });
                    await finish([table], `${current.logicalName} updated`);
                  });
                }}
              />
            ) : (
              <EmptyState title="Select a lookup column" message="Or create a new multi-table lookup for this table." />
            )}
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}

// ---------------------------------------------------------------- detail

function LookupDetail({ table, lookup, prefix, targetOptions, listId, busy, labelOf, onRemove, onDelete, onAdd, onSave }: {
  table: string;
  lookup: LookupColumn;
  prefix: string;
  targetOptions: { name: string; label: string }[];
  listId: string;
  busy: boolean;
  labelOf: (n: string) => string;
  onRemove: (t: LookupColumn['targets'][number]) => void;
  onDelete: () => void;
  onAdd: (t: { entity: string; relationshipSchemaName: string; cascadeDelete: CascadeDelete }) => Promise<boolean>;
  onSave: (p: { displayName: string; description: string; requiredLevel: string }) => void;
}) {
  const [entity, setEntity] = React.useState('');
  const [relRest, setRelRest] = React.useState('');
  const relName = prefix && relRest ? `${prefix}_${relRest}` : '';
  const [relTouched, setRelTouched] = React.useState(false);
  const [del, setDel] = React.useState<CascadeDelete>('RemoveLink');
  const [editing, setEditing] = React.useState(false);
  const [form, setForm] = React.useState({ displayName: lookup.displayName, description: lookup.description, requiredLevel: lookup.requiredLevel });
  const taken = new Set(lookup.targets.map((t) => t.schemaName.toLowerCase()));
  React.useEffect(() => {
    if (!relTouched) setRelRest(entity ? suggestRelationshipName(prefix, table, entity, lookup.schemaName, taken).slice(prefix.length + 1) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, prefix, relTouched]);
  const entityValid = targetOptions.some((o) => o.name === entity);

  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-start gap-3 p-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{lookup.displayName}</div>
          <LogicalNameBadge name={lookup.logicalName} />
          <div className="mt-1 flex flex-wrap gap-1">
            <Badge variant="outline">{lookup.attributeType}</Badge>
            <Badge variant="outline">{lookup.isCustom ? 'Custom' : 'System'}</Badge>
            {lookup.isManaged && <Badge variant="outline">Managed</Badge>}
            <Badge variant="outline">Required: {lookup.requiredLevel}</Badge>
            {lookup.isPolymorphic && <Badge variant="cyan">Multi-table</Badge>}
          </div>
          {lookup.description && <p className="mt-1 text-xs text-muted-foreground">{lookup.description}</p>}
        </div>
        {lookup.editable && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setEditing((v) => !v)}><Pencil /> Edit</Button>
            <Button size="sm" variant="destructive" disabled={busy || lookup.targets.some((t) => t.isManaged)} onClick={onDelete}><Trash2 /> Delete column</Button>
          </div>
        )}
      </Card>
      {!lookup.editable && <Notice tone="info">{lookup.reason}</Notice>}

      {editing && lookup.editable && (
        <Card className="grid gap-2 p-3 md:grid-cols-3">
          <Field label="Display name"><Input value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></Field>
          <Field label="Required level">
            <Select value={form.requiredLevel} onChange={(e) => setForm({ ...form, requiredLevel: e.target.value })}>
              <option value="None">Optional</option>
              <option value="Recommended">Business recommended</option>
              <option value="ApplicationRequired">Business required</option>
            </Select>
          </Field>
          <Field label="Description" className="md:col-span-3"><Textarea rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
          <div className="flex gap-2 md:col-span-3">
            <Button size="sm" disabled={busy || !form.displayName.trim()} onClick={() => onSave(form)}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </Card>
      )}

      <div>
        <div className="mb-1 text-xs font-medium text-muted-foreground">Referenced tables ({lookup.targets.length})</div>
        <DataTable
          dense
          rows={lookup.targets}
          rowKey={(t) => t.relationshipId}
          columns={[
            { key: 'referencedEntity', header: 'Table', render: (t) => <span>{labelOf(t.referencedEntity)} <code className="font-mono text-[12px] text-violet">{t.referencedEntity}</code></span> },
            { key: 'schemaName', header: 'Relationship', render: (t) => <code className="font-mono text-[12px]">{t.schemaName}</code> },
            { key: 'navigationProperty', header: 'Navigation property', render: (t) => <code className="font-mono text-[12px]">{t.navigationProperty}</code> },
            { key: 'cascadeDelete', header: 'On delete' },
            { key: 'flags', header: '', render: (t) => (t.isManaged ? <Badge variant="outline">Managed</Badge> : null) },
            {
              key: 'act',
              header: '',
              render: (t) => lookup.editable && (
                <Button size="xs" variant="ghost" disabled={busy || t.isManaged || lookup.targets.length <= 1} title={lookup.targets.length <= 1 ? 'Last table — delete the column instead' : t.isManaged ? 'Managed relationship' : 'Remove this table'} onClick={() => onRemove(t)}>
                  <X /> Remove
                </Button>
              ),
            },
          ]}
        />
      </div>

      {lookup.editable && (
        <Card className="space-y-2 p-3">
          <div className="text-xs font-medium text-muted-foreground">Add a table to this lookup</div>
          <div className="grid gap-2 md:grid-cols-[1fr_1fr_220px_auto] md:items-end">
            <Field label="Referenced table" error={entity && !entityValid ? 'Not a valid target (or already referenced).' : undefined}>
              <TargetInput id={listId} value={entity} onChange={setEntity} options={targetOptions} />
            </Field>
            <Field label="Relationship schema name" error={!prefix ? 'Choose a solution in the toolbar to get the prefix.' : relName && !validSchemaName(relName) ? 'Use letters, digits and underscores.' : undefined}><PrefixedInput label="Relationship schema name" prefix={prefix} rest={relRest} onChange={(v) => { setRelTouched(true); setRelRest(v); }} /></Field>
            <Field label="When the referenced row is deleted">
              <Select value={del} onChange={(e) => setDel(e.target.value as CascadeDelete)}>{CASCADE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>
            </Field>
            <Button
              disabled={busy || !entityValid || !validSchemaName(relName)}
              onClick={async () => {
                if (await onAdd({ entity, relationshipSchemaName: relName, cascadeDelete: del })) {
                  setEntity('');
                  setRelTouched(false);
                }
              }}
            >
              <Plus /> Add table
            </Button>
          </div>
          {!lookup.isPolymorphic && <Notice tone="info">Adding a second table turns this single-table lookup into a multi-table lookup. Code that binds values must then use the table-specific navigation property.</Notice>}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- create

function CreateLookupForm({ table, prefix, solution, targetOptions, existingAttributes, busy, onCancel, onCreate }: {
  table: string;
  prefix: string;
  solution: string;
  targetOptions: { name: string; label: string }[];
  existingAttributes: string[];
  busy: boolean;
  onCancel: () => void;
  onCreate: (def: NewLookupDefinition) => void;
}) {
  const [displayName, setDisplayName] = React.useState('');
  // Names are kept without the prefix, so they follow the solution even after they were edited.
  const [schemaRest, setSchemaRest] = React.useState('');
  const schemaName = `${prefix}_${schemaRest}`;
  const [schemaTouched, setSchemaTouched] = React.useState(false);
  const [description, setDescription] = React.useState('');
  const [requiredLevel, setRequiredLevel] = React.useState<'None' | 'Recommended' | 'ApplicationRequired'>('None');
  const [targets, setTargets] = React.useState<{ entity: string; rest: string; cascadeDelete: CascadeDelete; touched?: boolean }[]>([]);
  const [pick, setPick] = React.useState('');
  const pickId = React.useId();

  React.useEffect(() => {
    if (!schemaTouched) setSchemaRest(displayName.replace(/[^A-Za-z0-9]/g, ''));
  }, [displayName, schemaTouched]);
  React.useEffect(() => {
    setTargets((ts) => {
      const taken = new Set<string>();
      return ts.map((t) => {
        if (t.touched) {
          taken.add(`${prefix}_${t.rest}`.toLowerCase());
          return t;
        }
        const name = suggestRelationshipName(prefix, table, t.entity, schemaRest || 'lookup', taken);
        taken.add(name.toLowerCase());
        return { ...t, rest: name.slice(prefix.length + 1) };
      });
    });
  }, [schemaRest, prefix, table]);

  const def: NewLookupDefinition = { table, schemaName, displayName, description, requiredLevel, targets: targets.map((t) => ({ entity: t.entity, relationshipSchemaName: `${prefix}_${t.rest}`, cascadeDelete: t.cascadeDelete })), solution: solution || undefined };
  const issues = validateNewLookup(def, prefix, { attributes: existingAttributes, relationships: [] });
  const add = () => {
    if (!targetOptions.some((o) => o.name === pick) || targets.some((t) => t.entity === pick)) return;
    const taken = new Set(targets.map((t) => `${prefix}_${t.rest}`.toLowerCase()));
    setTargets([...targets, { entity: pick, rest: suggestRelationshipName(prefix, table, pick, schemaRest || 'lookup', taken).slice(prefix.length + 1), cascadeDelete: 'RemoveLink' }]);
    setPick('');
  };

  return (
    <div className="space-y-3">
      <h2 className="text-[15px] font-semibold">New multi-table lookup on <code className="text-violet">{table}</code></h2>
      <Card className="grid gap-2 p-3 md:grid-cols-2">
        <Field label="Display name"><Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} autoFocus /></Field>
        <Field label="Schema name" hint={prefix ? `Logical name: ${schemaName.toLowerCase()}` : undefined}><PrefixedInput label="Schema name" prefix={prefix} rest={schemaRest} onChange={(v) => { setSchemaTouched(true); setSchemaRest(v); }} /></Field>
        <Field label="Required level">
          <Select value={requiredLevel} onChange={(e) => setRequiredLevel(e.target.value as typeof requiredLevel)}>
            <option value="None">Optional</option>
            <option value="Recommended">Business recommended</option>
            <option value="ApplicationRequired">Business required</option>
          </Select>
        </Field>
        <Field label="Solution">{solution ? <code className="text-xs">{solution}</code> : <span className="text-xs text-muted-foreground">Choose one in the toolbar: it receives the column and gives the prefix</span>}</Field>
        <Field label="Description" className="md:col-span-2"><Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      </Card>
      <Card className="space-y-2 p-3">
        <div className="text-xs font-medium text-muted-foreground">Referenced tables ({targets.length})</div>
        <div className="flex gap-2">
          <div className="w-72"><TargetInput id={pickId} value={pick} onChange={setPick} options={targetOptions.filter((o) => !targets.some((t) => t.entity === o.name))} /></div>
          <Button size="sm" variant="outline" disabled={!targetOptions.some((o) => o.name === pick) || targets.some((t) => t.entity === pick)} onClick={add}><Plus /> Add</Button>
        </div>
        {targets.map((t, i) => (
          <div key={t.entity} className="grid items-center gap-2 md:grid-cols-[180px_1fr_260px_auto]">
            <code className="font-mono text-xs text-violet">{t.entity}</code>
            <PrefixedInput className="h-7 text-xs" label={`Relationship for ${t.entity}`} prefix={prefix} rest={t.rest} onChange={(rest) => setTargets(targets.map((x, j) => (j === i ? { ...x, rest, touched: true } : x)))} />
            <Select className="h-7 text-xs" aria-label={`Delete behaviour for ${t.entity}`} value={t.cascadeDelete} onChange={(e) => setTargets(targets.map((x, j) => (j === i ? { ...x, cascadeDelete: e.target.value as CascadeDelete } : x)))}>
              {CASCADE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
            <Button size="iconSm" variant="ghost" aria-label={`Remove ${t.entity}`} onClick={() => setTargets(targets.filter((_, j) => j !== i))}><X /></Button>
          </div>
        ))}
        {targets.length === 1 && <Notice tone="info">With one table this is an ordinary lookup; add more tables to make it multi-table.</Notice>}
      </Card>
      {issues.length > 0 && (displayName || targets.length > 0) && (
        <Notice tone="warning"><ul className="ml-4 list-disc text-xs">{issues.map((i, n) => <li key={n}>{i.message}</li>)}</ul></Notice>
      )}
      <div className="flex gap-2">
        <Button disabled={busy || issues.length > 0} onClick={() => onCreate(def)}><Plus /> Create lookup</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
