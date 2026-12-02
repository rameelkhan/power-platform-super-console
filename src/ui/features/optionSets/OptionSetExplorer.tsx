import * as React from 'react';
import { Download, ListTree } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAsync, useClient } from '../../hooks/useEnv';
import { ChoiceService, type ChoiceSet } from '../../../shared/services/ChoiceService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ExportService } from '../../../shared/services/ExportService';
import { languageName } from '../../../shared/utils/format';
import { Badge, Button, Card, Select, Tabs } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, LogicalNameBadge, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

export default function OptionSetExplorer(_: FeatureProps) {
  const client = useClient();
  const [tab, setTab] = React.useState<'global' | 'local'>('global');
  const [entity, setEntity] = React.useState('');
  const [q, setQ] = React.useState('');
  const [sel, setSel] = React.useState<ChoiceSet | null>(null);
  const [lang, setLang] = React.useState<number | ''>('');
  const globals = useAsync(client && tab === 'global' ? () => ChoiceService.listGlobal(client) : null, [client, tab]);
  const locals = useAsync(client && tab === 'local' && entity ? () => ChoiceService.listForEntity(client, entity) : null, [client, tab, entity]);
  const langs = useAsync(client ? () => MetadataService.languages(client) : null, [client]);
  if (!client) return <EmptyState title="No environment selected" />;

  const src = tab === 'global' ? globals : locals;
  const t = q.trim().toLowerCase();
  const sets = (src.data ?? []).filter((c) => !t || c.name.toLowerCase().includes(t) || c.displayName.toLowerCase().includes(t) || c.options.some((o) => o.label.toLowerCase().includes(t) || String(o.value) === t));

  const exportRows = (list: ChoiceSet[]) =>
    list.flatMap((c) => c.options.map((o) => ({ choice: c.name, kind: c.kind, global: c.isGlobal, globalName: c.globalName ?? '', entity: c.entity ?? '', attribute: c.attribute ?? '', value: o.value, label: o.label, ...Object.fromEntries(Object.entries(o.labels).map(([k, v]) => [`label_${k}`, v])) })));

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<ListTree className="size-5" />} title="Option Set Explorer" subtitle="Global and local choices with integer values and localized labels." actions={<Button size="sm" variant="outline" disabled={!sets.length} onClick={() => ExportService.csv(`choices-${tab}${entity ? '-' + entity : ''}`, exportRows(sets))}><Download /> Export CSV</Button>} />
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Tabs value={tab} onChange={(v) => { setTab(v); setSel(null); }} className="border-0" items={[{ value: 'global', label: 'Global choices' }, { value: 'local', label: 'Table choices (local + bound)' }]} />
        {tab === 'local' && <div className="w-56"><EntityPicker value={entity} onChange={setEntity} /></div>}
        <SearchInput value={q} onChange={setQ} placeholder="Search name, label or value" className="w-64" />
        <Select value={lang} onChange={(e) => setLang(e.target.value ? Number(e.target.value) : '')} className="w-44" aria-label="Label language">
          <option value="">User language</option>
          {(langs.data?.provisioned ?? []).map((l) => <option key={l} value={l}>{languageName(l)} ({l})</option>)}
        </Select>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(280px,380px)_1fr]">
        <div className="min-h-0 overflow-auto border-r border-border">
          {src.loading ? <LoadingState /> : src.error ? <ErrorState error={src.error} onRetry={src.reload} /> : tab === 'local' && !entity ? <EmptyState title="Pick a table" /> : !sets.length ? <EmptyState title="No choices found" /> : sets.map((c) => (
            <button key={c.key} onClick={() => setSel(c)} className={cn('block w-full border-b border-border/50 px-3 py-1.5 text-left hover:bg-secondary/50', sel?.key === c.key && 'bg-primary/10')}>
              <div className="flex items-center gap-1.5">
                <span className="truncate text-[13px]">{c.displayName}</span>
                <Badge variant="outline">{c.kind}</Badge>
                {c.isGlobal && tab === 'local' && <Badge variant="cyan">global</Badge>}
                <span className="ml-auto text-[11px] text-muted-foreground">{c.options.length}</span>
              </div>
              <code className="font-mono text-[11px] text-violet">{c.name}</code>
            </button>
          ))}
        </div>
        <div className="min-h-0 overflow-auto p-4">
          {!sel ? <EmptyState title="Select a choice" /> : (
            <div className="space-y-3">
              <Card className="space-y-1 p-3 text-[13px]">
                <div className="flex items-center gap-2 text-[15px] font-semibold">{sel.displayName}</div>
                <div>Logical name: <LogicalNameBadge name={sel.name} /></div>
                {sel.entity && <div>Table / column: <code className="font-mono">{sel.entity}.{sel.attribute}</code></div>}
                {sel.globalName && <div>Global choice: <LogicalNameBadge name={sel.globalName} /></div>}
                {sel.metadataId && <div className="text-xs text-muted-foreground">MetadataId {sel.metadataId}</div>}
              </Card>
              <Card>
                <table className="w-full text-[13px]">
                  <thead className="text-left text-xs text-muted-foreground"><tr className="border-b border-border"><th className="px-3 py-1.5">Value</th><th className="px-2">Label</th>{(langs.data?.provisioned ?? []).length > 1 && <th className="px-2">All languages</th>}<th className="px-2">Description</th></tr></thead>
                  <tbody>
                    {sel.options.map((o) => (
                      <tr key={o.value} className="border-b border-border/50 align-top">
                        <td className="px-3 py-1.5"><span className="inline-flex items-center"><code className="font-mono text-cyan">{o.value}</code><CopyButton value={String(o.value)} label="value" /></span>{o.state !== undefined && <div className="text-[10px] text-muted-foreground">state {o.state}</div>}</td>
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
    </div>
  );
}
