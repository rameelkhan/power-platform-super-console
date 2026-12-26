import * as React from 'react';
import { ChevronDown, ChevronRight, Download, Loader2, Network, Play } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { AutomationDiscoveryService, mergeSource, sourceError, SOURCE_IDS, SOURCE_LABEL, type AutomationDiscovery, type SourceId, type Sourced } from '../../../shared/services/automation/AutomationDiscoveryService';
import { DependencyIntelligenceService, buildDependencyGraph, buildTree, chainTo, exportDependencies, type DepGraph, type NodeType, type TreeNode } from '../../../shared/services/automation/DependencyIntelligenceService';
import { orderKeys } from '../../../shared/utils/csv';
import { ExportService } from '../../../shared/services/ExportService';
import { PlatformEnvironmentService } from '../../../shared/services/PlatformEnvironmentService';
import { componentLinks, environmentLinks, type ComponentLink, type LinkContext } from '../../../shared/services/automation/ComponentLinks';
import { downloadText, timestampForFile } from '../../../shared/utils/browser';
import { Badge, Button, Card, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LogicalNameBadge, Notice, PanelHeader, SearchInput, NameChips, StateBadge } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';
import { componentRows, OpenToolContext, AllComponentsView, FieldDependenciesView, GraphView, JsonView, KindChip, LinkButtons, ToneChip, refFromNode } from './AutomationViews';

type SectionId = 'all' | 'steps' | 'processes' | 'flows' | 'js' | 'apis' | 'relationships' | 'fields' | 'dependencies' | 'graph';

interface Row { key: string; cells: React.ReactNode[]; text: string; detail?: unknown; links?: ComponentLink[] }

/** Source errors are shown once, with a Retry button, by the section wrapper; kept so each section still marks its source. */
function SourceNotice({ s }: { s: Sourced<unknown> }) {
  void s;
  return null;
}

/** Each name is followed by its GUID, then the table. */
const EXPORT_ORDER = ['name', 'uniqueName', 'id', 'primaryEntity', 'triggerEntity', 'boundEntity', 'pluginType', 'pluginTypeId', 'assembly', 'assemblyId', 'form', 'formId', 'displayName', 'webResourceId'];

function DataSection({ headers, rows, search, empty, csvName, csvRows }: { headers: string[]; rows: Row[]; search: string; empty: string; csvName: string; csvRows?: Record<string, unknown>[] }) {
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [view, setView] = React.useState<'table' | 'json'>('table');
  const tableRef = React.useRef<HTMLTableElement>(null);
  const notify = useAppStore((st) => st.notify);
  const copy = (text: string, what: string) => navigator.clipboard.writeText(text).then(() => notify({ tone: 'success', title: `${what} copied` }), () => notify({ tone: 'error', title: 'Copy failed' }));
  const copyTable = () => {
    const lines = Array.from(tableRef.current?.querySelectorAll('tr') ?? []).map((tr) => Array.from(tr.querySelectorAll('th,td')).map((c) => (c as HTMLElement).innerText.replace(/\s+/g, ' ').trim()).join('\t'));
    void copy(lines.join('\n'), 'Table');
  };
  const t = search.trim().toLowerCase();
  const shown = t ? rows.filter((r) => r.text.toLowerCase().includes(t)) : rows;
  if (!rows.length) return <div className="p-4 text-[13px] text-muted-foreground">{empty}</div>;
  return (
    <div>
      <div className="flex items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
        {shown.length} of {rows.length}
        <span className="ml-2 flex rounded-md bg-secondary p-0.5"><Button size="xs" variant={view === 'table' ? 'default' : 'ghost'} onClick={() => setView('table')}>Table</Button><Button size="xs" variant={view === 'json' ? 'default' : 'ghost'} onClick={() => setView('json')}>JSON</Button></span>
        <Button size="xs" variant="outline" className="ml-auto" onClick={() => (view === 'table' ? copyTable() : void copy(JSON.stringify(shown.map((r) => r.detail), (k, v) => (k === 'text' ? undefined : v), 2), 'JSON'))}>Copy {view === 'table' ? 'table' : 'JSON'}</Button>
        {csvRows && <Button size="xs" variant="outline" onClick={() => ExportService.csv(csvName, csvRows.map((r) => orderKeys(r, EXPORT_ORDER)))}><Download /> CSV</Button>}
        {csvRows && <Button size="xs" variant="outline" onClick={() => ExportService.json(csvName, csvRows)}><Download /> JSON</Button>}
      </div>
      {view === 'json' ? <div className="px-2 pb-2"><JsonView value={shown.map((r) => r.detail)} /></div> : (
      <table ref={tableRef} className="w-full text-[12px]">
        <thead className="bg-panel text-left text-muted-foreground"><tr><th scope="col" className="w-6" />{headers.map((h) => <th scope="col" key={h} className="px-2 py-1 font-medium">{h}</th>)}<th scope="col" className="px-2 py-1 font-medium">Open in</th></tr></thead>
        <tbody>
          {shown.map((r) => {
            const isOpen = open.has(r.key);
            return (
              <React.Fragment key={r.key}>
                <tr className="border-t border-border/50 align-top hover:bg-muted/30">
                  <td><button aria-label={isOpen ? 'Collapse' : 'Expand'} className="p-1" onClick={() => { const n = new Set(open); if (isOpen) n.delete(r.key); else n.add(r.key); setOpen(n); }}>{isOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</button></td>
                  {r.cells.map((c, i) => <td key={i} className="px-2 py-1">{c}</td>)}
                  <td className="px-2 py-1"><LinkButtons links={r.links ?? []} /></td>
                </tr>
                {isOpen && <tr className="bg-muted/20"><td /><td colSpan={headers.length + 1} className="px-2 py-1"><pre className="max-h-64 overflow-auto font-mono text-[12px]">{JSON.stringify(r.detail ?? {}, (k, v) => (k === 'text' ? undefined : v), 2)}</pre></td></tr>}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>)}
    </div>
  );
}

const TYPE_LABEL: Record<NodeType, string> = { table: 'Table', step: 'Plug-in step', plugintype: 'Plug-in type', assembly: 'Assembly', process: 'Process', flow: 'Cloud flow', form: 'Form', webresource: 'Web resource', customapi: 'Custom API', component: 'Other component' };

function TreeRow({ t, depth, filter, graph, openTool, linkCtx }: { t: TreeNode; depth: number; filter: NodeType | ''; graph: DepGraph; openTool?: FeatureProps['openTool']; linkCtx?: LinkContext }) {
  const [open, setOpen] = React.useState(depth < 1);
  const kids = t.children.filter((c) => !filter || c.node.type === filter || c.children.some(function has(x: TreeNode): boolean { return x.node.type === filter || x.children.some(has); }));
  const e = t.via;
  return (
    <div>
      <div className="flex items-center gap-1.5 py-0.5 text-[12px]" style={{ paddingLeft: depth * 16 }}>
        <button className="w-4" aria-label={open ? 'Collapse node' : 'Expand node'} onClick={() => setOpen(!open)} disabled={!kids.length}>{kids.length ? (open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />) : null}</button>
        {e && <span className="text-[12px] text-muted-foreground">{e.relation} →</span>}
        <KindChip kind={t.node.type} />
        <span className={cn('font-medium', e?.confidence === 'inferred' && 'italic text-warning')}>{t.node.label}</span>
        {t.node.type === 'table' || t.node.type === 'webresource' ? <LogicalNameBadge name={t.node.label} copy /> : null}
        {t.node.detail && <span className="truncate text-muted-foreground">{t.node.detail}</span>}
        {e && <ToneChip value={e.confidence} />}
        {e && <Badge variant="secondary">{e.direct ? 'direct' : 'indirect'}</Badge>}
                {linkCtx && t.node.type !== 'component' && <LinkButtons links={componentLinks(linkCtx, refFromNode(t.node))} />}
        {e && !e.direct && <span className="hidden text-[12px] text-muted-foreground lg:inline" title="Relationship chain">{chainTo(graph, t.node.id).join(' → ')}</span>}
      </div>
      {open && kids.map((c, i) => <TreeRow key={c.node.id + i} t={c} depth={depth + 1} filter={filter} graph={graph} openTool={openTool} linkCtx={linkCtx} />)}
    </div>
  );
}

export default function TableAutomationExplorer({ params, compact, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const notify = useAppStore((s) => s.notify);
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [busy, setBusy] = React.useState('');
  const [error, setError] = React.useState<unknown>(null);
  const [d, setD] = React.useState<AutomationDiscovery | null>(null);
  const [status, setStatus] = React.useState<Partial<Record<SourceId, 'loading' | 'done' | 'error'>>>({});
  const [deps, setDeps] = React.useState<{ state: 'idle' | 'loading' | 'done' | 'error'; items?: { type: number; id: string }[]; error?: string }>({ state: 'idle' });
  const graph: DepGraph | null = React.useMemo(() => (d ? buildDependencyGraph(d, { dependencies: deps.state === 'done' ? deps.items : undefined }) : null), [d, deps]);
  const depError = deps.error;
  const [section, setSection] = React.useState<SectionId>('steps');
  const [search, setSearch] = React.useState('');
  const [typeFilter, setTypeFilter] = React.useState<NodeType | ''>('');
  // make.powerapps.com / make.powerautomate.com / admin links need the Power Platform environment GUID.
  const [detectedEnvId, setDetectedEnvId] = React.useState<string | undefined>(undefined);
  React.useEffect(() => {
    setDetectedEnvId(undefined);
    if (!client || !env || env.powerPlatformEnvironmentId) return;
    let live = true;
    PlatformEnvironmentService.detectId(client).then((id) => { if (live) setDetectedEnvId(id); }, () => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, env?.id, env?.powerPlatformEnvironmentId]);
  const linkCtx: LinkContext | undefined = env ? { origin: env.url, envId: env.powerPlatformEnvironmentId ?? detectedEnvId, appId: env.lastAppId } : undefined;

  const loadSource = React.useCallback(async (id: SourceId, force = false) => {
    if (!client || !d) return;
    if (!force && status[id]) return;
    setStatus((m) => ({ ...m, [id]: 'loading' }));
    try {
      const r = await AutomationDiscoveryService.load(client, d, id);
      setD((cur) => (cur && cur.entity === r.entity ? mergeSource(cur, r, id) : cur));
      setStatus((m) => ({ ...m, [id]: sourceError(r, id) ? 'error' : 'done' }));
    } catch (e) {
      setStatus((m) => ({ ...m, [id]: 'error' }));
      notify({ tone: 'error', title: `${SOURCE_LABEL[id]} could not be read`, message: (e as Error).message });
    }
  }, [client, d, status, notify]);

  const loadDeps = React.useCallback(async (force = false) => {
    if (!client || !d || (!force && deps.state !== 'idle')) return;
    setDeps({ state: 'loading' });
    const r = await DependencyIntelligenceService.loadDependencies(client, d.entity);
    setDeps(r.error ? { state: 'error', error: r.error } : { state: 'done', items: r.items });
  }, [client, d, deps.state]);

  const loadAll = async () => { for (const id of SOURCE_IDS) if (status[id] !== 'done' && status[id] !== 'loading') await loadSource(id, true); };

  // Opening a tab reads just the sources that tab needs.
  const NEEDS: Partial<Record<SectionId, SourceId[]>> = { steps: ['steps'], processes: ['processes'], flows: ['flows'], js: ['forms'], apis: ['customApis', 'processes'], relationships: ['relationships'] };
  React.useEffect(() => {
    if (!d) return;
    for (const id of NEEDS[section] ?? []) void loadSource(id);
    if (section === 'dependencies') void loadDeps();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, d?.entity]);

  if (!client || !env) return <EmptyState title="No environment selected" />;

  const explore = async () => {
    setError(null); setD(null); setStatus({}); setDeps({ state: 'idle' });
    try {
      setBusy('Reading table metadata…');
      const base = await AutomationDiscoveryService.start(client, entity);
      setD(base);
      setSection('all');
    } catch (e) { setError(e); } finally { setBusy(''); }
  };

  const L = (c: Parameters<typeof componentLinks>[1]): ComponentLink[] => componentLinks(linkCtx!, c);

  const cnt = (ids: SourceId[], n: () => number) => (ids.some((i) => status[i] === 'loading') ? '…' : ids.some((i) => status[i] === 'error') ? '!' : ids.every((i) => status[i] === 'done') ? String(n()) : '·');
  const sections: { id: SectionId; label: string; count: string }[] = d ? [
    { id: 'all', label: 'All components', count: SOURCE_IDS.every((i) => status[i] === 'done') ? String(componentRows(d).length) : `${SOURCE_IDS.filter((i) => status[i] === 'done').length}/${SOURCE_IDS.length}` },
    { id: 'steps', label: 'Plug-in steps', count: cnt(['steps'], () => d.steps.items.length) },
    { id: 'processes', label: 'Workflows & processes', count: cnt(['processes'], () => d.processes.items.length) },
    { id: 'flows', label: 'Power Automate flows', count: cnt(['flows'], () => d.flows.items.length) },
    { id: 'js', label: 'JavaScript / form events', count: cnt(['forms'], () => d.formHandlers.items.length) },
    { id: 'apis', label: 'Custom APIs / actions', count: cnt(['customApis', 'processes'], () => d.customApis.items.length + d.processes.items.filter((p) => p.categoryCode === 3).length) },
    { id: 'relationships', label: 'Relationships', count: cnt(['relationships'], () => d.relationships.items.length) },
    { id: 'fields', label: 'Field dependencies', count: '' },
    { id: 'dependencies', label: 'Dependencies', count: deps.state === 'loading' ? '…' : graph ? String(graph.edges.length) : '·' },
    { id: 'graph', label: 'Graph', count: graph ? String(graph.nodes.size) : '·' },
  ] : [];

  /** Shown on the combined tabs: which sources are in, which are not, and one click to load the rest. */
  const sourceBar = (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-border bg-muted/20 px-3 py-1.5 text-xs" data-testid="source-bar">
      <span className="text-muted-foreground">Loaded sources:</span>
      {SOURCE_IDS.map((id) => {
        const st = status[id];
        return (
          <button key={id} onClick={() => void loadSource(id, st === 'error' || !st)} disabled={st === 'loading' || st === 'done'} title={st === 'error' ? 'Failed — click to retry' : st === 'done' ? 'Loaded' : 'Click to load'} aria-label={`${SOURCE_LABEL[id]}: ${st ?? 'not loaded'}`}>
            <ToneChip value={st === 'done' ? 'Enabled' : st === 'error' ? 'failed' : st === 'loading' ? 'Asynchronous' : 'not loaded'} label={`${SOURCE_LABEL[id]}${st === 'loading' ? ' …' : st === 'done' ? ' ✓' : st === 'error' ? ' ✖' : ''}`} />
          </button>
        );
      })}
      <button onClick={() => void loadDeps(deps.state === 'error')} disabled={deps.state === 'loading' || deps.state === 'done'} aria-label={`Dataverse dependency records: ${deps.state}`}>
        <ToneChip value={deps.state === 'done' ? 'Enabled' : deps.state === 'error' ? 'failed' : deps.state === 'loading' ? 'Asynchronous' : 'not loaded'} label={`Dependency records${deps.state === 'loading' ? ' …' : deps.state === 'done' ? ' ✓' : deps.state === 'error' ? ' ✖' : ''}`} />
      </button>
      <Button size="xs" variant="outline" className="ml-auto" disabled={SOURCE_IDS.every((i) => status[i] === 'done') && deps.state === 'done'} onClick={() => { void loadAll(); void loadDeps(deps.state === 'error'); }}>Load all remaining</Button>
    </div>
  );

  const renderSection = () => {
    if (!d) return null;
    switch (section) {
      case 'all': return <AllComponentsView d={d} linkCtx={linkCtx} />;
      case 'fields': {
        const missing = (['steps', 'flows', 'forms', 'relationships'] as SourceId[]).filter((i) => status[i] !== 'done');
        return (<>
          {missing.length > 0 && <Notice tone="info" className="m-3" title="Some sources are not loaded yet">Results will not include {missing.map((i) => SOURCE_LABEL[i]).join(', ')} until they are loaded. <Button size="xs" variant="outline" className="ml-2" onClick={() => missing.forEach((i) => void loadSource(i, true))}>Load them</Button></Notice>}
          <FieldDependenciesView client={client} d={d} />
        </>);
      }
      case 'graph': return !graph ? <div className="p-4 text-sm text-muted-foreground">Building…</div> : <GraphView graph={graph} entity={d.entity} linkCtx={linkCtx} />;
      case 'steps': return (<><SourceNotice s={d.steps} /><DataSection search={search} csvName={`${d.entity}-plugin-steps`} csvRows={d.steps.items.map(({ images, ...s }) => ({ ...s, images: images.map((i) => `${i.name}:${i.type}`).join(';') }))} empty="No plug-in steps are registered on this table." headers={['Step', 'Message', 'Stage', 'Mode', 'Order', 'Filtering attributes', 'Plug-in type / assembly', 'State', 'Config']}
        rows={d.steps.items.map((s) => ({ key: s.id, text: JSON.stringify(s), detail: s, cells: [<span key="n" className="font-medium">{s.name}</span>, <span key="m">{s.message}{s.secondaryEntity ? ` → ${s.secondaryEntity}` : ''}</span>, s.stage, <ToneChip key="mo" value={s.mode} />, s.rank, <NameChips key="fa" names={s.filteringAttributes} empty="all" max={4} />, <span key="t" className="font-mono">{s.pluginType}<br /><span className="text-muted-foreground">{s.assembly}</span></span>, <StateBadge key="st" on={s.state === 'Enabled'} label={s.state} />, <span key="c" title="Values are never read" className="flex flex-wrap gap-1">{s.hasSecureConfig && <Badge variant="outline">Secure</Badge>}{s.hasUnsecureConfig && <Badge variant="outline">Unsecure</Badge>}{!!s.images.length && <Badge variant="outline">{s.images.length} {s.images.length === 1 ? 'image' : 'images'}</Badge>}</span>], links: [...L({ kind: 'step', id: s.id }), ...L({ kind: 'plugintype', id: s.pluginTypeId }), ...L({ kind: 'assembly', id: s.assemblyId })] }))} /></>);
      case 'processes': {
        const actions = d.processes.items.filter((p) => p.categoryCode === 3);
        return (<><SourceNotice s={d.processes} /><DataSection search={search} csvName={`${d.entity}-processes`} csvRows={d.processes.items.map((p) => ({ ...p, triggers: p.triggers.join('; ') }))} empty="No workflows or processes are bound to this table." headers={['Name', 'Category', 'Mode', 'State', 'Scope', 'Triggers', 'Owner']}
          rows={d.processes.items.map((p) => ({ key: p.id, text: JSON.stringify(p), detail: p, cells: [<span key="n" className="font-medium">{p.name}</span>, p.category, p.mode, <StateBadge key="s" on={p.state === 'Activated'} label={p.state} />, p.scope, p.triggers.join(', ') || '—', p.owner ?? '—'], links: L({ kind: 'process', id: p.id, category: p.categoryCode }) }))} />{actions.length > 0 && <div className="px-2 text-xs text-muted-foreground">{actions.length} custom action(s) bound to this table are included above (category Action).</div>}</>);
      }
      case 'flows': return (<><SourceNotice s={d.flows} /><Notice tone="info" className="m-2">{d.coverageNotes[1]}</Notice><DataSection search={search} csvName={`${d.entity}-flows`} csvRows={d.flows.items.map((f) => ({ ...f, filteringAttributes: f.filteringAttributes.join(';'), conditions: f.conditions.join(';'), actionEntities: f.actionEntities.join(';'), connectionReferences: f.connectionReferences.join(';') }))} empty="No solution-aware cloud flows reference this table." headers={['Flow', 'Relation', 'Trigger', 'State', 'Connection references', 'Modified']}
        rows={d.flows.items.map((f) => ({ key: f.id, text: JSON.stringify(f), detail: f, cells: [<span key="n" className="font-medium">{f.name}<div className="font-mono text-[12px] text-muted-foreground">{f.id}</div></span>, <span key="r"><Badge variant={f.confidence === 'confirmed' ? 'success' : 'warning'}>{f.confidence}</Badge> {f.relation}<div className="text-muted-foreground">{f.why}</div></span>, f.relation === 'trigger' ? <div key="tr" className="space-y-1"><div>{f.triggerMessage}</div>{!!f.filteringAttributes.length && <NameChips names={f.filteringAttributes} max={4} />}{!!f.conditions.length && <div className="text-muted-foreground">{f.conditions.length} {f.conditions.length === 1 ? 'condition' : 'conditions'}</div>}</div> : '—', <StateBadge key="s" on={f.state === 'On'} label={f.state} />, f.connectionReferences.join(', ') || '—', f.modifiedOn?.slice(0, 10) ?? '—'], links: L({ kind: 'flow', id: f.id }) }))} /></>);
      case 'js': return (<><SourceNotice s={d.formHandlers} /><div className="px-2 pt-1 text-xs font-semibold text-muted-foreground">Libraries ({d.formLibraries.items.length})</div><DataSection search={search} csvName={`${d.entity}-form-libraries`} empty="No JavaScript libraries are registered on forms of this table." headers={['Form', 'Library (web resource)', 'Display name']}
        rows={d.formLibraries.items.map((l, i) => ({ key: `${l.formId}${l.name}${i}`, text: `${l.form} ${l.name} ${l.displayName ?? ''}`, detail: l, cells: [l.form, <span key="n" className="inline-flex items-center gap-1"><LogicalNameBadge name={l.name} /></span>, l.displayName ?? '—'], links: L({ kind: 'webresource', id: l.webResourceId, name: l.name }) }))} />
        <div className="px-2 pt-2 text-xs font-semibold text-muted-foreground">Event handlers ({d.formHandlers.items.length})</div><DataSection search={search} csvName={`${d.entity}-form-handlers`} csvRows={d.formHandlers.items.map((h) => ({ ...h }))} empty="No event handlers." headers={['Form', 'Event', 'Handler', 'Library', 'Order', 'Enabled', 'Pass context']}
          rows={d.formHandlers.items.map((h, i) => ({ key: `${h.formId}${h.event}${h.functionName}${i}`, text: JSON.stringify(h), detail: h, cells: [h.form, <span key="e">{h.event}{h.attribute ? <> · <code className="font-mono">{h.attribute}</code></> : ''}</span>, <code key="f" className="font-mono">{h.functionName}</code>, h.library, h.order, <StateBadge key="d" on={h.enabled} />, h.passExecutionContext ? 'yes' : 'no'], links: L({ kind: 'handler', id: h.formId, entity: d.entity, name: h.library }) }))} /></>);
      case 'apis': return (<><SourceNotice s={d.customApis} /><DataSection search={search} csvName={`${d.entity}-custom-apis`} csvRows={d.customApis.items.map((a) => ({ uniqueName: a.uniqueName, id: a.id, boundEntity: a.boundEntity ?? '', binding: a.binding, relation: a.relation, isFunction: a.isFunction, pluginType: a.pluginType, request: a.requestParameters.map((p) => `${p.name}:${p.type}`).join(';'), response: a.responseProperties.map((p) => `${p.name}:${p.type}`).join(';') }))} empty="No Custom APIs are bound to, or take, this table." headers={['Unique name', 'Kind', 'Binding', 'Relation', 'Plug-in type', 'Request → Response']}
        rows={d.customApis.items.map((a) => ({ key: a.id, text: JSON.stringify(a), detail: a, cells: [<code key="u" className="font-mono">{a.uniqueName}</code>, a.isFunction ? 'Function' : 'Action', a.binding, a.relation === 'bound' ? 'bound to table' : 'uses table in a parameter', a.pluginType ?? '—', `${a.requestParameters.map((p) => `${p.name}: ${p.type}${p.entity ? `<${p.entity}>` : ''}`).join(', ') || '—'} → ${a.responseProperties.map((p) => `${p.name}: ${p.type}`).join(', ') || '—'}`], links: L({ kind: 'customapi', id: a.id }) }))} /><div className="px-2 py-1 text-xs text-muted-foreground">Custom process actions (workflow category “Action”) are listed under Workflows &amp; processes.</div></>);
      case 'relationships': return (<><SourceNotice s={d.relationships} /><DataSection search={search} csvName={`${d.entity}-relationships`} csvRows={d.relationships.items as unknown as Record<string, unknown>[]} empty="No relationships." headers={['Kind', 'Schema name', 'Related table', 'Column / intersect']}
        rows={d.relationships.items.map((r) => ({ key: r.kind + r.schemaName, text: JSON.stringify(r), detail: r, cells: [<Badge key="k" variant="outline">{r.kind}</Badge>, <LogicalNameBadge key="s" name={r.schemaName} />, <button key="t" className="text-primary hover:underline" onClick={() => { setEntity(r.relatedEntity); }}>{r.relatedEntity}</button>, r.attribute ?? r.intersect ?? '—'], links: L({ kind: 'relationship', entity: r.relatedEntity }) }))} /></>);
      case 'dependencies': return !graph ? <div className="p-4 text-sm text-muted-foreground">Building…</div> : (
        <div className="space-y-2 p-2">
          {depError && <Notice tone="warning" title="Dataverse dependency records unavailable">{depError} The tree below still shows relationships discovered from table metadata.</Notice>}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as NodeType | '')} className="w-44" aria-label="Component type filter"><option value="">All component types</option>{(Object.keys(TYPE_LABEL) as NodeType[]).filter((t) => t !== 'table').map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</Select>
            <span className="text-muted-foreground">{graph.nodes.size} nodes · {graph.edges.length} links · <b>confirmed</b> = read from metadata, <i className="text-warning">inferred</i> = text match</span>
            <Button size="xs" variant="outline" className="ml-auto" onClick={() => { const x = exportDependencies(graph); downloadText(`${d.entity}-dependencies-${timestampForFile()}.json`, JSON.stringify(x.json, null, 2), 'application/json'); }}><Download /> JSON</Button>
            <Button size="xs" variant="outline" onClick={() => { const x = exportDependencies(graph); downloadText(`${d.entity}-dependencies-${timestampForFile()}.csv`, x.csv, 'text/csv;charset=utf-8', true); }}><Download /> CSV</Button>
          </div>
          <Card className="overflow-auto p-2" data-testid="dep-tree"><TreeRow t={buildTree(graph)} depth={0} filter={typeFilter} graph={graph} openTool={openTool} linkCtx={linkCtx} /></Card>
          <ul className="list-disc pl-5 text-xs text-muted-foreground">{graph.notes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      );
    }
  };

  const content = () => {
    if (!d) return null;
    const needs = NEEDS[section] ?? [];
    const loading = needs.some((i) => status[i] === 'loading');
    const failed = needs.filter((i) => status[i] === 'error');
    if (loading || needs.some((i) => !status[i])) return <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Reading {needs.map((i) => SOURCE_LABEL[i]).join(' and ')}…</div>;
    return (
      <>
        {failed.map((i) => <Notice key={i} tone="warning" className="m-2" title={`${SOURCE_LABEL[i]} could not be read`}>{sourceError(d, i)} <Button size="xs" variant="outline" className="ml-2" onClick={() => void loadSource(i, true)}>Retry</Button></Notice>)}
        {renderSection()}
      </>
    );
  };

  const body = (
    <OpenToolContext.Provider value={openTool}>
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={cn('flex flex-wrap items-center gap-2 border-b border-border', compact ? 'p-2' : 'px-4 py-2')}>
        <div className="w-64"><EntityPicker value={entity} onChange={setEntity} placeholder="Table (logical name)…" /></div>
        <Button onClick={() => void explore()} disabled={!entity || !!busy}>{busy ? <Loader2 className="animate-spin" /> : <Play />} Explore</Button>
        {busy && <span className="text-xs text-muted-foreground">{busy}</span>}
        {d && <span className="ml-auto text-xs text-muted-foreground">{d.entityDisplay} · <code className="font-mono">{d.entity}</code> · id <code className="font-mono">{d.primaryId}</code> · name <code className="font-mono">{d.primaryName}</code></span>}
      </div>
      {error ? <div className="p-3"><ErrorState error={error} /></div> : null}
      {!d && !error && !busy && <EmptyState title="Choose a table" message="See the plug-ins, workflows, flows, form scripts, Custom APIs, relationships and dependencies that touch it." icon={<Network className="size-8" />} />}
      {d && (
        <>
          {linkCtx && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1 text-xs" data-testid="open-links">
              <span className="text-muted-foreground">Open:</span>
              <LinkButtons links={[...componentLinks(linkCtx, { kind: 'table', entity: d.entity }), ...environmentLinks(linkCtx).slice(1)]} />
              {!linkCtx.envId && <span className="text-muted-foreground">make.powerapps.com / make.powerautomate.com links need the Power Platform environment ID — set it in Environments.</span>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-1.5">
            {sections.map((s) => <Button key={s.id} size="xs" variant={section === s.id ? 'default' : 'outline'} onClick={() => setSection(s.id)}>{s.label} <span className="ml-1 opacity-70">{s.count}</span></Button>)}
            {!['dependencies', 'graph', 'fields', 'all'].includes(section) && <SearchInput value={search} onChange={setSearch} placeholder="Search this section" className="ml-auto w-56" />}
          </div>
          {['all', 'graph', 'dependencies', 'fields'].includes(section) && sourceBar}
          <div className="min-h-0 flex-1 overflow-auto" data-testid="explorer-body">{content()}</div>
          <div className="border-t border-border px-3 py-1 text-[12px] text-muted-foreground">{d.coverageNotes.join(' ')}</div>
        </>
      )}
    </div>
    </OpenToolContext.Provider>
  );
  void notify;
  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Network className="size-5" />} title="Table Automation Explorer" subtitle="Everything that runs against a table, and what depends on it — with confirmed and inferred links kept apart." />
      {body}
    </div>
  );
}
