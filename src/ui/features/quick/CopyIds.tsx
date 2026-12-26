import * as React from 'react';
import { Fingerprint, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';
import { PageService } from '../../../shared/services/PageService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { Button, Card } from '../../components/ui/primitives';
import { CopyButton, EmptyState, Notice, PanelHeader } from '../../components/common';
import { recordUrl } from '../../../shared/utils/url';
import { cn } from '../../lib/cn';

function IdRow({ label, value, hint }: { label: string; value?: string | null; hint?: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-border/60 py-1.5 last:border-0">
      <div className="w-40 shrink-0 text-xs text-muted-foreground">{label}</div>
      <code className={cn('min-w-0 flex-1 truncate font-mono text-[12px]', value ? 'text-cyan' : 'text-muted-foreground')} title={value ?? hint}>
        {value ?? hint ?? '—'}
      </code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

export default function CopyIds({ compact }: FeatureProps) {
  const ctx = useAppStore((s) => s.pageContext);
  const refresh = useAppStore((s) => s.refreshContext);
  const env = useActiveEnv();
  const client = useClient();
  const identity = useAppStore((s) => (env ? s.identities[env.id] : undefined));
  const loadIdentity = useAppStore((s) => s.loadIdentity);
  React.useEffect(() => {
    if (env) void loadIdentity(env.id);
  }, [env, loadIdentity]);
  const entityMeta = useAsync(client && ctx?.entityName ? () => MetadataService.getEntity(client, ctx.entityName!) : null, [client, ctx?.entityName]);
  const onCrm = !!(ctx?.isCrmPage && ctx.recordId);
  const selected = useAsync(onCrm ? () => PageService.exec<{ grid: string; entityName: string; id: string; name?: string }[]>('getSelectedRows', [], { tabId: ctx!.tabId }) : null, [onCrm, ctx?.tabId, ctx?.recordId]);
  const id = identity && !('error' in identity) ? identity : null;

  const body = (
    <div className={cn('space-y-3', compact ? 'p-2' : 'p-4')}>
      {!ctx?.isCrmPage && <Notice tone="warning">The active tab is not a Dataverse page. Record context is unavailable; environment IDs come from WhoAmI.</Notice>}
      <Card className="px-3 py-1">
        <IdRow label="Current record ID" value={ctx?.recordId} hint="no record open" />
        <IdRow label="Table logical name" value={ctx?.entityName} />
        <IdRow label="Table (entity) metadata ID" value={entityMeta.data?.MetadataId} />
        <IdRow label="Object type code" value={entityMeta.data ? String(entityMeta.data.ObjectTypeCode) : undefined} />
        {ctx?.entityName && ctx.recordId && <IdRow label="Record URL" value={recordUrl(ctx.origin, ctx.entityName, ctx.recordId, ctx.appId)} />}
      </Card>
      <Card className="px-3 py-1">
        <IdRow label="User ID" value={id?.userId ?? ctx?.userId} />
        <IdRow label="Business unit ID" value={id?.businessUnitId ?? ctx?.businessUnitId} />
        <IdRow label="Organization ID" value={id?.organizationId ?? ctx?.organizationId} />
        <IdRow label="User Entra object ID" value={id?.azureObjectId} />
        <IdRow label="App ID" value={ctx?.appId ?? env?.lastAppId} />
        <IdRow label="Form ID" value={ctx?.formId} />
      </Card>
      {onCrm && Array.isArray(selected.data) && !!selected.data.length && (
        <Card className="px-3 py-1">
          <div className="py-1 text-xs font-semibold text-muted-foreground">Selected sub-grid records</div>
          {selected.data.map((r) => <IdRow key={r.id} label={`${r.entityName} · ${r.name ?? ''}`} value={r.id} />)}
        </Card>
      )}
    </div>
  );

  if (compact) return body;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Fingerprint className="size-5" />} title="Copy ID" subtitle="Quick access to the GUIDs of the current context." actions={<Button size="sm" variant="outline" onClick={() => void refresh()}><RefreshCw /> Refresh context</Button>} />
      <div className="min-h-0 flex-1 overflow-auto">{env ? body : <EmptyState title="No environment selected" />}</div>
    </div>
  );
}
