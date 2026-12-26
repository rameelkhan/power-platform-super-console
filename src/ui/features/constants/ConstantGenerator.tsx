import * as React from 'react';
import { Braces, Download, FileArchive, Loader2, Play, Plus, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { CodeGenerationService, DEFAULT_GEN_OPTIONS, type GenOptions, type GenTable, type GenTarget, type GenerationResult, type JsStyle } from '../../../shared/services/codegen/CodeGenerationService';
import { SolutionMetadataService, loadGenTable, type SolutionInfo, type SolutionTable } from '../../../shared/services/codegen/GenMetadataLoader';
import type { NamingStyle } from '../../../shared/services/codegen/naming';
import { downloadBlob, downloadText, timestampForFile } from '../../../shared/utils/browser';
import { Badge, Button, Card, Checkbox, Input, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { useAsync } from '../../hooks/useEnv';
import { cn } from '../../lib/cn';

const NAMING: { v: NamingStyle; l: string }[] = [
  { v: 'pascal', l: 'PascalCase' }, { v: 'camel', l: 'camelCase' }, { v: 'upper-snake', l: 'UPPER_SNAKE_CASE' },
  { v: 'preserve-schema', l: 'Preserve schema name' }, { v: 'preserve-logical', l: 'Preserve logical name' },
];
const TARGETS: { v: GenTarget; l: string }[] = [
  { v: 'javascript', l: 'JavaScript' }, { v: 'csharp-plugin', l: 'C# (plug-ins & workflow activities)' },
];

export default function ConstantGenerator({ compact }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [source, setSource] = React.useState<'tables' | 'solution'>('tables');
  const [picked, setPicked] = React.useState<string[]>([]);
  const [draft, setDraft] = React.useState('');
  const [solutionId, setSolutionId] = React.useState('');
  const [solTables, setSolTables] = React.useState<SolutionTable[] | null>(null);
  const [solChosen, setSolChosen] = React.useState<Set<string>>(new Set());
  const [solLoading, setSolLoading] = React.useState(false);
  const [opts, setOpts] = React.useState<GenOptions>({ ...DEFAULT_GEN_OPTIONS });
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [result, setResult] = React.useState<GenerationResult | null>(null);
  const [active, setActive] = React.useState('');

  const solutions = useAsync<SolutionInfo[]>(client && source === 'solution' ? () => SolutionMetadataService.listUnmanaged(client) : null, [client, source]);
  const solution = solutions.data?.find((s) => s.id === solutionId);

  if (!client || !env) return <EmptyState title="No environment selected" message="Open a Dynamics 365 tab or add an environment first." />;

  const set = <K extends keyof GenOptions>(k: K, v: GenOptions[K]) => setOpts((o) => ({ ...o, [k]: v }));
  const setNaming = (k: keyof GenOptions['naming'], v: string) => setOpts((o) => ({ ...o, naming: { ...o.naming, [k]: v } }));
  const toggleTarget = (t: GenTarget, on: boolean) => set('targets', on ? [...opts.targets, t] : opts.targets.filter((x) => x !== t));

  const loadSolution = async (id: string) => {
    setSolutionId(id);
    setSolTables(null);
    if (!id) return;
    setSolLoading(true);
    try {
      const t = await SolutionMetadataService.tables(client, id);
      setSolTables(t);
      setSolChosen(new Set(t.filter((x) => x.membership === 'owned').map((x) => x.logicalName)));
    } catch (e) {
      setError(e);
    } finally {
      setSolLoading(false);
    }
  };

  const tableNames = source === 'tables' ? picked : Array.from(solChosen);

  const generate = async () => {
    setError(null);
    setResult(null);
    try {
      const tables: GenTable[] = [];
      for (let i = 0; i < tableNames.length; i++) {
        setBusy(`Reading metadata ${i + 1}/${tableNames.length}: ${tableNames[i]}…`);
        tables.push(await loadGenTable(client, tableNames[i]));
      }
      setBusy('Generating…');
      const r = CodeGenerationService.generate(tables, {
        ...opts,
        timestamp: new Date().toISOString(),
        source: source === 'solution' && solution ? { kind: 'solution', solutionUniqueName: solution.uniqueName, solutionVersion: solution.version, publisher: solution.publisher, environment: env.name } : { kind: 'tables', environment: env.name },
      });
      setResult(r);
      setActive(r.files.find((f) => f.target !== 'metadata')?.path ?? r.files[0]?.path ?? '');
      notify({ tone: r.warnings.length ? 'warning' : 'success', title: `Generated ${r.files.length} file(s) for ${tables.length} table(s)`, message: r.warnings.length ? `${r.warnings.length} warning(s) — see the summary.` : undefined });
    } catch (e) {
      setError(e);
    } finally {
      setBusy('');
    }
  };

  const activeFile = result?.files.find((f) => f.path === active);
  const folders = result ? Array.from(new Set(result.files.map((f) => f.path.split('/').slice(0, -1).join('/')))).sort() : [];

  const body = (
    <div className={cn('grid min-h-0 flex-1 gap-3 overflow-auto', compact ? 'p-2' : 'p-4 lg:grid-cols-[minmax(320px,400px)_1fr]')}>
      <div className="space-y-3">
        <Card className="space-y-2 p-3">
          <Tabs panelId="constants-source" value={source} onChange={(v) => { setSource(v as 'tables' | 'solution'); setResult(null); }} className="border-0" items={[{ value: 'tables', label: 'Tables' }, { value: 'solution', label: 'Solution' }]} />
          <div className="space-y-3" {...tabPanel('constants-source', source)}>
          {source === 'tables' ? (
            <>
              <div className="flex gap-1">
                <EntityPicker value={draft} onChange={setDraft} placeholder="Add table (logical name)…" className="flex-1" />
                <Button size="sm" variant="outline" disabled={!draft || picked.includes(draft)} onClick={() => { setPicked([...picked, draft]); setDraft(''); }}><Plus /> Add</Button>
              </div>
              <div className="flex flex-wrap gap-1">
                {picked.map((t) => <Badge key={t} variant="outline" className="gap-1 font-mono">{t}<button aria-label={`Remove ${t}`} onClick={() => setPicked(picked.filter((x) => x !== t))}><X className="size-3" /></button></Badge>)}
                {!picked.length && <span className="text-xs text-muted-foreground">No tables yet.</span>}
              </div>
            </>
          ) : (
            <>
              <Select value={solutionId} onChange={(e) => void loadSolution(e.target.value)} aria-label="Solution">
                <option value="">{solutions.loading ? 'Loading solutions…' : 'Choose an unmanaged solution…'}</option>
                {(solutions.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.friendlyName} ({s.uniqueName})</option>)}
              </Select>
              {solution && <div className="text-xs text-muted-foreground">Unique name <code className="font-mono">{solution.uniqueName}</code> · publisher {solution.publisher} · v{solution.version}</div>}
              {solLoading && <LoadingState label="Reading solution components…" />}
              {solTables && (
                <div className="max-h-64 space-y-0.5 overflow-auto rounded border border-border p-1.5">
                  <div className="flex gap-2 pb-1 text-xs">
                    <button className="text-primary hover:underline" onClick={() => setSolChosen(new Set(solTables.filter((t) => t.membership === 'owned').map((t) => t.logicalName)))}>Owned only</button>
                    <button className="text-primary hover:underline" onClick={() => setSolChosen(new Set(solTables.map((t) => t.logicalName)))}>All</button>
                    <button className="text-primary hover:underline" onClick={() => setSolChosen(new Set())}>None</button>
                    <span className="ml-auto text-muted-foreground">{solChosen.size}/{solTables.length}</span>
                  </div>
                  {solTables.map((t) => (
                    <div key={t.logicalName} title={SolutionMetadataService.behaviorNote(t.membership)}>
                      <Checkbox checked={solChosen.has(t.logicalName)} onChange={(v) => { const n = new Set(solChosen); if (v) n.add(t.logicalName); else n.delete(t.logicalName); setSolChosen(n); }}
                        label={<span><code className="font-mono">{t.logicalName}</code> {t.membership !== 'owned' && <Badge variant={t.membership === 'shell' ? 'warning' : 'secondary'}>{t.membership === 'shell' ? 'referenced only' : 'partial'}</Badge>}</span>} />
                    </div>
                  ))}
                  {!solTables.length && <span className="text-xs text-muted-foreground">This solution contains no tables.</span>}
                </div>
              )}
              {solTables?.some((t) => t.membership !== 'owned') && <Notice tone="info">“Referenced only” tables belong to another solution; they are unchecked by default. Membership comes from <code>solutioncomponent.rootcomponentbehavior</code>.</Notice>}
            </>
          )}
          </div>
        </Card>

        <Card className="space-y-2 p-3 text-[13px]">
          <div className="text-xs font-semibold text-muted-foreground">Output</div>
          <div className="flex flex-wrap gap-x-3">{TARGETS.map((t) => <Checkbox key={t.v} checked={opts.targets.includes(t.v)} onChange={(v) => toggleTarget(t.v, v)} label={t.l} />)}</div>
          {opts.targets.includes('javascript') && (
            <label className="flex items-center gap-2">JS style
              <Select value={opts.jsStyle} onChange={(e) => set('jsStyle', e.target.value as JsStyle)} className="w-44" aria-label="JavaScript style">
                <option value="object">Object constants</option><option value="es6">ES6 exports</option><option value="commonjs">CommonJS exports</option>
              </Select>
              <Checkbox checked={opts.freezeJs} onChange={(v) => set('freezeJs', v)} label="Object.freeze" />
            </label>
          )}
          {opts.targets.some((t) => t.startsWith('csharp')) && <label className="flex items-center gap-2">C# namespace <Input value={opts.namespace} onChange={(e) => set('namespace', e.target.value)} className="font-mono" aria-label="C# namespace" /></label>}
          <div className="grid grid-cols-2 gap-2">
            {(['entity', 'attribute', 'choice', 'option'] as const).map((k) => (
              <label key={k} className="space-y-0.5"><span className="text-xs capitalize text-muted-foreground">{k} names</span>
                <Select value={opts.naming[k]} onChange={(e) => setNaming(k, e.target.value)} aria-label={`${k} naming`}>{NAMING.map((n) => <option key={n.v} value={n.v}>{n.l}</option>)}</Select>
              </label>
            ))}
          </div>
          <label className="flex items-center gap-2">Prefix <Input value={opts.naming.prefix} onChange={(e) => setNaming('prefix', e.target.value)} className="w-32 font-mono" placeholder="e.g. Dv" aria-label="Name prefix" /></label>
          <p className="text-xs text-muted-foreground">One file per table and language (<code>accountConstant.js</code>, <code>accountConstant.cs</code>), always in English. Plug-ins and workflow activities share the same C# file.</p>
          <div className="flex flex-wrap gap-x-3">
            <Checkbox checked={opts.includeSystemAttributes} onChange={(v) => set('includeSystemAttributes', v)} label="System attributes" />
            <Checkbox checked={opts.includeChoices} onChange={(v) => set('includeChoices', v)} label="Choices, state & status" />
            <Checkbox checked={opts.includeRelationships} onChange={(v) => set('includeRelationships', v)} label="Relationships" />
          </div>
          <Button disabled={!!busy || !tableNames.length || !opts.targets.length} onClick={() => void generate()}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Generate for {tableNames.length} table(s)</Button>
          {busy && <div className="text-xs text-muted-foreground">{busy}</div>}
        </Card>
      </div>

      <div className="min-h-0 space-y-3">
        {error ? <ErrorState error={error} /> : null}
        {!result ? <EmptyState title="Nothing generated yet" message="Choose tables (or a solution), set the options and generate. Constants come from live metadata; no GUIDs are emitted." icon={<Braces className="size-8" />} /> : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px]"><b>{result.files.length}</b> files · {(result.summary.counts as any).attributes} attributes · {(result.summary.counts as any).options} choice options · {(result.summary.counts as any).relationships} relationships</span>
              <Button size="sm" className="ml-auto" onClick={() => downloadBlob(`dataverse-constants-${timestampForFile()}.zip`, new Blob([CodeGenerationService.toZip(result.files) as BlobPart], { type: 'application/zip' }))}><FileArchive /> Download ZIP</Button>
            </div>
            {result.warnings.length > 0 && (
              <Notice tone="warning" title={`${result.warnings.length} warning(s)`}>
                <ul className="max-h-32 list-disc overflow-auto pl-4 text-xs">{result.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
              </Notice>
            )}
            <div className="grid gap-3 md:grid-cols-[260px_1fr]">
              <Card className="max-h-[60vh] overflow-auto p-1.5 text-[12px]">
                {folders.map((f) => (
                  <div key={f}>
                    <div className="px-1 pt-1 font-semibold text-muted-foreground">{f}/</div>
                    {result.files.filter((x) => x.path.split('/').slice(0, -1).join('/') === f).map((x) => (
                      <button key={x.path} className={cn('block w-full truncate rounded px-2 py-0.5 text-left font-mono hover:bg-muted', active === x.path && 'bg-primary/10 text-primary')} onClick={() => setActive(x.path)}>{x.path.split('/').pop()}</button>
                    ))}
                  </div>
                ))}
              </Card>
              <Card className="min-w-0 overflow-hidden">
                <div className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-xs">
                  <code className="truncate font-mono">{activeFile?.path}</code>
                  <span className="ml-auto flex gap-1">
                    {activeFile && <CopyButton value={activeFile.content} label="generated code" size="xs" showText />}
                    {activeFile && <Button size="xs" variant="outline" onClick={() => downloadText(activeFile.path.split('/').pop()!, activeFile.content)}><Download /> File</Button>}
                  </span>
                </div>
                <pre className="max-h-[60vh] overflow-auto p-3 font-mono text-[12px] leading-relaxed" data-testid="code-preview">{activeFile?.content}</pre>
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Braces className="size-5" />} title="Dataverse Constant Generator" subtitle="Generate JavaScript and C# constants for tables, columns, choices, state/status and relationships — for tables or a whole solution." />
      {body}
    </div>
  );
}
