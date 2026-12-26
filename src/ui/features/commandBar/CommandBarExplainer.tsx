import * as React from 'react';
import { Check, ChevronRight, CircleHelp, PanelTop, RefreshCw, X } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { CommandBarService, explainModern, explainRibbon, markLive, summarize, valueColumns, type BarButton, type BarLocation, type LiveBar, type Verdict } from '../../../shared/services/CommandBarService';
import { matchesQuery } from '../../../shared/utils/search';
import { Badge, Button, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

type Filter = 'all' | 'missing' | 'shown';
const ICON: Record<Verdict, { icon: typeof Check; text: string; cls: string }> = {
  yes: { icon: Check, text: 'Met', cls: 'text-success' }, no: { icon: X, text: 'Not met', cls: 'text-destructive' }, unknown: { icon: CircleHelp, text: 'Not certain', cls: 'text-muted-foreground' },
};
const isShown = (b: BarButton) => b.live === 'shown' || b.live === 'disabled';
const isMissing = (b: BarButton) => (b.live ? b.live === 'missing' : b.verdict === 'no');

function ButtonRow({ b }: { b: BarButton }) {
  const [open, setOpen] = React.useState(false);
  const panel = React.useId();
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 px-3 py-2.5 text-left hover:bg-secondary">
        <ChevronRight className={cn('mt-0.5 size-4 shrink-0 text-muted-foreground', open && 'rotate-90')} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] font-medium">{b.group ? `${b.group} › ` : ''}{b.label}</span>
            {b.live === 'shown' && <Badge variant="success">shown</Badge>}
            {b.live === 'disabled' && <Badge variant="warning">greyed out</Badge>}
            {isMissing(b) && <Badge variant="secondary">{b.live ? 'not seen' : 'hidden'}</Badge>}
            {b.modern && <Badge variant="outline">modern</Badge>}
          </span>
          <span className="mt-0.5 block break-words text-xs text-muted-foreground">{summarize(b)}</span>
        </span>
      </button>
      {open && (
        <div id={panel} className="space-y-2 pb-3 pl-9 pr-3 text-xs">
          <div className="flex items-center gap-1"><code className="min-w-0 break-all font-mono text-violet">{b.id}</code><CopyButton value={b.id} label="button ID" /></div>
          {b.rules.length ? (
            <ul className="space-y-1.5">
              {b.rules.map((r) => {
                const v = ICON[r.verdict];
                return (
                  <li key={`${r.kind}:${r.id}`} className="flex gap-2">
                    <v.icon className={cn('mt-0.5 size-3.5 shrink-0', v.cls)} aria-hidden />
                    <span className="min-w-0 break-words"><span className="sr-only">{v.text}: </span>{r.text}<span className="block break-all text-muted-foreground">{r.kind === 'enable' ? 'Enable rule' : 'Display rule'} {r.id}</span></span>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-muted-foreground">No rules: it always shows.</p>}
          {b.action && <p><span className="text-muted-foreground">Runs </span><span className="break-all font-mono">{b.action}</span></p>}
          {b.command && <p className="break-all text-muted-foreground">Command {b.command}</p>}
        </div>
      )}
    </li>
  );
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
  const [filter, setFilter] = React.useState<Filter>('all');
  const tables = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const valid = !!tables.data?.some((t) => t.LogicalName === table);
  const onPage = !!ctx && ctx.entityName === table;

  const data = useAsync(client && valid ? async () => {
    const notes: string[] = [];
    const [xml, modern, user] = await Promise.all([
      CommandBarService.ribbonXml(client, table, at),
      CommandBarService.modern(client, table).catch(() => { notes.push('Modern commands could not be read, so only classic buttons are listed.'); return []; }),
      CommandBarService.userFacts(client, table, ctx?.userId, onPage && at === 'Form' ? ctx?.recordId : undefined),
    ]);
    const live = onPage ? await PageService.exec<LiveBar>('getCommandBar', [at === 'Form' ? valueColumns(xml) : []], { tabId: ctx!.tabId }).catch(() => null) : null;
    const all = [...explainRibbon(xml, { table, location: at, formType: live?.formType, values: live?.values, ...user }), ...explainModern(modern, at, ctx?.appId)];
    const buttons = markLive(all, live, table, at).sort((a, b) => Number(isShown(b)) - Number(isShown(a)) || a.label.localeCompare(b.label));
    if (!buttons.some((b) => b.live)) notes.push(`Open ${at === 'Form' ? 'a record' : 'a list'} of this table to see which buttons show now.`);
    return { buttons, notes };
  } : null, [client, table, at, valid, onPage, ctx?.tabId, ctx?.recordId]);

  if (!client) return <EmptyState title="No environment selected" />;
  const buttons = data.data?.buttons ?? [];
  const hits = buttons.filter((b) => (filter === 'all' || (filter === 'shown' ? isShown(b) : isMissing(b))) && matchesQuery(q, b.label, b.id, b.group, b.command, b.action, ...b.rules.map((r) => r.text)));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<PanelTop className="size-5" />} title="Explain Command Bar Buttons" subtitle="Which buttons show, and the rules that hide the others." />}
      <div className="space-y-2 border-b border-border px-3 pt-3">
        <div className="flex max-w-3xl gap-2">
          <div className="min-w-0 flex-1"><EntityPicker value={table} onChange={setTable} placeholder="Table" /></div>
          <Select aria-label="Command bar" className="w-32 shrink-0" value={at} onChange={(e) => setAt(e.target.value as BarLocation)}><option value="Form">Form</option><option value="HomepageGrid">Main list</option><option value="SubGrid">Sub-grid</option></Select>
          <Button size="iconSm" variant="ghost" title="Check again" aria-label="Check again" disabled={!valid} onClick={data.reload}><RefreshCw /></Button>
        </div>
        <SearchInput value={q} onChange={setQ} placeholder="Button, command or script" className="max-w-3xl" />
        <Tabs<Filter> panelId="command-bar" label="Buttons" className="overflow-x-auto border-0" value={filter} onChange={setFilter} items={[{ value: 'all', label: 'All', count: buttons.length }, { value: 'missing', label: 'Not shown', count: buttons.filter(isMissing).length }, { value: 'shown', label: 'Shown', count: buttons.filter(isShown).length }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('command-bar', filter)}>
        {tables.error ? <ErrorState error={tables.error} onRetry={tables.reload} /> : !table ? <EmptyState title="Pick a table" /> : tables.loading || (valid && data.loading) ? <LoadingState label="Reading the command bar…" />
          : !valid ? <EmptyState title="Table not found" message="Type or pick the logical name of a table." /> : data.error ? <ErrorState error={data.error} onRetry={data.reload} /> : (
            <>
              {data.data?.notes.map((n) => <Notice key={n} className="m-3">{n}</Notice>)}
              <div className="sr-only" role="status">{hits.length} buttons</div>
              <ul className="max-w-4xl divide-y divide-border">{hits.map((b) => <ButtonRow key={b.key} b={b} />)}</ul>
              {!hits.length && <EmptyState title="No button found" message={q ? 'A button removed by a “hide” customization is not in the definition at all, so it cannot be listed.' : undefined} />}
              {openTool && at === 'Form' && onPage && <p className="p-3 text-xs text-muted-foreground">Still not clear? <button type="button" className="text-primary hover:underline" onClick={() => openTool('debug-switches')}>Debug Switches</button> can add Microsoft’s Command Checker, which runs the scripts too.</p>}
            </>
          )}
      </div>
    </div>
  );
}
