import * as React from 'react';
import { ExternalLink, FileSearch, Loader2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveEnv, useClient } from '../../hooks/useEnv';
import { NavigationService } from '../../../shared/services/NavigationService';
import { RecordService } from '../../../shared/services/RecordService';
import { isGuid, normalizeGuid } from '../../../shared/utils/guid';
import { describeError } from '../../../shared/dataverse/errors';
import { Button, Card, Checkbox, Field, Input } from '../../components/ui/primitives';
import { EmptyState, Notice, PanelHeader } from '../../components/common';
import { EntityPicker } from '../../components/EnvironmentWidgets';
import { cn } from '../../lib/cn';

export default function OpenRecord({ compact, params }: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  const ctx = useAppStore((s) => s.pageContext);
  const [entity, setEntity] = React.useState(params?.entity ?? '');
  const [id, setId] = React.useState(params?.id ?? '');
  const [sameTab, setSameTab] = React.useState(false);
  const [verify, setVerify] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  if (!env || !client) return <EmptyState title="No environment selected" />;
  const guidOk = isGuid(id);

  const open = async () => {
    setError(null);
    if (!/^[a-z_][a-z0-9_]*$/.test(entity)) return setError('Enter a valid table logical name (e.g. account).');
    if (!guidOk) return setError('Record ID must be a GUID such as 3f2504e0-4f89-11d3-9a0c-0305e82c3301.');
    setBusy(true);
    try {
      if (verify) {
        const exists = await RecordService.exists(client, entity, id);
        if (!exists) {
          setError(`No ${entity} record with id ${normalizeGuid(id)} exists, or it is not visible to the current identity.`);
          return;
        }
      }
      const url = NavigationService.recordUrl(env, entity, id, ctx?.origin === env.id ? ctx.appId : undefined);
      const useTab = sameTab && ctx?.isCrmPage && ctx.origin === env.id ? ctx.tabId : undefined;
      await NavigationService.open(url, { newTab: !useTab, tabId: useTab });
    } catch (e) {
      const d = describeError(e);
      setError(`${d.title}: ${d.message}`);
    } finally {
      setBusy(false);
    }
  };

  const form = (
    <Card className={cn('space-y-3 p-3', !compact && 'max-w-2xl')}>
      <Field label="Table logical name">
        <EntityPicker value={entity} onChange={setEntity} autoFocus />
      </Field>
      <Field label="Record GUID" error={id && !guidOk ? 'Invalid GUID format' : undefined}>
        <Input value={id} onChange={(e) => setId(e.target.value.trim())} className="font-mono" placeholder="00000000-0000-0000-0000-000000000000" onKeyDown={(e) => e.key === 'Enter' && void open()} aria-invalid={!!id && !guidOk} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <Checkbox checked={verify} onChange={setVerify} label="Verify the record exists first" />
        <Checkbox checked={sameTab} onChange={setSameTab} label="Open in the current CRM tab" disabled={!ctx?.isCrmPage} />
      </div>
      {error && <Notice tone="danger">{error}</Notice>}
      <Button onClick={open} disabled={busy || !entity || !guidOk}>
        {busy ? <Loader2 className="animate-spin" /> : <ExternalLink />} Open record
      </Button>
    </Card>
  );

  if (compact) return <div className="p-2">{form}</div>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<FileSearch className="size-5" />} title="Open Record by ID" subtitle="Opens the record in the current model-driven app using a valid main.aspx URL." />
      <div className="p-4">{form}</div>
    </div>
  );
}
