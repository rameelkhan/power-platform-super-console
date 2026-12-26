import * as React from 'react';
import { Eye, LocateFixed, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { FindOnFormService, explainForm, type FoundField, type LiveForm, type Reason } from '../../../shared/services/FindOnFormService';
import { matchesQuery } from '../../../shared/utils/search';
import { Badge, Button, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, Notice, PanelHeader, SearchInput } from '../../components/common';

type Filter = 'all' | 'hidden' | 'locked' | 'missing';
const FROM: Record<Reason['from'], string> = { design: 'Form design', runtime: 'Script or rule', rule: 'Platform or security', unknown: 'Not certain' };
const LIMIT = 200;

function Reasons({ title, list }: { title: string; list: Reason[] }) {
  if (!list.length) return null;
  return (
    <div className="mt-1.5 text-xs">
      <span className="font-medium">{title}</span>
      <ul className="mt-0.5 space-y-0.5 text-muted-foreground">
        {list.map((r) => <li key={r.text}>{r.text} <span className="whitespace-nowrap text-foreground/80">[{FROM[r.from]}]</span></li>)}
      </ul>
    </div>
  );
}

/** Jump to a field of the open form, and learn why it is hidden or locked. */
export default function FindOnForm({ compact, openTool }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [q, setQ] = React.useState('');
  const [filter, setFilter] = React.useState<Filter>('all');
  const ready = !!(client && env && ctx?.isCrmPage && ctx.origin === env.id);
  const target = { tabId: ready ? ctx!.tabId : undefined, envUrl: env?.url };
  const data = useAsync(ready ? () => PageService.exec<LiveForm>('getFormMap', [], target) : null, [env?.id, ready, ctx?.tabId, ctx?.entityName, ctx?.recordId]);
  const live = data.data;
  // The fields can be used at once; the reasons follow when the definitions are read.
  const defs = useAsync(client && live && !live.error ? () => FindOnFormService.definitions(client, live) : null, [client, live]);
  const known = defs.loading ? undefined : defs.data;
  const fields = React.useMemo(() => (live && !live.error ? explainForm(live, known?.layout ?? null, known?.columns ?? []) : []), [live, known]);

  if (!ready) return <EmptyState title="No open form" message="Open a record of the selected environment, then come back." />;
  if (data.error) return <ErrorState error={data.error} onRetry={data.reload} />;
  if (!live) return <LoadingState label="Reading the form…" />;
  if (live.error) return <EmptyState title="No open form" message={live.error} action={<Button size="sm" variant="outline" onClick={data.reload}><RefreshCw /> Try again</Button>} />;

  const is: Record<Filter, (f: FoundField) => boolean> = { all: () => true, hidden: (f) => f.onForm && !f.visible, locked: (f) => f.locked, missing: (f) => !f.onForm };
  const hits = fields.filter((f) => is[filter](f) && (filter !== 'all' || f.onForm || q.trim()) && matchesQuery(q, f.label, f.column, f.control, f.where));

  const jump = async (f: FoundField, reveal: boolean) => {
    try {
      const r = await PageService.exec<{ ok: boolean; error?: string; revealed?: string[] }>('jumpToField', [f.control, reveal], target);
      if (!r.ok) notify({ tone: 'warning', title: f.label, message: r.error });
      else if (r.revealed?.length) { notify({ tone: 'info', title: `${f.label} is shown`, message: 'Only in this tab, until you reload it.' }); data.reload(); }
    } catch (e) {
      notifyError('Could not go to the field', e);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<LocateFixed className="size-5" />} title="Find on Form" subtitle="Jump to any field of the open form, and see why it is hidden or locked." />}
      <div className="space-y-2 border-b border-border px-3 pt-3">
        <div className="flex items-center gap-2">
          <SearchInput value={q} onChange={setQ} placeholder="Label or column name" autoFocus className="min-w-0 flex-1" />
          <Button size="iconSm" variant="ghost" title="Read the form again" aria-label="Read the form again" onClick={data.reload}><RefreshCw /></Button>
        </div>
        <Tabs<Filter> panelId="find-on-form" label="Fields" className="overflow-x-auto border-0" value={filter} onChange={setFilter} items={[
          { value: 'all', label: 'On form', count: fields.filter((f) => f.onForm).length }, { value: 'hidden', label: 'Hidden', count: fields.filter(is.hidden).length },
          { value: 'locked', label: 'Locked', count: fields.filter(is.locked).length }, { value: 'missing', label: 'Not on form', count: fields.filter(is.missing).length },
        ]} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('find-on-form', filter)}>
        {live.partial && <Notice tone="warning" className="m-3">This form is very slow, so PPSC stopped before it had read every field.</Notice>}
        {!known && <div role="status" className="px-3 pt-2 text-xs text-muted-foreground">Checking why fields are hidden or locked…</div>}
        {known?.notes.map((n) => <Notice key={n} tone="info" className="m-3">{n}</Notice>)}
        <div className="sr-only" role="status">{hits.length} fields</div>
        <ul className="divide-y divide-border">
          {hits.slice(0, LIMIT).map((f) => (
            <li key={f.key} className="px-3 py-2.5">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[13px] font-medium">{f.label}</span>
                    {f.required && <Badge variant="outline">required</Badge>}
                    {f.dirty && <Badge variant="warning">unsaved</Badge>}
                    {f.onForm && !f.visible && <Badge variant="secondary">hidden</Badge>}
                    {f.locked && <Badge variant="secondary">locked</Badge>}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground"><code className="font-mono text-violet">{f.column ?? f.control}</code><CopyButton value={f.column ?? f.control!} label="logical name" /><span>{f.where}</span></div>
                </div>
                {f.onForm && (f.visible
                  ? <Button size="xs" variant="outline" aria-label={`Go to ${f.label}`} onClick={() => void jump(f, false)}><LocateFixed /> Go to</Button>
                  : <Button size="xs" variant="outline" aria-label={`Show ${f.label} and go to it`} onClick={() => void jump(f, true)}><Eye /> Show</Button>)}
              </div>
              {known && <Reasons title={f.onForm ? 'Hidden because' : 'Not shown because'} list={f.hiddenBecause} />}
              {known && <Reasons title="Locked because" list={f.lockedBecause} />}
              {openTool && f.column && <button type="button" className="mr-3 mt-1 text-xs text-primary hover:underline" aria-label={`Column metadata of ${f.label}`} onClick={() => openTool('column-metadata', { entity: live.entity.name, column: f.column! })}>Column metadata</button>}
              {known && openTool && [...f.hiddenBecause, ...f.lockedBecause].some((r) => r.from === 'runtime' || r.from === 'unknown') && (
                <button type="button" className="mt-1 text-xs text-primary hover:underline" onClick={() => openTool('table-automation', { entity: live.entity.name })}>Look for the script or business rule</button>
              )}
            </li>
          ))}
        </ul>
        {hits.length > LIMIT && <p className="p-3 text-center text-xs text-muted-foreground">First {LIMIT} of {hits.length}. Type more to narrow the list.</p>}
        {!hits.length && <EmptyState title={filter === 'hidden' ? 'No hidden field' : filter === 'locked' ? 'No locked field' : 'No field found'} message={q ? 'Try the column name, or look under “Not on form”.' : undefined} />}
      </div>
    </div>
  );
}
