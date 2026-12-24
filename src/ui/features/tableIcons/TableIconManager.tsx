import * as React from 'react';
import { ImageOff, RefreshCw, Shapes } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { TableIconService, cleanSvg, svgDataUrl, validResourceName, type AssignResult, type IconTable, type SvgResource } from '../../../shared/services/TableIconService';
import { PolymorphicLookupService } from '../../../shared/services/PolymorphicLookupService';
import { readFileAsText } from '../../../shared/utils/browser';
import { Badge, Button, Checkbox, Field, Input, Select, Tabs } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable, type Column } from '../../components/DataTable';
import { Dialog, useConfirm } from '../../components/Dialog';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { cn } from '../../lib/cn';
import { GALLERY } from './iconGallery';

const PAGE = 60;

export default function TableIconManager(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Manager key={env.id} env={env} client={client} />;
}

/** Icons are black or use the text colour, so they need a light background in both themes. Shown as an image: an SVG cannot run scripts there. */
function Picture({ src, className }: { src?: string; className?: string }) {
  return <span className={cn('inline-flex size-7 items-center justify-center rounded border border-border bg-white', className)}>{src ? <img src={src} alt="" className="size-5 object-contain" /> : <ImageOff className="size-3.5 text-neutral-400" />}</span>;
}

function Manager({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const [search, setSearch] = React.useState('');
  const [standard, setStandard] = React.useState(false);
  const [missing, setMissing] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [solution, setSolution] = React.useState('');
  const [picking, setPicking] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [outcome, setOutcome] = React.useState<{ results: AssignResult[]; publishError?: string } | null>(null);
  const abort = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => abort.current?.abort(), []);

  const tables = useAsync(() => TableIconService.tables(client), [client]);
  const solutions = useAsync(() => PolymorphicLookupService.solutions(client), [client]);
  const pictures = useAsync(tables.data ? () => TableIconService.pictures(client, [...new Set(tables.data!.map((t) => t.icon).filter(Boolean))]) : null, [client, tables.data]);
  const text = search.trim().toLowerCase();
  const rows = (tables.data ?? []).filter((t) => (standard || t.custom) && (!missing || !t.icon) && (!text || [t.displayName, t.logicalName, t.icon].some((v) => v.toLowerCase().includes(text))));
  const chosen = (tables.data ?? []).filter((t) => selected.has(t.logicalName) && !t.locked);
  // “Select all” works on the rows shown; what a filter hides stays selected, and locked tables cannot be selected.
  const select = (next: Set<string>) => {
    const visible = new Set(rows.map((t) => t.logicalName));
    const locked = new Set(rows.filter((t) => t.locked).map((t) => t.logicalName));
    setSelected(new Set([...[...selected].filter((n) => !visible.has(n)), ...[...next].filter((n) => !locked.has(n))]));
  };

  const assign = useAction(async (getIcon: (() => Promise<SvgResource>) | null, label: string) => {
    const replaced = chosen.filter((t) => t.icon).length;
    const ok = await confirm({
      title: getIcon ? `Assign the icon to ${chosen.length} table(s)?` : `Remove the icon of ${chosen.length} table(s)?`, confirmLabel: getIcon ? 'Assign and publish' : 'Remove and publish',
      message: <>{env.name}: {chosen.slice(0, 8).map((t) => t.displayName).join(', ')}{chosen.length > 8 ? ` and ${chosen.length - 8} more` : ''}.{getIcon ? <> New icon: <b>{label}</b>.</> : null}{replaced ? ` ${replaced} of them have an icon now; that web resource is not deleted.` : ''} The tables are published, including other unpublished changes made to them.</>,
    });
    if (!ok) return;
    setPicking(false);
    const mine = new AbortController();
    abort.current = mine;
    setOutcome(null);
    try {
      setProgress('Preparing the icon…');
      const icon = getIcon ? await getIcon() : null;
      setOutcome(await TableIconService.assign(client, chosen, icon, { solution: solution || undefined, signal: mine.signal, onItem: (n, name) => setProgress(`${n + 1} of ${chosen.length}: ${name}`) }));
      setSelected(new Set());
      tables.reload();
    } finally { setProgress(''); }
  }, 'The icon was not assigned');

  const columns: Column<IconTable>[] = [
    { key: 'picture', header: 'Icon', sortable: false, render: (t) => <Picture src={pictures.data?.[t.icon]} /> },
    { key: 'name', header: 'Table', value: (t) => t.displayName, render: (t) => <div><div className="font-medium">{t.displayName}</div><div className="font-mono text-xs text-muted-foreground">{t.logicalName}</div></div> },
    { key: 'icon', header: 'Web resource', value: (t) => t.icon, render: (t) => (t.icon ? <span>{t.icon}{pictures.data && !pictures.data[t.icon] && <Badge variant="warning" className="ml-2">Not found as SVG</Badge>}</span> : <span className="text-muted-foreground">Default icon</span>) },
    { key: 'state', header: 'State', value: (t) => t.locked ?? (t.managed ? 'Managed' : 'Unmanaged'), render: (t) => (t.locked ? <span className="text-xs text-muted-foreground">{t.locked}</span> : t.managed ? 'Managed' : 'Unmanaged') },
  ];
  const failed = outcome?.results.filter((r) => !r.ok) ?? [];
  const done = (outcome?.results.length ?? 0) - failed.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Table Icon Manager" icon={<Shapes className="size-4" />} subtitle={`${env.name} · assign SVG icons to custom tables`}
        actions={<>
          <Button size="sm" variant="outline" disabled={tables.loading || assign.busy} onClick={tables.reload}><RefreshCw /> Refresh</Button>
          {progress ? <Button size="sm" variant="outline" onClick={() => abort.current?.abort()}>Cancel</Button> : <>
            <Button size="sm" variant="outline" disabled={assign.busy || !chosen.some((t) => t.icon)} onClick={() => void assign.run(null, '')}>Remove icon</Button>
            <Button size="sm" disabled={assign.busy || !chosen.length} onClick={() => setPicking(true)}>Choose icon ({chosen.length})</Button>
          </>}
        </>} />
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel/50 px-4 py-2 text-xs">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tables…" className="w-64" />
        <Checkbox checked={missing} onChange={setMissing} label="Only without an icon" />
        <Checkbox checked={standard} onChange={setStandard} label="Show standard tables" />
        <Select className="w-64" aria-label="Solution" value={solution} disabled={assign.busy} onChange={(e) => setSolution(e.target.value)}><option value="">Do not add to a solution</option>{solutions.data?.map((s) => <option key={s.uniqueName} value={s.uniqueName}>{s.friendlyName} ({s.prefix}_)</option>)}</Select>
        <span className="ml-auto text-muted-foreground" role="status">{progress}</span>
      </div>
      {!!done && !outcome?.publishError && <Notice tone="success" className="mx-4 mt-2">{done} table(s) changed and published. Reload open apps to see it.</Notice>}
      {outcome?.publishError && <Notice tone="warning" className="mx-4 mt-2" title={`${done} table(s) changed, but not published`}>{outcome.publishError} Publish them in the maker portal.</Notice>}
      {!!failed.length && <Notice tone="danger" className="mx-4 mt-2" title={`${failed.length} table(s) not changed`}>{failed.map((r) => <div key={r.table.logicalName}>{r.table.displayName}: {r.message}</div>)}</Notice>}
      <div className="min-h-0 flex-1 overflow-auto">
        {tables.error ? <ErrorState error={tables.error} onRetry={tables.reload} /> : !tables.data ? <LoadingState label="Reading tables…" /> : <DataTable rows={rows} columns={columns} rowKey={(t) => t.logicalName} selectable selected={selected} onSelectedChange={select} className="h-full" empty={<EmptyState title="No tables" message="Nothing matches the search and filters." />} />}
      </div>
      {picking && <IconPicker client={client} solution={solution} prefix={solutions.data?.find((s) => s.uniqueName === solution)?.prefix ?? 'new'} suggestion={chosen.length === 1 ? chosen[0].logicalName : ''} busy={assign.busy} onClose={() => setPicking(false)} onPick={(get, label) => void assign.run(get, label)} />}
      {dialog}
    </div>
  );
}

type Source = 'gallery' | 'file' | 'existing';

function IconPicker({ client, solution, prefix, suggestion, busy, onClose, onPick }: { client: DataverseClient; solution: string; prefix: string; suggestion: string; busy: boolean; onClose: () => void; onPick: (get: () => Promise<SvgResource>, label: string) => void }) {
  const [source, setSource] = React.useState<Source>('gallery');
  const [search, setSearch] = React.useState('');
  const [svg, setSvg] = React.useState('');
  const [name, setName] = React.useState('');
  const [picked, setPicked] = React.useState('');
  const [existing, setExisting] = React.useState<SvgResource | null>(null);
  const [limit, setLimit] = React.useState(PAGE);
  const text = search.trim().toLowerCase();
  const resources = useAsync(source === 'existing' ? () => TableIconService.resources(client) : null, [client, source]);
  const found = React.useMemo(() => (resources.data ?? []).filter((r) => !text || r.name.toLowerCase().includes(text) || r.displayName.toLowerCase().includes(text)), [resources.data, text]);
  const shown = found.slice(0, limit);
  const [pictures, setPictures] = React.useState<Record<string, string>>({});
  const wanted = shown.map((r) => r.name).filter((n) => !(n in pictures)).join('\n');
  React.useEffect(() => {
    if (!wanted) return;
    let live = true;
    const names = wanted.split('\n');
    // Waits for a pause in typing. A picture that cannot be read stays empty; the icon can still be chosen by name.
    const timer = setTimeout(() => {
      TableIconService.pictures(client, names).catch(() => ({}) as Record<string, string>).then((p) => { if (live) setPictures((m) => ({ ...m, ...Object.fromEntries(names.map((n) => [n, p[n] ?? ''])) })); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [client, wanted]);

  const use = (raw: string, label: string) => {
    setSvg(cleanSvg(raw)); setPicked(label);
    setName(`${prefix}_/icons/${(suggestion || label).replace(/[^A-Za-z0-9_-]+/g, '-')}.svg`);
  };
  const file = useAction(async (f?: File) => { setSvg(''); setPicked(''); if (f) use(await readFileAsText(f), f.name.replace(/\.svg$/i, '')); }, 'The file cannot be used');
  const change = (s: Source) => { setSource(s); setSvg(''); setPicked(''); setExisting(null); setSearch(''); };
  const ready = source === 'existing' ? !!existing : !!svg && validResourceName(name);
  const tile = (on: boolean) => cn('flex flex-col items-center gap-1 rounded-md border p-2 text-[11px] hover:bg-secondary', on ? 'border-primary bg-primary/10' : 'border-border');

  return (
    <Dialog open wide onOpenChange={(v) => { if (!v && !busy) onClose(); }} title="Choose an icon" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!ready || busy} onClick={() => (source === 'existing' ? onPick(async () => existing!, existing!.name) : onPick(() => TableIconService.createResource(client, { name, displayName: `Icon ${picked}`, svg, solution: solution || undefined }), name))}>Assign</Button></>}>
      <div className="space-y-3">
        <Tabs value={source} onChange={change} items={[{ value: 'gallery', label: 'Icon gallery' }, { value: 'file', label: 'Upload SVG' }, { value: 'existing', label: 'Existing web resource' }]} />
        {source === 'file' ? <Field label="SVG file"><Input type="file" accept=".svg,image/svg+xml" aria-label="SVG file" onChange={(e) => void file.run(e.target.files?.[0])} /></Field> : <SearchInput value={search} onChange={(v) => { setSearch(v); setLimit(PAGE); }} placeholder="Search icons…" />}
        {source === 'gallery' && (
          <div className="grid max-h-72 grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2 overflow-auto">
            {Object.entries(GALLERY).filter(([k]) => k.includes(text)).map(([key, Icon]) => (
              <button key={key} type="button" aria-label={key} aria-pressed={picked === key} className={tile(picked === key)} onClick={(e) => {
                const copy = e.currentTarget.querySelector('svg')!.cloneNode(true) as SVGElement;
                copy.removeAttribute('class');
                use(copy.outerHTML, key);
              }}><Icon className="size-6" />{key}</button>
            ))}
          </div>
        )}
        {source === 'existing' && (resources.error ? <ErrorState error={resources.error} onRetry={resources.reload} /> : !resources.data ? <LoadingState label="Reading web resources…" /> : !found.length ? <EmptyState title="No SVG web resources" message="Nothing matches the search." /> : (
          <div className="max-h-80 overflow-auto">
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
              {shown.map((r) => <button key={r.id} type="button" title={r.name} aria-pressed={existing?.id === r.id} className={tile(existing?.id === r.id)} onClick={() => setExisting(r)}><Picture src={pictures[r.name]} /><span className="w-full truncate text-center">{r.name}</span></button>)}
            </div>
            {found.length > limit && <div className="p-2 text-center"><Button size="xs" variant="outline" onClick={() => setLimit((l) => l + PAGE)}>Show more ({found.length - limit})</Button></div>}
          </div>
        ))}
        {source !== 'existing' && svg && (
          <div className="flex items-end gap-3">
            <Picture src={svgDataUrl(svg)} className="size-12" />
            <Field className="flex-1" label="Name of the new web resource" error={validResourceName(name) ? undefined : 'Start with a publisher prefix, for example new_/icons/case.svg'}><Input value={name} aria-label="Web resource name" onChange={(e) => setName(e.target.value)} /></Field>
          </div>
        )}
      </div>
    </Dialog>
  );
}
