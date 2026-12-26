import * as React from 'react';
import { Tags } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { MetadataService } from '../../../shared/services/MetadataService';
import { ChoiceService } from '../../../shared/services/ChoiceService';
import { WebResourceService, WEB_RESOURCE_TYPES } from '../../../shared/services/WebResourceService';
import { PageService } from '../../../shared/services/PageService';
import { matchesQuery } from '../../../shared/utils/search';
import { labelText } from '../../../shared/utils/format';
import { Badge, Button, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, LoadingState, PanelHeader, SearchInput } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

type Tab = 'tables' | 'columns' | 'relationships' | 'choices' | 'forms' | 'webresources' | 'form';

interface Row { logical: string; display: string; kind?: string; extra?: string }

function NameCell({ r, logicalFirst }: { r: Row; logicalFirst: boolean }) {
  const primary = logicalFirst ? r.logical : r.display || r.logical;
  const secondary = logicalFirst ? r.display : r.logical;
  return (
    <div className="group flex items-center gap-1" title={`Logical name: ${r.logical}`}>
      <div className="min-w-0">
        <div className={cn('truncate', logicalFirst && 'font-mono text-[12px] text-violet')}>{primary}</div>
        {secondary && secondary !== primary && <div className={cn('truncate text-[12px] text-muted-foreground', !logicalFirst && 'font-mono')}>{secondary}</div>}
      </div>
      <CopyButton value={r.logical} label="logical name" className="opacity-60 group-hover:opacity-100" />
    </div>
  );
}

export default function LogicalNameExplorer({ compact, params }: FeatureProps) {
  const client = useClient();
  const env = useActiveEnv();
  const ctx = useAppStore((s) => s.pageContext);
  const defaultLogical = useAppStore((s) => s.settings.showLogicalNamesByDefault);
  const [tab, setTab] = React.useState<Tab>(params?.entity ? 'columns' : ctx?.entityName ? 'form' : 'tables');
  const [entity, setEntity] = React.useState(params?.entity ?? ctx?.entityName ?? '');
  const [q, setQ] = React.useState('');
  const [logicalFirst, setLogicalFirst] = React.useState(defaultLogical || !!compact);

  const data = useAsync<Row[]>(
    client
      ? async () => {
          switch (tab) {
            case 'tables':
              return (await MetadataService.listEntities(client)).map((e) => ({ logical: e.LogicalName, display: labelText(e.DisplayName), kind: e.IsCustomEntity ? 'custom' : 'system', extra: `${e.EntitySetName} · OTC ${e.ObjectTypeCode}` }));
            case 'columns':
              if (!entity) return [];
              return (await MetadataService.getAttributes(client, entity)).map((a) => ({ logical: a.LogicalName, display: labelText(a.DisplayName), kind: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType, extra: a.SchemaName }));
            case 'relationships': {
              if (!entity) return [];
              const [m1, om, mm] = await Promise.all([MetadataService.getManyToOne(client, entity), MetadataService.getOneToMany(client, entity), MetadataService.getManyToMany(client, entity)]);
              return [
                ...m1.map((r) => ({ logical: r.SchemaName, display: `${r.ReferencingAttribute} → ${r.ReferencedEntity}`, kind: 'N:1', extra: r.ReferencingEntityNavigationPropertyName })),
                ...om.map((r) => ({ logical: r.SchemaName, display: `${r.ReferencingEntity}.${r.ReferencingAttribute}`, kind: '1:N', extra: r.ReferencedEntityNavigationPropertyName })),
                ...mm.map((r) => ({ logical: r.SchemaName, display: `${r.Entity1LogicalName} ↔ ${r.Entity2LogicalName}`, kind: 'N:N', extra: r.IntersectEntityName })),
              ];
            }
            case 'choices':
              return entity
                ? (await ChoiceService.listForEntity(client, entity)).map((c) => ({ logical: c.name, display: c.displayName, kind: c.isGlobal ? `global (${c.globalName})` : c.kind, extra: `${c.options.length} options` }))
                : (await ChoiceService.listGlobal(client)).map((c) => ({ logical: c.name, display: c.displayName, kind: 'global', extra: `${c.options.length} options` }));
            case 'forms':
              if (!entity) return [];
              return (await MetadataService.getForms(client, entity)).map((f) => ({ logical: f.formid, display: f.name, kind: ({ 2: 'Main', 7: 'Quick create', 6: 'Quick view', 11: 'Card' } as Record<number, string>)[f.type] ?? `type ${f.type}`, extra: f.isdefault ? 'default' : '' }));
            case 'webresources':
              return (await WebResourceService.list(client, { search: q.length >= 2 ? q : undefined })).map((w) => ({ logical: w.name, display: w.displayname ?? '', kind: WEB_RESOURCE_TYPES[w.webresourcetype], extra: w.webresourceid }));
            case 'form': {
              const s = await PageService.exec<{ items?: any[]; error?: string }>('getFormStructure', [], { tabId: ctx?.isCrmPage ? ctx.tabId : undefined, envUrl: env?.url });
              if (s.error) throw new Error(s.error);
              return (s.items ?? []).map((i) => ({ logical: i.name, display: i.label ?? '', kind: i.kind, extra: i.attribute ? `attribute ${i.attribute}` : i.parent ? `in ${i.parent}` : '' }));
            }
          }
        }
      : null,
    [client, tab, entity, tab === 'webresources' ? q : ''],
  );

  if (!client) return <EmptyState title="No environment selected" />;
  const needsEntity = ['columns', 'relationships', 'forms'].includes(tab);
  const rows = (data.data ?? []).filter((r) => matchesQuery(q, r.logical, r.display, r.extra, r.kind));

  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<Tags className="size-5" />} title="Logical Names Explorer" subtitle="Copy logical names for tables, columns, relationships, choices, forms, tabs, sections, grids, controls and web resources." actions={<Button size="sm" variant="outline" onClick={() => setLogicalFirst(!logicalFirst)}>{logicalFirst ? 'Show display names' : 'Show logical names'}</Button>} />}
      <div className={cn('flex flex-wrap items-center gap-2 border-b border-border', compact ? 'p-2' : 'px-4 py-2')}>
        <Tabs<Tab> panelId="logical-names"
          value={tab}
          onChange={setTab}
          className="border-0"
          items={(compact
            ? [{ value: 'form', label: 'Current form' }, { value: 'columns', label: 'Columns' }, { value: 'tables', label: 'Tables' }]
            : [
                { value: 'form', label: 'Current form' },
                { value: 'tables', label: 'Tables' },
                { value: 'columns', label: 'Columns' },
                { value: 'relationships', label: 'Relationships' },
                { value: 'choices', label: 'Choices' },
                { value: 'forms', label: 'Forms' },
                { value: 'webresources', label: 'Web resources' },
              ]) as { value: Tab; label: string }[]}
        />
        {(needsEntity || tab === 'choices') && <div className="w-48"><EntityPicker value={entity} onChange={setEntity} placeholder={tab === 'choices' ? 'Table (empty = global)' : 'Table'} /></div>}
        <SearchInput value={q} onChange={setQ} placeholder="Search display or logical name" className="w-64" />
        {compact && <Button size="xs" variant="ghost" onClick={() => setLogicalFirst(!logicalFirst)}>{logicalFirst ? 'Display names' : 'Logical names'}</Button>}
      </div>
      <div className="contents" {...tabPanel('logical-names', tab)}>
      {data.loading ? <LoadingState /> : data.error ? <ErrorState error={data.error} onRetry={data.reload} /> : needsEntity && !entity ? <EmptyState title="Pick a table" /> : (
        <DataTable
          className={cn('flex-1', compact && 'max-h-[380px]')}
          dense
          rows={rows}
          rowKey={(r) => `${r.kind}|${r.logical}`}
          empty={<EmptyState title="Nothing found" />}
          columns={[
            { key: 'logical', header: logicalFirst ? 'Logical name' : 'Name', render: (r) => <NameCell r={r} logicalFirst={logicalFirst} />, value: (r) => (logicalFirst ? r.logical : r.display || r.logical) },
            { key: 'kind', header: 'Kind', render: (r) => (r.kind ? <Badge variant="outline">{r.kind}</Badge> : null), width: '140px' },
            ...(compact ? [] : [{ key: 'extra', header: 'Details', render: (r: Row) => <span className="font-mono text-[12px] text-muted-foreground">{r.extra}</span> }]),
          ]}
        />
      )}
      </div>
    </div>
  );
}
