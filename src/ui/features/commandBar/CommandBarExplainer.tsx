import * as React from 'react';
import { Check, ChevronRight, CircleHelp, Minus, PanelTop, RefreshCw, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { CommandBarService, explainModern, checksOf, explainRibbon, fromPage, markLive, summarize, valueColumns, type BarButton, type BarLocation, type Check as RuleCheck, type LiveBar, type Verdict } from '../../../shared/services/CommandBarService';
import { RequestTimeoutError } from '../../../shared/dataverse/errors';
import { matchesQuery } from '../../../shared/utils/search';
import { Badge, Button, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/TablePicker';
import { cn } from '../../lib/cn';

type Filter = 'all' | 'missing' | 'shown';
const ICON: Record<Verdict, { icon: typeof Check; text: string; cls: string }> = {
  yes: { icon: Check, text: 'Met', cls: 'text-success' }, no: { icon: X, text: 'Not met', cls: 'text-destructive' }, unknown: { icon: CircleHelp, text: 'Not certain', cls: 'text-muted-foreground' },
};
const isShown = (b: BarButton) => b.live === 'shown' || b.live === 'disabled';
const isMissing = (b: BarButton) => (b.live ? b.live === 'missing' : b.verdict === 'no');

const Named = ({ label, ids }: { label: string; ids: string[] }) => <div><dt className="text-muted-foreground">{label}</dt>{ids.map((id, i) => <dd key={i} className="break-all font-mono">{id}</dd>)}</div>;

/** One check on one line. `idle`: an alternative that is not needed, so it is not marked as a problem. */
function CheckLine({ c, idle }: { c: RuleCheck; idle?: boolean }) {
  if (c.any) return <Alternatives c={c} idle={idle} />;
  const v = ICON[c.verdict];
  const Icon = idle && c.verdict === 'no' ? Minus : v.icon;
  return (
    <div className="flex gap-2">
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', idle ? 'text-muted-foreground' : v.cls)} aria-hidden />
      <span className="min-w-0 break-words"><span className="sr-only">{v.text}: </span>{c.title}{c.detail && <span className="text-muted-foreground"> · {c.detail}</span>}</span>
    </div>
  );
}

/** "One is enough". Once one is met, the others are folded away. */
function Alternatives({ c, idle }: { c: RuleCheck; idle?: boolean }) {
  const all = c.any!;
  const met = all.filter((g) => g.every((x) => x.verdict === 'yes'));
  const first = met.length ? met : all;
  const rest = met.length ? all.filter((g) => !met.includes(g)) : [];
  const list = (groups: RuleCheck[][], unneeded?: boolean) => (
    <ul className="space-y-1.5">
      {groups.map((g, i) => (
        <li key={i} className="space-y-1">
          {i > 0 && <div className="flex items-center gap-2 text-muted-foreground"><span>or</span><span className="h-px flex-1 bg-border" aria-hidden /></div>}
          {g.map((x, j) => <CheckLine key={j} c={x} idle={unneeded} />)}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="space-y-1.5 rounded-md border border-border bg-panel px-2.5 py-2">
      <div className="text-muted-foreground">{met.length ? `One is enough: ${met.length} of ${all.length} met` : c.verdict === 'no' ? `One is enough: none of ${all.length} met` : `One is enough: ${all.length} alternatives`}</div>
      {list(first, idle)}
      {!!rest.length && <details><summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{rest.length} other {rest.length === 1 ? 'alternative' : 'alternatives'}, not needed</summary><div className="mt-1.5">{list(rest, true)}</div></details>}
    </div>
  );
}

function Checks({ b }: { b: BarButton }) {
  const by = checksOf(b);
  return (
    <>
      {(['no', 'unknown', 'yes'] as const).filter((v) => by[v].length).map((v) => (
        <section key={v} aria-label={ICON[v].text}>
          <h3 className={cn('mb-1.5 font-medium', v === 'no' && 'text-destructive')}>{ICON[v].text} <span className="font-normal text-muted-foreground">{by[v].length}</span></h3>
          <ul className="space-y-1.5">{by[v].map((c, i) => <li key={i}><CheckLine c={c} /></li>)}</ul>
        </section>
      ))}
    </>
  );
}

function ButtonRow({ b }: { b: BarButton }) {
  const [open, setOpen] = React.useState(false);
  const panel = React.useId();
  return (
    <li>
      <div className="flex items-start hover:bg-secondary">
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-start gap-2 py-2.5 pl-3 text-left">
        <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block break-all font-mono text-[13px] font-medium">{b.id}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span>{b.group ? `${b.group} › ` : ''}{b.label}</span>
            {b.live === 'shown' && <Badge variant="success">shown</Badge>}
            {b.live === 'disabled' && <Badge variant="warning">greyed out</Badge>}
            {isMissing(b) && <Badge variant="secondary">{b.live ? 'not seen' : 'hidden'}</Badge>}
            {b.modern && <Badge variant="outline">modern</Badge>}
          </span>
          <span className="mt-0.5 block break-words text-xs text-muted-foreground">{summarize(b)}</span>
        </span>
      </button>
      <span className="shrink-0 px-2 py-2"><CopyButton value={b.id} label="button name" /></span>
      </div>
      {open && (
        <div id={panel} className="space-y-3 pb-3 pl-9 pr-3 pt-1.5 text-xs">
          {b.rules.length ? <Checks b={b} /> : <p className="text-muted-foreground">{b.pending ? 'Its rules have not been read yet.' : 'No rules: it always shows.'}</p>}
          {b.action && <p><span className="text-muted-foreground">When selected, runs </span><span className="break-all font-mono">{b.action}</span></p>}
          {(b.command || !!b.rules.length) && (
            <details>
              <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Command and rule names</summary>
              <dl className="mt-1.5 space-y-1.5">
                {b.command && <Named label="Command" ids={[b.command]} />}
                {(['display', 'enable'] as const).map((k) => { const ids = b.rules.filter((r) => r.kind === k && !b.modern).map((r) => r.id); return ids.length ? <Named key={k} label={k === 'display' ? 'Display rules' : 'Enable rules'} ids={ids} /> : null; })}
              </dl>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

/** Seconds since it appeared, so a long read is visibly alive. The ticking is not announced. */
function Elapsed() {
  const [s, setS] = React.useState(0);
  React.useEffect(() => { const t0 = Date.now(); const t = setInterval(() => setS(Math.round((Date.now() - t0) / 1000)), 1000); return () => clearInterval(t); }, []);
  return <span aria-hidden className="tabular-nums">{s} s</span>;
}

/** Why is a command bar button missing? Lists the buttons of a table and checks their rules. Read-only. */
export default function CommandBarExplainer({ params, compact, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const page = useAppStore((s) => s.pageContext);
  const ctx = page?.isCrmPage && page.origin === env?.id ? page : null;
  const [table, setTable] = React.useState(params?.entity ?? ctx?.entityName ?? '');
  const [at, setAt] = React.useState<BarLocation>(ctx?.entityName && !ctx.recordId ? 'HomepageGrid' : 'Form');
  const [q, setQ] = React.useState('');
  const [picked, setFilter] = React.useState<Filter | null>(null);
  const tables = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const onPage = !!ctx && ctx.entityName === table;
  // The open page proves that its table exists; only another table waits for the list.
  const valid = onPage || !!tables.data?.some((t) => t.LogicalName === table);
  const recordId = onPage && at === 'Form' ? ctx?.recordId : undefined;
  const tabId = onPage ? ctx?.tabId : undefined;
  const fresh = React.useRef(false);

  // Each part arrives by itself: the page and the modern commands take a moment, the classic rules can take minutes.
  // Every answer carries its key, because useAsync keeps the previous one while the next is read.
  const key = `${client?.env.id}|${table}|${at}`;
  const pageKey = `${key}|${tabId}|${recordId}`;
  const ribbonRead = useAsync(client && valid ? async () => { const force = fresh.current; fresh.current = false; return { key, ...(await CommandBarService.ribbonXml(client, table, at, force)) }; } : null, [client, key, valid]);
  const ribbon = ribbonRead.data?.key === key ? ribbonRead.data : undefined;
  const columns = React.useMemo(() => (ribbon && at === 'Form' ? valueColumns(ribbon.xml) : []), [ribbon, at]);
  const liveRead = useAsync(client && valid && tabId !== undefined ? async () => ({ key: pageKey, bar: await PageService.exec<LiveBar>('getCommandBar', [columns], { tabId }).catch(() => null) }) : null, [client, pageKey, valid, columns.join()]);
  const live = liveRead.data?.key === pageKey ? liveRead.data.bar : null;
  const modernRead = useAsync(client && valid ? async () => ({ key: table, list: await CommandBarService.modern(client, table).catch(() => null) }) : null, [client, table, valid]);
  const modern = modernRead.data?.key === table ? modernRead.data.list : undefined;
  const factsRead = useAsync(client && valid ? async () => ({ key: pageKey, facts: await CommandBarService.userFacts(client, table, ctx?.userId, recordId) }) : null, [client, pageKey, valid, ctx?.userId]);
  const facts = factsRead.data?.key === pageKey ? factsRead.data.facts : undefined;

  const buttons = React.useMemo(() => {
    const known = [...(ribbon ? explainRibbon(ribbon.xml, { table, location: at, formType: live?.formType, values: live?.values, ...facts }) : []), ...explainModern(modern ?? [], at, ctx?.appId)];
    return [...markLive(known, live, table, at), ...(ribbon ? [] : fromPage(live, table, at, known))]
      .sort((a, b) => Number(isShown(b)) - Number(isShown(a)) || a.id.localeCompare(b.id));
  }, [ribbon, live, modern, facts, table, at, ctx?.appId]);
  const again = () => { fresh.current = true; ribbonRead.reload(); liveRead.reload(); modernRead.reload(); factsRead.reload(); };

  if (!client) return <EmptyState title="No environment selected" />;
  const waiting = ribbonRead.loading || (!ribbon && !ribbonRead.error);
  const quickDone = !modernRead.loading && !liveRead.loading;
  // Without an open page nothing is known to be shown, so the first tab would be empty.
  const filter: Filter = picked ?? (quickDone && !buttons.some((b) => b.live) ? 'all' : 'shown');
  const found = buttons.filter((b) => matchesQuery(q, b.label, b.id, b.group, b.command, b.action, ...b.rules.map((r) => r.text)));
  const hits = found.filter((b) => filter === 'all' || (filter === 'shown' ? isShown(b) : isMissing(b)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<PanelTop className="size-5" />} title="Command Bar Inspector" subtitle="Which buttons show, and the rules that hide the others." />}
      <div className="space-y-2 border-b border-border px-3 pt-3">
        <div className="flex max-w-3xl gap-2">
          <div className="min-w-0 flex-1"><EntityPicker value={table} onChange={setTable} placeholder="Choose a table…" /></div>
          <Select aria-label="Command bar" className="w-32 shrink-0" value={at} onChange={(e) => setAt(e.target.value as BarLocation)}><option value="Form">Form</option><option value="HomepageGrid">Main list</option><option value="SubGrid">Sub-grid</option></Select>
          <Button size="iconSm" variant="ghost" title="Check again" aria-label="Check again" disabled={!valid} onClick={again}><RefreshCw /></Button>
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Button, command or script" className="max-w-3xl" />
        <Tabs<Filter> panelId="command-bar" label="Buttons" className="overflow-x-auto border-0" value={filter} onChange={setFilter} items={[{ value: 'shown', label: 'Shown', count: buttons.filter(isShown).length }, { value: 'missing', label: 'Not shown', count: buttons.filter(isMissing).length }, { value: 'all', label: 'All', count: buttons.length }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('command-bar', filter)}>
        {tables.error && !valid ? <ErrorState error={tables.error} onRetry={tables.reload} /> : !table ? <EmptyState title="Pick a table" /> : !valid && tables.loading ? <LoadingState label="Reading the tables…" />
          : !valid ? <EmptyState title="Table not found" message="Type or pick the logical name of a table." /> : (
            <>
              {waiting ? (
                <Notice className="m-3">
                  <span role="status">{ribbon ? 'Reading the classic buttons and their rules again…' : 'Reading the classic buttons and their rules…'}</span> <Elapsed key={key} />
                  <span className="block">Dataverse prepares them for the whole table, which can take a minute or more. {buttons.length ? 'You can use the list below meanwhile.' : ''}</span>
                </Notice>
              ) : ribbonRead.error ? (
                <div className="m-3 space-y-2">
                  {ribbonRead.error instanceof RequestTimeoutError
                    ? <Notice tone="warning">Dataverse did not send the classic buttons and their rules within 3 minutes. {ribbon ? 'The list shows the previous answer.' : buttons.length ? 'The list shows what is known without them.' : ''} <Button size="xs" variant="outline" onClick={again}>Try again</Button></Notice>
                    : <ErrorState error={ribbonRead.error} onRetry={again} />}
                </div>
              ) : null}
              {modern === null && <Notice className="m-3">Modern commands could not be read, so only classic buttons are listed.</Notice>}
              {quickDone && !buttons.some((b) => b.live) && <Notice className="m-3">Open {at === 'Form' ? 'a record' : 'a list'} of this table to see which buttons show now.</Notice>}
              <div className="sr-only" role="status">{hits.length} buttons</div>
              <ul className="max-w-4xl divide-y divide-border">{hits.map((b) => <ButtonRow key={b.key} b={b} />)}</ul>
              {!hits.length && !!q && !!found.length && <p className="p-3 text-[13px]">Not in this tab. <Button size="xs" variant="outline" onClick={() => setFilter('all')}>Show {found.length} in All</Button></p>}
              {!hits.length && !(q && found.length) && !waiting && !ribbonRead.error && <EmptyState title="No button found" message={q ? 'A button removed by a “hide” customization is not in the definition at all, so it cannot be listed.' : undefined} />}
              {openTool && at === 'Form' && onPage && <p className="p-3 text-xs text-muted-foreground">Still not clear? <button type="button" className="text-primary hover:underline" onClick={() => openTool('debug-switches')}>Debug Switches</button> can add Microsoft’s Command Checker, which runs the scripts too.</p>}
            </>
          )}
      </div>
    </div>
  );
}
