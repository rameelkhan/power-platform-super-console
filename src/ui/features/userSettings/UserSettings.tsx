import * as React from 'react';
import { Loader2, RefreshCw, Save, SlidersHorizontal, UserRound } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { useActiveImpersonation, useAsync, useClient } from '../../hooks/useEnv';
import { UserSettingsService, type SettingDef } from '../../../shared/services/UserSettingsService';
import { MetadataService } from '../../../shared/services/MetadataService';
import { languageName } from '../../../shared/utils/format';
import { Badge, Button, Card, Field, Input, Select } from '../../components/ui/primitives';
import { EmptyState, ErrorState, LoadingState, Notice, PanelHeader } from '../../components/common';
import { cn } from '../../lib/cn';

type Val = string | number | boolean | null;

export default function UserSettings({ compact }: FeatureProps) {
  const client = useClient();
  const imp = useActiveImpersonation();
  const notify = useAppStore((s) => s.notify);
  const notifyError = useAppStore((s) => s.notifyError);
  const [draft, setDraft] = React.useState<Record<string, Val>>({});
  const [saving, setSaving] = React.useState(false);

  // Reloads when the environment or the impersonated user changes, so the screen always shows the user it will write to.
  const loaded = useAsync(client ? () => UserSettingsService.load(client) : null, [client, imp?.target.systemuserid]);
  const langs = useAsync(client ? () => MetadataService.languages(client) : null, [client]);
  React.useEffect(() => setDraft({}), [loaded.data]);

  if (!client) return <EmptyState title="No environment selected" />;
  const data = loaded.data;
  const original = data?.values ?? {};
  const valueOf = (c: string): Val => (c in draft ? draft[c] : original[c] ?? null);
  const changes: Record<string, Val> = {};
  for (const [c, v] of Object.entries(draft)) if (v !== (original[c] ?? null)) changes[c] = v;
  const count = Object.keys(changes).length;

  const save = async () => {
    if (!data) return;
    setSaving(true);
    try {
      await UserSettingsService.save(client, data.target.userId, changes);
      notify({ tone: 'success', title: `Settings saved for ${data.target.name}`, message: `${count} setting(s) updated.` });
      loaded.reload();
    } catch (e) {
      notifyError('Could not save the settings', e);
    } finally {
      setSaving(false);
    }
  };

  const toNumber = (v: string): Val => (v.trim() === '' ? null : Number(v));
  const control = (d: SettingDef) => {
    const v = valueOf(d.col);
    const set = (x: Val) => setDraft((m) => ({ ...m, [d.col]: x }));
    switch (d.kind) {
      case 'timezone':
        return (
          <Select value={v === null ? '' : String(v)} onChange={(e) => set(toNumber(e.target.value))} aria-label={d.label}>
            {v !== null && !data?.timezones.some((t) => t.code === v) && <option value={String(v)}>Time zone code {String(v)}</option>}
            {data?.timezones.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}
          </Select>
        );
      case 'language': {
        const list = Array.from(new Set([...(langs.data?.provisioned ?? []), ...(typeof v === 'number' ? [v] : [])]));
        return (
          <Select value={v === null ? '' : String(v)} onChange={(e) => set(toNumber(e.target.value))} aria-label={d.label}>
            {list.map((l) => <option key={l} value={l}>{languageName(l)} ({l})</option>)}
          </Select>
        );
      }
      case 'choice':
        return <Select value={v === null ? '' : String(v)} onChange={(e) => set(toNumber(e.target.value))} aria-label={d.label}>{v === null && <option value="">—</option>}{d.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Select>;
      case 'bool':
        return <Select value={v === null ? '' : v ? 'true' : 'false'} onChange={(e) => set(e.target.value === '' ? null : e.target.value === 'true')} aria-label={d.label}><option value="">—</option><option value="true">Yes</option><option value="false">No</option></Select>;
      case 'number':
        return <Input type="number" value={v === null ? '' : String(v)} onChange={(e) => set(toNumber(e.target.value))} aria-label={d.label} />;
      default:
        return <Input value={v === null ? '' : String(v)} onChange={(e) => set(e.target.value)} aria-label={d.label} />;
    }
  };

  const body = (
    <div className="min-h-0 flex-1 overflow-auto p-4">
      {loaded.loading && !data ? <LoadingState label="Reading user settings…" /> : loaded.error ? <ErrorState error={loaded.error} onRetry={loaded.reload} /> : data && (
        <div className="space-y-3">
          <Card className="flex flex-wrap items-center gap-2 p-3">
            <UserRound className="size-4 text-muted-foreground" />
            <span className="text-[13px]">Editing the settings of <b>{data.target.name}</b></span>
            {data.target.impersonated ? <Badge variant="warning">impersonated user</Badge> : <Badge variant="secondary">you (signed in)</Badge>}
            {data.target.impersonated && <span className="text-xs text-muted-foreground">Impersonation is on, so the signed-in user ({data.target.signedInName}) is not changed. Turn impersonation off to edit your own settings.</span>}
            <Button size="xs" variant="ghost" className="ml-auto" onClick={loaded.reload}><RefreshCw /> Reload</Button>
          </Card>
          {(['Regional', 'Formats', 'Behaviour'] as const).map((g) => {
            const defs = data.defs.filter((d) => d.group === g);
            if (!defs.length) return null;
            return (
              <Card key={g} className="p-3">
                <div className="mb-2 text-[13px] font-semibold">{g === 'Regional' ? 'Language, region and time zone' : g === 'Formats' ? 'Number, date and currency formats' : 'Behaviour'}</div>
                <div className="grid gap-3 md:grid-cols-2">
                  {defs.map((d) => (
                    <Field key={d.col} label={<span className={cn(d.col in changes && 'text-primary')}>{d.label}{d.col in changes ? ' •' : ''}</span>} hint={d.hint}>{control(d)}</Field>
                  ))}
                </div>
              </Card>
            );
          })}
          <Notice tone="info">Changes take effect for the user the next time they open or refresh a model-driven app. Language changes also need the language pack to be provisioned.</Notice>
        </div>
      )}
    </div>
  );

  const actionButtons = (
    <>
      <Button size="sm" variant="outline" disabled={!count || saving} onClick={() => setDraft({})}>Discard</Button>
      <Button size="sm" disabled={!count || saving || !data} onClick={() => void save()}>{saving ? <Loader2 className="animate-spin" /> : <Save />} Save {count ? `(${count})` : ''}</Button>
    </>
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      {!compact && <PanelHeader icon={<SlidersHorizontal className="size-5" />} title="User Settings" subtitle="Personal options (time zone, language, formats, paging) of the signed-in user, or of the impersonated user when impersonation is on." actions={actionButtons} />}
      {compact && <div className="flex items-center justify-end gap-2 border-b border-border px-3 py-2">{actionButtons}</div>}
      {body}
    </div>
  );
}
