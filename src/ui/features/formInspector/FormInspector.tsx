import * as React from 'react';
import { EyeOff, RefreshCw, Shield, Zap } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { MetadataService } from '../../../shared/services/MetadataService';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import { Badge, Button, Card, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, GuidText, KeyValueGrid, LoadingState, LogicalNameBadge, Notice, PanelHeader, SearchInput } from '../../components/common';
import { DataTable } from '../../components/DataTable';
import { JsonViewer } from '../../components/JsonViewer';
import { cn } from '../../lib/cn';

type Section = 'overview' | 'attributes' | 'controls' | 'layout' | 'process' | 'libraries' | 'metadata' | 'security' | 'apis' | 'json';

async function formLibraries(client: DataverseClient, formId: string) {
  const f = await client.get<{ formxml: string }>(`systemforms(${formId})?$select=formxml`);
  const doc = new DOMParser().parseFromString(f.formxml, 'text/xml');
  const libs = Array.from(doc.getElementsByTagName('Library')).map((l) => ({ name: l.getAttribute('name') ?? '', id: l.getAttribute('libraryUniqueId') ?? '' }));
  const handlers = Array.from(doc.getElementsByTagName('Handler')).map((h) => {
    const ev = h.closest('event');
    return {
      event: ev?.getAttribute('name') ?? '',
      attribute: ev?.getAttribute('attribute') ?? '',
      control: ev?.getAttribute('control') ?? '',
      function: h.getAttribute('functionName') ?? '',
      library: h.getAttribute('libraryName') ?? '',
      enabled: h.getAttribute('enabled') !== 'false',
      passContext: h.getAttribute('passExecutionContext') === 'true',
    };
  });
  return { libs, handlers };
}

async function userSecurity(client: DataverseClient, userId: string) {
  const roles = await client.get<{ value: { name: string; roleid: string }[] }>(`systemusers(${userId})/systemuserroles_association?$select=name,roleid`, { identity: 'authenticated' });
  let privileges: { name: string; depth: string }[] = [];
  let privError: string | undefined;
  try {
    const r = await client.get<{ RolePrivileges: { PrivilegeId: string; Depth: string; PrivilegeName?: string }[] }>(`systemusers(${userId})/Microsoft.Dynamics.CRM.RetrieveUserPrivileges()`, { identity: 'authenticated' });
    privileges = (r.RolePrivileges ?? []).map((p) => ({ name: p.PrivilegeName ?? p.PrivilegeId, depth: p.Depth })).sort((a, b) => a.name.localeCompare(b.name));
  } catch (e) {
    privError = (e as Error).message;
  }
  return { roles: roles.value, privileges, privError };
}

export default function FormInspector({ params, compact, openTool }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const tabId = params?.tabId ? Number(params.tabId) : ctx?.isCrmPage ? ctx.tabId : undefined;
  const snap = useAsync<any>(env ? () => PageService.exec<any>('getFormSnapshot', [], { tabId, envUrl: tabId ? undefined : env.url }) : null, [env?.id, tabId]);
  const [section, setSection] = React.useState<Section>('overview');
  const [q, setQ] = React.useState('');
  const [onlyHidden, setOnlyHidden] = React.useState(false);
  const data = snap.data && !snap.data.error ? snap.data : null;
  const libs = useAsync(client && data?.form?.id && section === 'libraries' ? () => formLibraries(client, data.form.id) : null, [client, data?.form?.id, section]);
  const meta = useAsync(client && data?.entity?.name && section === 'metadata' ? async () => ({ entity: await MetadataService.getEntity(client, data.entity.name), m1: await MetadataService.getManyToOne(client, data.entity.name), om: await MetadataService.getOneToMany(client, data.entity.name), mm: await MetadataService.getManyToMany(client, data.entity.name) }) : null, [client, data?.entity?.name, section]);
  const sec = useAsync(client && data?.user?.id && section === 'security' ? () => userSecurity(client, data.user.id) : null, [client, data?.user?.id, section]);

  if (!env) return <EmptyState title="No environment selected" />;
  const t = q.trim().toLowerCase();
  const match = (...vals: unknown[]) => !t || vals.some((v) => String(v ?? '').toLowerCase().includes(t));

  const body = snap.loading ? (
    <LoadingState label="Inspecting form context…" />
  ) : snap.error ? (
    <ErrorState error={snap.error} onRetry={snap.reload} />
  ) : snap.data?.error ? (
    <EmptyState title="No form open" message={snap.data.error} icon={<Zap className="size-8" />} />
  ) : !data ? null : compact ? (
    <div className="space-y-2 p-2 text-[13px]">
      <KeyValueGrid
        items={[
          ['Table', <LogicalNameBadge key="t" name={data.entity.name} />],
          ['Record', <GuidText key="r" value={data.entity.id} />],
          ['Form', `${data.form.name} (${data.form.formTypeLabel})`],
          ['Attributes', `${data.attributes.length} (${data.attributes.filter((a: any) => a.isDirty).length} dirty)`],
          ['Controls', `${data.controls.length} (${data.controls.filter((c: any) => !c.visible).length} hidden, ${data.controls.filter((c: any) => c.disabled).length} disabled)`],
          ['Required', data.attributes.filter((a: any) => a.requiredLevel === 'required').map((a: any) => a.name).join(', ') || '—'],
          ['BPF', data.process ? `${data.process.name} › ${data.process.activeStage?.name ?? '—'}` : '—'],
          ['Roles', data.user.roles.map((r: any) => r.name).join(', ')],
        ]}
      />
      <div className="flex gap-2">
        <CopyButton value={JSON.stringify(data, null, 2)} label="inspection JSON" showText />
        <Button size="sm" onClick={() => openTool?.('form-inspector', tabId ? { tabId: String(tabId) } : undefined)}>Open full Form Inspector</Button>
      </div>
    </div>
  ) : (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2">
        <Tabs<Section> panelId="form-inspector"
          value={section}
          onChange={setSection}
          className="border-0"
          items={[
            { value: 'overview', label: 'Overview' },
            { value: 'attributes', label: 'Attributes', count: data.attributes.length },
            { value: 'controls', label: 'Controls', count: data.controls.length },
            { value: 'layout', label: 'Tabs & sections', count: data.tabs.length },
            { value: 'process', label: 'Business process' },
            { value: 'libraries', label: 'Form libraries' },
            { value: 'metadata', label: 'Metadata & relationships' },
            { value: 'security', label: 'Roles & privileges' },
            { value: 'apis', label: 'Client APIs' },
            { value: 'json', label: 'Raw JSON' },
          ]}
        />
        {['attributes', 'controls', 'layout'].includes(section) && <SearchInput value={q} onChange={setQ} className="ml-auto w-56" />}
        {section === 'controls' && <Button size="xs" variant={onlyHidden ? 'default' : 'outline'} onClick={() => setOnlyHidden(!onlyHidden)}><EyeOff /> Hidden/disabled only</Button>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto" {...tabPanel('form-inspector', section)}>
        {section === 'overview' && (
          <div className="grid gap-3 p-4 lg:grid-cols-3">
            <Card className="p-3"><div className="mb-2 text-xs font-medium text-muted-foreground">Entity & record</div><KeyValueGrid items={[['Table', <LogicalNameBadge key="t" name={data.entity.name} />], ['Record ID', <GuidText key="r" value={data.entity.id} />], ['Primary value', data.entity.primaryValue ?? '—'], ['Dirty', data.entity.isDirty ? <Badge key="d" variant="warning">Unsaved changes</Badge> : 'No']]} /></Card>
            <Card className="p-3"><div className="mb-2 text-xs font-medium text-muted-foreground">Form</div><KeyValueGrid items={[['Name', data.form.name ?? '—'], ['Form ID', <GuidText key="f" value={data.form.id} />], ['Form type', `${data.form.formTypeLabel} (${data.form.formType})`], ['Tabs / controls', `${data.tabs.length} / ${data.controls.length}`]]} /></Card>
            <Card className="p-3"><div className="mb-2 text-xs font-medium text-muted-foreground">User (browser session)</div><KeyValueGrid items={[['Name', data.user.name], ['User ID', <GuidText key="u" value={data.user.id} />], ['Language', data.user.languageId], ['Roles', data.user.roles.map((r: any) => r.name).join(', ') || '—']]} /></Card>
            <Notice tone="info" className="lg:col-span-3" title="Inspection only">
              Form Inspector reads the live form through the documented Client API. It never unlocks fields, removes requirements or bypasses security roles, field security or business rules.
              {data.notes.map((n: string) => <div key={n} className="mt-1 text-xs">• {n}</div>)}
            </Notice>
          </div>
        )}
        {section === 'attributes' && (
          <DataTable
            dense
            rows={data.attributes.filter((a: any) => match(a.name, a.type, JSON.stringify(a.value)))}
            rowKey={(a: any) => a.name}
            renderExpanded={(a: any) => <JsonViewer value={a} />}
            columns={[
              { key: 'name', header: 'Logical name', render: (a: any) => <LogicalNameBadge name={a.name} /> },
              { key: 'type', header: 'Type', render: (a: any) => <span>{a.type}{a.format ? <span className="text-muted-foreground"> / {a.format}</span> : null}</span> },
              { key: 'value', header: 'Value', render: (a: any) => <code className="line-clamp-2 break-all font-mono text-xs">{a.value === null ? 'null' : typeof a.value === 'object' ? JSON.stringify(a.value) : String(a.value)}</code> },
              { key: 'requiredLevel', header: 'Required', render: (a: any) => <Badge variant={a.requiredLevel === 'required' ? 'destructive' : a.requiredLevel === 'recommended' ? 'warning' : 'secondary'}>{a.requiredLevel}</Badge> },
              { key: 'submitMode', header: 'Submit' },
              { key: 'isDirty', header: 'Dirty', render: (a: any) => (a.isDirty ? <Badge variant="warning">dirty</Badge> : '') },
              { key: 'priv', header: 'Privilege (R/C/U)', value: (a: any) => JSON.stringify(a.userPrivilege), render: (a: any) => a.userPrivilege ? `${a.userPrivilege.canRead ? 'R' : '-'}${a.userPrivilege.canCreate ? 'C' : '-'}${a.userPrivilege.canUpdate ? 'U' : '-'}` : '—' },
              { key: 'controls', header: 'Controls', render: (a: any) => <span className="text-xs">{a.controls.join(', ')}</span> },
            ]}
          />
        )}
        {section === 'controls' && (
          <DataTable
            dense
            rows={data.controls.filter((c: any) => match(c.name, c.label, c.type, c.attribute) && (!onlyHidden || !c.visible || c.disabled))}
            rowKey={(c: any) => c.name}
            rowClassName={(c: any) => cn(!c.visible && 'opacity-60')}
            columns={[
              { key: 'name', header: 'Control', render: (c: any) => <LogicalNameBadge name={c.name} /> },
              { key: 'label', header: 'Label' },
              { key: 'type', header: 'Type' },
              { key: 'attribute', header: 'Attribute', render: (c: any) => (c.attribute ? <LogicalNameBadge name={c.attribute} display={c.label} /> : <span className="text-xs text-muted-foreground" title="This control is not bound to a Dataverse column">no column{c.type ? ` (${c.type})` : ''}</span>) },
              { key: 'visible', header: 'Visible', render: (c: any) => (c.visible ? <Badge variant="success">visible</Badge> : <Badge variant="secondary">hidden</Badge>) },
              { key: 'disabled', header: 'Disabled', render: (c: any) => (c.disabled ? <Badge variant="warning">read-only</Badge> : c.disabled === false ? 'editable' : '—') },
              { key: 'section', header: 'Tab › Section', render: (c: any) => <span className="text-xs">{c.tab ?? '—'} › {c.section ?? '—'}</span> },
              { key: 'entityName', header: 'Grid entity', render: (c: any) => c.entityName ?? '' },
            ]}
          />
        )}
        {section === 'layout' && (
          <div className="grid gap-2 p-4 md:grid-cols-2 xl:grid-cols-3">
            {data.tabs.filter((tb: any) => match(tb.name, tb.label, ...tb.sections.map((s: any) => s.name))).map((tb: any) => (
              <Card key={tb.name} className={cn('p-3', !tb.visible && 'opacity-60')}>
                <div className="flex items-center gap-2"><span className="font-medium">{tb.label}</span>{!tb.visible && <Badge variant="secondary">hidden</Badge>}<Badge variant="outline">{tb.displayState}</Badge></div>
                <LogicalNameBadge name={tb.name} />
                <div className="mt-2 space-y-1 border-l border-border pl-2">
                  {tb.sections.map((s: any) => (
                    <div key={s.name} className={cn('flex items-center gap-1 text-xs', !s.visible && 'opacity-60')}>
                      <span>{s.label || <i>(no label)</i>}</span>
                      <code className="font-mono text-violet">{s.name}</code>
                      <CopyButton value={s.name} label="section name" />
                      {!s.visible && <Badge variant="secondary">hidden</Badge>}
                    </div>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
        {section === 'process' && (
          <div className="p-4">
            {!data.process ? <EmptyState title="No active business process flow on this form" /> : (
              <Card className="space-y-3 p-3">
                <KeyValueGrid items={[['Process', data.process.name], ['Process ID', <GuidText key="p" value={String(data.process.id).replace(/[{}]/g, '')} />], ['Instance ID', <GuidText key="i" value={data.process.instanceId} />], ['Status', data.process.status], ['Active stage', data.process.activeStage?.name ?? '—']]} />
                <div className="flex flex-wrap gap-2">
                  {data.process.stages.map((s: any) => <Badge key={s.id} variant={s.id === data.process.activeStage?.id ? 'default' : 'secondary'}>{s.name} · {s.status}</Badge>)}
                </div>
              </Card>
            )}
          </div>
        )}
        {section === 'libraries' && (
          <div className="space-y-3 p-4">
            {libs.loading ? <LoadingState /> : libs.error ? <ErrorState error={libs.error} /> : libs.data && (
              <>
                <Card className="p-3">
                  <div className="mb-2 text-xs font-medium text-muted-foreground">Form libraries ({libs.data.libs.length})</div>
                  {libs.data.libs.map((l) => <div key={l.name} className="flex items-center gap-2 text-[13px]"><code className="font-mono text-violet">{l.name}</code><CopyButton value={l.name} label="web resource name" /><Button size="xs" variant="link" onClick={() => openTool?.('javascript', { name: l.name })}>open in JavaScript Manager</Button></div>)}
                  {!libs.data.libs.length && <span className="text-xs text-muted-foreground">No libraries</span>}
                </Card>
                <Card>
                  <DataTable dense rows={libs.data.handlers} rowKey={(h) => `${h.event}${h.attribute}${h.control}${h.function}`} columns={[{ key: 'event', header: 'Event' }, { key: 'attribute', header: 'Attribute/control', render: (h) => h.attribute || h.control || 'form' }, { key: 'function', header: 'Function', render: (h) => <code className="font-mono text-xs">{h.function}</code> }, { key: 'library', header: 'Library' }, { key: 'enabled', header: 'Enabled', render: (h) => (h.enabled ? 'yes' : 'no') }, { key: 'passContext', header: 'Pass context', render: (h) => (h.passContext ? 'yes' : 'no') }]} />
                </Card>
              </>
            )}
          </div>
        )}
        {section === 'metadata' && (
          <div className="space-y-3 p-4">
            {meta.loading ? <LoadingState /> : meta.error ? <ErrorState error={meta.error} /> : meta.data && (
              <>
                <JsonViewer value={meta.data.entity} defaultOpen={1} />
                <Card><div className="px-3 pt-2 text-xs font-medium text-muted-foreground">Many-to-one ({meta.data.m1.length})</div><DataTable dense rows={meta.data.m1} rowKey={(r) => r.MetadataId} columns={[{ key: 'SchemaName', header: 'Relationship', render: (r) => <LogicalNameBadge name={r.SchemaName} /> }, { key: 'ReferencingAttribute', header: 'Lookup' }, { key: 'ReferencedEntity', header: 'Target' }, { key: 'ReferencingEntityNavigationPropertyName', header: 'Navigation property', render: (r) => <code className="font-mono text-xs">{r.ReferencingEntityNavigationPropertyName}</code> }]} /></Card>
                <Card><div className="px-3 pt-2 text-xs font-medium text-muted-foreground">One-to-many ({meta.data.om.length})</div><DataTable dense rows={meta.data.om} rowKey={(r) => r.MetadataId} columns={[{ key: 'SchemaName', header: 'Relationship', render: (r) => <LogicalNameBadge name={r.SchemaName} /> }, { key: 'ReferencingEntity', header: 'Child table' }, { key: 'ReferencingAttribute', header: 'Child lookup' }, { key: 'ReferencedEntityNavigationPropertyName', header: 'Collection property' }]} /></Card>
                <Card><div className="px-3 pt-2 text-xs font-medium text-muted-foreground">Many-to-many ({meta.data.mm.length})</div><DataTable dense rows={meta.data.mm} rowKey={(r) => r.MetadataId} columns={[{ key: 'SchemaName', header: 'Relationship', render: (r) => <LogicalNameBadge name={r.SchemaName} /> }, { key: 'Entity1LogicalName', header: 'Entity 1' }, { key: 'Entity2LogicalName', header: 'Entity 2' }, { key: 'IntersectEntityName', header: 'Intersect' }]} /></Card>
              </>
            )}
          </div>
        )}
        {section === 'security' && (
          <div className="space-y-3 p-4">
            {sec.loading ? <LoadingState /> : sec.error ? <ErrorState error={sec.error} /> : sec.data && (
              <>
                <Card className="p-3"><div className="mb-1 text-xs font-medium text-muted-foreground">Security roles (authenticated user)</div><div className="flex flex-wrap gap-1">{sec.data.roles.map((r) => <Badge key={r.roleid}>{r.name}</Badge>)}</div></Card>
                {sec.data.privError ? <Notice tone="warning">Privileges could not be retrieved: {sec.data.privError}</Notice> : (
                  <Card><div className="px-3 pt-2 text-xs font-medium text-muted-foreground">Privileges ({sec.data.privileges.length}) — RetrieveUserPrivileges</div><DataTable dense rows={sec.data.privileges} rowKey={(p) => p.name + p.depth} columns={[{ key: 'name', header: 'Privilege', render: (p) => <code className="font-mono text-xs">{p.name}</code> }, { key: 'depth', header: 'Depth' }]} /></Card>
                )}
              </>
            )}
          </div>
        )}
        {section === 'apis' && <div className="p-4"><JsonViewer value={data.availableApis} /></div>}
        {section === 'json' && <div className="p-4"><JsonViewer value={data} defaultOpen={1} /></div>}
      </div>
    </>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader
        icon={<Shield className="size-5" />}
        title="Form Inspector"
        subtitle="Advanced read-only inspection of the live form context, metadata, process and security."
        actions={<><CopyButton value={data ? JSON.stringify(data, null, 2) : null} label="inspection JSON" showText /><Button size="sm" variant="outline" onClick={snap.reload}><RefreshCw /> Re-inspect</Button></>}
      />
      {body}
    </div>
  );
}
