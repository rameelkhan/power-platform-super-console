import * as React from 'react';
import { ArrowLeft, Check, Columns3, Copy, Download } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ColumnMetadataService } from '../../../shared/services/ColumnMetadataService';
import { ExportService } from '../../../shared/services/ExportService';
import type { AttributeMetadata } from '../../../shared/types/dataverse';
import { labelText, prettyJson } from '../../../shared/utils/format';
import { matchesQuery } from '../../../shared/utils/search';
import { Badge, Button, Checkbox } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { cn } from '../../lib/cn';
import { choiceToHtml, choiceToText, copyRich, factsToHtml, factsToText } from '../optionSets/choiceTableCopy';

const LIMIT = 300;
const typeOf = (a: AttributeMetadata) => a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType;

/** One copyable part of a column: what goes into Word or Excel, and the same as plain text. */
interface Part { html: string; text: string }

function CopyPart({ parts, name, showText }: { parts: Part[]; name: string; showText?: string }) {
  const [done, setDone] = React.useState(false);
  const notify = useAppStore((s) => s.notify);
  const copy = async () => {
    try {
      await copyRich(parts.map((p) => p.html).join('<p></p>'), parts.map((p) => p.text).join('\r\n\r\n'));
      setDone(true);
      setTimeout(() => setDone(false), 1200);
      notify({ tone: 'success', title: `${name} copied` });
    } catch (e) {
      notify({ tone: 'error', title: 'Copy failed', message: (e as Error).message });
    }
  };
  return (
    <Button size={showText ? 'xs' : 'iconSm'} variant={showText ? 'outline' : 'ghost'} aria-label={showText ? undefined : `Copy ${name}`} title={`Copy ${name} as a table (Excel, Word, Outlook, Teams)`} onClick={() => void copy()}>
      {done ? <Check /> : <Copy />}{showText && (done ? 'Copied' : showText)}
    </Button>
  );
}

function Detail({ table, column, onBack, openTool }: { table: string; column: string; onBack?: () => void; openTool?: FeatureProps['openTool'] }) {
  const client = useClient();
  const d = useAsync(client ? () => ColumnMetadataService.get(client, table, column) : null, [client, table, column]);
  const back = onBack && <Button size="xs" variant="ghost" onClick={onBack}><ArrowLeft /> All columns</Button>;
  if (d.error) return <div>{back}<ErrorState error={d.error} onRetry={d.reload} /></div>;
  if (!d.data || d.loading) return <div>{back}<LoadingState label="Reading the column…" /></div>;
  const { raw, choices, choicesMissing, groups } = d.data;
  const name = groups[0]?.facts.find((f) => f.label === 'Display name')?.value ?? column;
  const formula = typeof raw.FormulaDefinition === 'string' ? raw.FormulaDefinition : '';
  const partOf = (title: string, facts: { label: string; value: string }[]): Part => ({ html: factsToHtml(title, facts), text: factsToText(title, facts) });
  const choicePart: Part | null = choices && { html: choiceToHtml(choices, ''), text: choiceToText(choices, '') };
  const formulaPart: Part = partOf('Formula', [{ label: 'Definition', value: formula }]);
  const everything: Part[] = [
    ...groups.map((g, i) => partOf(i ? g.title : `${name} (${table}.${column})`, g.facts)),
    ...(choicePart ? [choicePart] : []),
    ...(formula ? [{ html: formulaPart.html, text: `Formula\r\n${formula}` }] : []),
  ];
  return (
    <article className="space-y-4 p-3" aria-label={`Column ${column}`}>
      {back}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-[15px] font-semibold">{name}</h2>
        <code className="font-mono text-xs text-violet">{column}</code><CopyButton value={column} label="logical name" />
        <span className="ml-auto flex flex-wrap gap-2">
          <CopyPart parts={everything} name={`all of ${column}`} showText="Copy all" />
          {openTool && <Button size="xs" variant="outline" onClick={() => openTool('table-automation', { entity: table })}>What uses this table</Button>}
        </span>
      </div>
      {groups.map((g) => (
        <section key={g.title} aria-label={g.title}>
          <div className="mb-1 flex items-center gap-1"><h3 className="text-xs font-medium text-muted-foreground">{g.title}</h3><CopyPart parts={[partOf(g.title, g.facts)]} name={g.title} /></div>
          <dl className="grid grid-cols-[minmax(110px,170px)_minmax(0,1fr)] rounded-md border border-border text-[13px]">
            {g.facts.map((f, i) => (
              <React.Fragment key={f.label}>
                <dt className={cn('px-3 py-1.5 text-muted-foreground', i > 0 && 'border-t border-border')}>{f.label}</dt>
                <dd className={cn('min-w-0 break-words px-3 py-1.5', i > 0 && 'border-t border-border')}>{f.value}{f.hint && <div className="text-xs text-muted-foreground">{f.hint}</div>}</dd>
              </React.Fragment>
            ))}
          </dl>
        </section>
      ))}
      {choicesMissing && <Notice tone="warning">The choices of this column could not be read, so they are not shown and not copied. Open the column again to retry.</Notice>}
      {choices && choicePart && (
        <section aria-label="Choices">
          <div className="mb-1 flex items-center gap-1"><h3 className="text-xs font-medium text-muted-foreground">Choices ({choices.options.length}){choices.isGlobal && choices.globalName ? `, global: ${choices.globalName}` : ''}</h3><CopyPart parts={[choicePart]} name="Choices" /></div>
          <ul className="max-h-72 divide-y divide-border overflow-auto rounded-md border border-border text-[13px]">
            {choices.options.map((o) => <li key={o.value} className="flex gap-3 px-3 py-1.5"><code className="w-24 shrink-0 font-mono text-xs leading-5 text-violet">{o.value}</code><span className="min-w-0 break-words">{o.label}</span></li>)}
          </ul>
        </section>
      )}
      {formula && (
        <section aria-label="Formula">
          <h3 className="mb-1 flex items-center gap-1 text-xs font-medium text-muted-foreground">Formula definition <CopyButton value={formula} label="formula" /></h3>
          <pre tabIndex={0} className="max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-border p-3 font-mono text-xs">{formula}</pre>
        </section>
      )}
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">All properties (JSON)</summary>
        <div className="mt-2 flex justify-end"><CopyButton value={prettyJson(raw)} label="JSON" showText size="sm" /></div>
        <pre tabIndex={0} className="mt-1 max-h-96 overflow-auto rounded-md border border-border p-3 font-mono text-xs">{prettyJson(raw)}</pre>
      </details>
    </article>
  );
}

/** Pick a table and a column, and read everything Dataverse knows about it. */
export default function ColumnMetadata({ params, compact, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const [table, setTable] = React.useState(params?.entity ?? (ctx?.origin === env?.id ? ctx?.entityName : undefined) ?? '');
  const [column, setColumn] = React.useState(params?.column ?? '');
  const [q, setQ] = React.useState('');
  const [logicalOnly, setLogicalOnly] = React.useState(true);
  const entities = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const valid = !!entities.data?.some((e) => e.LogicalName === table);
  const cols = useAsync(client && valid ? () => MetadataService.getAttributes(client, table) : null, [client, table, valid]);
  if (!client) return <EmptyState title="No environment selected" />;

  const found = valid && !cols.loading ? (cols.data ?? []).filter((a) => matchesQuery(q, a.LogicalName, labelText(a.DisplayName), a.SchemaName, typeOf(a), a.IsSecured ? 'secured' : '', a.IsCustomAttribute ? 'custom' : '')) : [];
  // Dataverse adds companions to lookups, choices and images (createdbyname, statecodename…): AttributeOf names the column they belong to.
  const rows = logicalOnly ? found.filter((a) => !a.AttributeOf) : found;
  const hidden = found.length - rows.length;
  const exportCsv = () => ExportService.csv(`${table}-columns`, rows.map((a) => ({
    'Display name': labelText(a.DisplayName), 'Logical name': a.LogicalName, 'Schema name': a.SchemaName, Type: typeOf(a), Required: a.RequiredLevel?.Value ?? '', 'Maximum length': a.MaxLength ?? '', 'Looks up': a.Targets?.join(', ') ?? '',
    Custom: a.IsCustomAttribute ? 'yes' : 'no', Secured: a.IsSecured ? 'yes' : 'no', Auditing: a.IsAuditEnabled?.Value ? 'on' : 'off', Description: labelText(a.Description),
  })));

  const list = (
    <div className="flex min-h-0 flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <EntityPicker value={table} onChange={(v) => { setTable(v); setColumn(''); }} placeholder="Choose a table…" />
        <SearchInput value={q} onChange={setQ} placeholder="Name, type, “secured” or “custom”" autoFocus={!!compact && !!table} />
        <Checkbox checked={logicalOnly} onChange={setLogicalOnly} label={<span title="Hides the columns that Dataverse adds by itself, such as createdbyname for createdby. CSV exports what is listed.">Logical columns only</span>} />
        <div role="status" className="text-xs text-muted-foreground">{valid && cols.data && !cols.loading ? `${rows.length} columns${hidden ? `, ${hidden} hidden` : ''}` : ''}</div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {entities.error ? <ErrorState error={entities.error} onRetry={entities.reload} /> : cols.error ? <ErrorState error={cols.error} onRetry={cols.reload} />
          : !table ? <EmptyState title="Pick a table" /> : entities.loading || cols.loading ? <LoadingState label="Reading the columns…" />
            : !valid ? <EmptyState title="Table not found" message="Type or pick the logical name of a table." /> : (
              <ul className="divide-y divide-border">
                {rows.slice(0, LIMIT).map((a) => (
                  <li key={a.LogicalName}>
                    <button type="button" aria-current={a.LogicalName === column || undefined} onClick={() => setColumn(a.LogicalName)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-secondary', a.LogicalName === column && 'bg-secondary')}>
                      <span className="min-w-0 flex-1"><span className="block truncate text-[13px]">{labelText(a.DisplayName) || a.LogicalName}</span><code className="block truncate font-mono text-xs text-muted-foreground">{a.LogicalName}</code></span>
                      {a.IsSecured && <Badge variant="warning">secured</Badge>}
                      <Badge variant="outline">{typeOf(a)}</Badge>
                    </button>
                  </li>
                ))}
              </ul>
            )}
        {rows.length > LIMIT && <p className="p-3 text-center text-xs text-muted-foreground">First {LIMIT} of {rows.length}. Type more to narrow the list.</p>}
      </div>
    </div>
  );
  if (compact) return column ? <Detail table={table} column={column} onBack={() => setColumn('')} openTool={openTool} /> : list;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Columns3 className="size-5" />} title="Column Metadata" subtitle="Everything Dataverse knows about a column." actions={<Button size="sm" variant="outline" disabled={!rows.length} onClick={exportCsv}><Download /> CSV</Button>} />
      <div className="grid min-h-0 flex-1 grid-cols-[340px_minmax(0,1fr)] [&>div:first-child]:border-r [&>div:first-child]:border-border">
        {list}
        <div className="min-h-0 overflow-auto"><div className="max-w-3xl">{column && valid ? <Detail table={table} column={column} openTool={openTool} /> : <EmptyState title="Pick a column" message="Its type, limits, choices, security and origin appear here." />}</div></div>
      </div>
    </div>
  );
}
