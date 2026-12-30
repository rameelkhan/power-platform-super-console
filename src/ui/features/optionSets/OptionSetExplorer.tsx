import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { Check, ClipboardCopy, Download, ListTree, Pencil } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { ChoiceService, type ChoiceSet } from '../../../shared/services/ChoiceService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ExportService } from '../../../shared/services/ExportService';
import { languageName } from '../../../shared/utils/format';
import { Badge, Button, Card, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { Capped, CopyButton, EmptyState, ErrorState, LoadingState, LogicalNameBadge, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { cn } from '../../lib/cn';
import { useAppStore } from '../../state/appStore';
import { choiceColumns, copyChoices, optionLabel } from './choiceTableCopy';
import { ChoiceEditor } from './ChoiceEditor';

/** Copy button with a short "Copied" confirmation. */
function CopyTablesButton({ sets, lang, label = 'Copy', size = 'xs' }: { sets: ChoiceSet[]; lang: number | ''; label?: string; size?: 'xs' | 'sm' }) {
  const [done, setDone] = React.useState(false);
  const notify = useAppStore((s) => s.notify);
  return (
    <Button
      size={size}
      variant="outline"
      disabled={!sets.length}
      title="Copy as a table (pastes into Excel, Word, Outlook, Teams)"
      onClick={async () => {
        try {
          await copyChoices(sets, lang);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        } catch (e) {
          notify({ tone: 'error', title: 'Copy failed', message: (e as Error).message });
        }
      }}
    >
      {done ? <Check /> : <ClipboardCopy />} {done ? 'Copied' : label}
    </Button>
  );
}

/** Opens the editor; says why when the choice cannot be changed. */
function EditButton({ c, blocked, onEdit }: { c: ChoiceSet; blocked?: string; onEdit: (c: ChoiceSet) => void }) {
  const reason = blocked ?? c.locked;
  return <Button size="xs" variant="outline" disabled={!!reason} title={reason ?? 'Add, change, reorder or remove options'} aria-label={`Edit options of ${c.displayName || c.name}`} onClick={() => onEdit(c)}><Pencil /> Edit options</Button>;
}

/** One choice rendered as a compact, copyable table (SideKick-style). */
function ChoiceTable({ c, lang, blocked, onEdit }: { c: ChoiceSet; lang: number | ''; blocked?: string; onEdit: (c: ChoiceSet) => void }) {
  const cols = choiceColumns(c);
  return (
    <Card className="overflow-hidden">
      <div className="flex items-start gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[14px] font-semibold">{c.displayName || c.name}</span>
            <Badge variant="outline">{c.kind}</Badge>
            {c.isGlobal && <Badge variant="cyan">global{c.globalName ? `: ${c.globalName}` : ''}</Badge>}
            <span className="text-[12px] text-muted-foreground">{c.options.length} options</span>
          </div>
          <div className="text-[12px] text-muted-foreground">
            Column: <code className="font-mono text-violet">{c.attribute ?? c.name}</code>
          </div>
        </div>
        <EditButton c={c} blocked={blocked} onEdit={onEdit} />
        <CopyTablesButton sets={[c]} lang={lang} />
      </div>
      <table className="w-full text-[13px]">
        <thead className="bg-secondary/40 text-left text-xs text-muted-foreground">
          <tr>{cols.map((k) => <th scope="col" key={k.key} className={cn('px-3 py-1 font-medium', (k.key === 'value' || k.key === 'state') && 'text-right')}>{k.title}</th>)}</tr>
        </thead>
        <tbody>
          {c.options.map((o) => (
            <tr key={o.value} className="border-t border-border/50 hover:bg-secondary/30">
              {cols.map((k) => (
                <td key={k.key} className={cn('px-3 py-1', (k.key === 'value' || k.key === 'state') && 'text-right font-mono', k.key === 'value' && 'text-cyan', k.key === 'description' && 'text-xs text-muted-foreground')}>
                  {k.key === 'label' ? (
                    <>{o.color && <span className="mr-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: o.color }} />}{optionLabel(o, lang) || <i className="text-muted-foreground">missing</i>}</>
                  ) : k.key === 'value' ? (
                    <span className="inline-flex items-center justify-end">{o.value}<CopyButton value={String(o.value)} label="value" /></span>
                  ) : k.key === 'state' ? o.state : o.description}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

export default function OptionSetExplorer({ params, compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const readOnly = useAppStore((s) => s.settings.readOnlyMode) || !!env?.readOnly;
  const ctx = useAppStore((s) => s.pageContext);
  const initialEntity = params?.entity ?? ctx?.entityName ?? '';
  const [tab, setTab] = React.useState<'global' | 'local'>(initialEntity || compact ? 'local' : 'global');
  const [entity, setEntity] = React.useState(initialEntity);
  const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState<ChoiceSet | null>(null);
  const [editing, setEditing] = React.useState<ChoiceSet | null>(null);
  const [lang, setLang] = React.useState<number | ''>('');
  const globals = useAsync(client && tab === 'global' ? () => ChoiceService.listGlobal(client) : null, [client, tab]);
  const locals = useAsync(client && tab === 'local' && entity ? () => ChoiceService.listForEntity(client, entity) : null, [client, tab, entity]);
  const langs = useAsync(client ? () => MetadataService.languages(client) : null, [client]);
  // An editor of another environment must not stay open.
  React.useEffect(() => { setEditing(null); setSel(null); }, [client]);
  if (!client) return <EmptyState title="No environment selected" />;

  const src = tab === 'global' ? globals : locals;
  const t = q.trim().toLowerCase();
  const sets = (src.data ?? [])
    .filter((c) => !t || matchesQuery(t, c.name, c.displayName, c.attribute) || c.options.some((o) => o.label.toLowerCase().includes(t) || String(o.value) === t))
    .sort((a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name));

  // Every enabled language must be known, or labels would be left out without notice.
  const blocked = readOnly ? 'Read-only mode is on.' : langs.error ? 'The enabled languages could not be read.' : !langs.data ? 'Reading the enabled languages…' : undefined;
  const states = (locals.data ?? []).find((c) => c.kind === 'State' && c.entity === editing?.entity)?.options.map((o) => ({ value: o.value, label: o.label })) ?? [];
  const onSaved = (now: ChoiceSet) => {
    const update = (c: ChoiceSet): ChoiceSet => (c.key === now.key ? now : now.isGlobal && c.isGlobal && c.globalName === now.globalName ? { ...c, options: now.options } : c);
    src.setData(src.data?.map(update));
    setSel((s) => s && update(s));
  };

  const exportRows = (list: ChoiceSet[]) =>
    list.flatMap((c) => c.options.map((o) => ({ label: o.label, value: o.value, entity: c.entity ?? '', attribute: c.attribute ?? '', choice: c.name, kind: c.kind, global: c.isGlobal, globalName: c.globalName ?? '', ...Object.fromEntries(Object.entries(o.labels).map(([k, v]) => [`label_${k}`, v])) })));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ListTree className="size-5" />} title="Option Set Explorer" subtitle="Global and local choices: values, labels in every language, and editing." actions={<div className="flex gap-2"><CopyTablesButton sets={tab === 'local' ? sets : sel ? [sel] : []} lang={lang} size="sm" label={tab === 'local' ? 'Copy all' : 'Copy table'} /><Button size="sm" variant="outline" disabled={!sets.length} onClick={() => ExportService.csv(`choices-${tab}${entity ? '-' + entity : ''}`, exportRows(sets))}><Download /> Export CSV</Button></div>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Tabs panelId="option-sets" value={tab} onChange={(v) => { setTab(v); setSel(null); }} className="border-0" items={[{ value: 'global', label: 'Global choices' }, { value: 'local', label: 'Table choices (local + bound)' }]} />
        {tab === 'local' && <div className="w-56"><EntityPicker value={entity} onChange={setEntity} /></div>}
        <SearchInput value={q} onChange={setQ} placeholder={tab === 'local' ? 'Search name, column, label or value' : 'Search name, label or value'} className="w-64" />
        <Select value={lang} onChange={(e) => setLang(e.target.value ? Number(e.target.value) : '')} className="w-44" aria-label="Label language">
          <option value="">User language</option>
          {(langs.data?.provisioned ?? []).map((l) => <option key={l} value={l}>{languageName(l)} ({l})</option>)}
        </Select>
      </div>
      <div className="contents" {...tabPanel('option-sets', tab)}>
      {tab === 'local' ? (
        <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
          {!entity ? <EmptyState title="Pick a table" message="Choose a table to see all of its choice columns (choices, multi-select, Yes/No, Status and Status Reason)." /> : src.loading ? <LoadingState /> : src.error ? <ErrorState error={src.error} onRetry={src.reload} /> : !sets.length ? <EmptyState title="No choices found" /> : <Capped items={sets} size={50}>{(c) => <ChoiceTable key={c.key} c={c} lang={lang} blocked={blocked} onEdit={setEditing} />}</Capped>}
        </div>
      ) : (
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr]">
        <div className="min-h-0 overflow-auto border-r border-border">
          {src.loading ? <LoadingState /> : src.error ? <ErrorState error={src.error} onRetry={src.reload} /> : !sets.length ? <EmptyState title="No choices found" /> : <Capped items={sets}>{(c) => (
            <button key={c.key} onClick={() => setSel(c)} className={cn('block w-full border-b border-border/50 px-3 py-1.5 text-left hover:bg-secondary/50', sel?.key === c.key && 'bg-primary/10')}>
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px]">{c.displayName}</span>
                <Badge variant="outline">{c.kind}</Badge>
                <span className="ml-auto text-[12px] text-muted-foreground">{c.options.length}</span>
              </div>
              <code className="font-mono text-[12px] text-violet">{c.name}</code>
            </button>
          )}</Capped>}
        </div>
        <div className="min-h-0 overflow-auto p-4">
          {!sel ? <EmptyState title="Select a choice" /> : (
            <div className="space-y-3">
              <Card className="space-y-1 p-3 text-[13px]">
                <div className="flex items-center gap-2 text-[15px] font-semibold">{sel.displayName}<span className="ml-auto flex gap-2"><EditButton c={sel} blocked={blocked} onEdit={setEditing} /><CopyTablesButton sets={[sel]} lang={lang} /></span></div>
                <div>Logical name: <LogicalNameBadge name={sel.name} /></div>
                {sel.entity && <div>Table / column: <code className="font-mono">{sel.entity}.{sel.attribute}</code></div>}
                {sel.globalName && <div>Global choice: <LogicalNameBadge name={sel.globalName} /></div>}
                {sel.metadataId && <div className="text-xs text-muted-foreground">MetadataId {sel.metadataId}</div>}
              </Card>
              <Card>
                <table className="w-full text-[13px]">
                  <thead className="text-left text-xs text-muted-foreground"><tr className="border-b border-border"><th scope="col" className="px-3 py-1.5">Value</th><th scope="col" className="px-2">Label</th>{(langs.data?.provisioned ?? []).length > 1 && <th scope="col" className="px-2">All languages</th>}<th scope="col" className="px-2">Description</th></tr></thead>
                  <tbody>
                    {sel.options.map((o) => (
                      <tr key={o.value} className="border-b border-border/50 align-top">
                        <td className="px-3 py-1.5"><span className="inline-flex items-center"><code className="font-mono text-cyan">{o.value}</code><CopyButton value={String(o.value)} label="value" /></span>{o.state !== undefined && <div className="text-[12px] text-muted-foreground">state {o.state}</div>}</td>
                        <td className="px-2 py-1.5">{o.color && <span className="mr-1 inline-block size-2.5 rounded-full" style={{ background: o.color }} />}{lang ? o.labels[lang] ?? <i className="text-muted-foreground">missing</i> : o.label}</td>
                        {(langs.data?.provisioned ?? []).length > 1 && <td className="px-2 py-1.5 text-xs">{Object.entries(o.labels).map(([k, v]) => <div key={k}><span className="text-muted-foreground">{k}:</span> {v}</div>)}</td>}
                        <td className="px-2 py-1.5 text-xs text-muted-foreground">{o.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </div>
          )}
        </div>
      </div>
      )}
      </div>
      {editing && langs.data && <ChoiceEditor key={editing.key} client={client} choice={editing} languages={langs.data} states={states} onClose={() => setEditing(null)} onSaved={onSaved} />}
    </div>
  );
}
