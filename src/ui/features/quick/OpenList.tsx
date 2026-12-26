import * as React from 'react';
import { matchesQuery } from '../../../shared/utils/search';
import { ExternalLink, List } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { MetadataService } from '../../../shared/services/MetadataService';
import { NavigationService } from '../../../shared/services/NavigationService';
import { labelText } from '../../../shared/utils/format';
import type { EntityMetadataSummary } from '../../../shared/types/dataverse';
import { Badge, Button, Card } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { cn } from '../../lib/cn';

const QUERY_TYPES: Record<number, string> = { 0: 'Public', 1: 'Advanced Find', 2: 'Associated', 4: 'Quick Find', 64: 'Lookup' };

export default function OpenList({ compact, params }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const notifyError = useAppStore((s) => s.notifyError);
  const [q, setQ] = React.useState(params?.entity ?? '');
  const [selected, setSelected] = React.useState<EntityMetadataSummary | null>(null);
  const tables = useAsync(client ? () => MetadataService.listEntities(client) : null, [client]);
  const views = useAsync(client && selected ? () => MetadataService.getViews(client, selected.LogicalName) : null, [client, selected?.LogicalName]);

  // Opened for one table (Ctrl+K, page tools): show its views straight away.
  const asked = params?.entity;
  React.useEffect(() => {
    if (asked) setSelected((cur) => cur ?? tables.data?.find((t) => t.LogicalName === asked) ?? null);
  }, [asked, tables.data]);

  const filtered = React.useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = tables.data ?? [];
    return (t ? list.filter((e) => matchesQuery(t, e.LogicalName, labelText(e.DisplayName), labelText(e.DisplayCollectionName))) : list).slice(0, compact ? 30 : 500);
  }, [tables.data, q, compact]);

  if (!env || !client) return <EmptyState title="No environment selected" />;

  const open = async (entity: string, viewId?: string) => {
    try {
      await NavigationService.open(NavigationService.listUrl(env, entity, viewId, ctx?.origin === env.id ? ctx.appId : undefined));
    } catch (e) {
      notifyError('Could not open list', e);
    }
  };

  const content = (
    <div className={cn('grid min-h-0 flex-1 gap-3', compact ? 'grid-cols-1 p-2' : 'grid-cols-[minmax(320px,1fr)_minmax(300px,1fr)] p-4')}>
      <Card className="flex min-h-0 flex-col">
        <div className="border-b border-border p-2">
          <SearchInput value={q} onChange={setQ} placeholder="Search by display or logical name" autoFocus />
        </div>
        <div className={cn('min-h-0 flex-1 overflow-auto', compact && 'max-h-64')}>
          {tables.loading ? <LoadingState /> : tables.error ? <ErrorState error={tables.error} onRetry={tables.reload} /> : filtered.map((e) => (
            <div key={e.LogicalName} className={cn('flex items-center gap-2 border-b border-border/50 px-3 py-1.5 hover:bg-secondary/50', selected?.LogicalName === e.LogicalName && 'bg-primary/10')}>
              <button className="min-w-0 flex-1 text-left" onClick={() => setSelected(e)}>
                <div className="truncate text-[13px]">{labelText(e.DisplayCollectionName) || labelText(e.DisplayName) || e.LogicalName}</div>
                <code className="font-mono text-[12px] text-violet">{e.LogicalName}</code>
              </button>
              <Button size="xs" variant="outline" onClick={() => void open(e.LogicalName)} title="Open default view">
                <ExternalLink /> Open
              </Button>
            </div>
          ))}
        </div>
      </Card>
      {(!compact || selected) && (
        <Card className="min-h-0 overflow-auto">
          {!selected ? (
            <EmptyState title="Select a table to see its system views" />
          ) : views.loading ? (
            <LoadingState />
          ) : views.error ? (
            <ErrorState error={views.error} />
          ) : (
            <div>
              <div className="border-b border-border px-3 py-2 font-medium">Views of <code className="font-mono text-violet">{selected.LogicalName}</code></div>
              {(views.data ?? []).filter((v) => v.querytype === 0 || v.querytype === 1).map((v) => (
                <div key={v.savedqueryid} className="flex items-center gap-2 border-b border-border/50 px-3 py-1.5">
                  <span className="min-w-0 flex-1 truncate">{v.name}</span>
                  <Badge variant="secondary">{QUERY_TYPES[v.querytype] ?? v.querytype}</Badge>
                  {v.isdefault && <Badge variant="success">default</Badge>}
                  <Button size="xs" variant="ghost" aria-label={`Open view ${v.name}`} onClick={() => void open(selected.LogicalName, v.savedqueryid)}><ExternalLink /></Button>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
  if (compact) return content;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<List className="size-5" />} title="Open List" subtitle="Navigate to a table's list (default view or a specific system view) in the current app." />
      {content}
    </div>
  );
}
