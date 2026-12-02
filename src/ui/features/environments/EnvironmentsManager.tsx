import * as React from 'react';
import { CheckCircle2, LogIn, LogOut, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { EnvironmentInputSchema, EnvironmentService, type EnvironmentInput } from '../../../shared/services/EnvironmentService';
import { AuthenticationService, type AuthStatus } from '../../../shared/services/AuthenticationService';
import { ENVIRONMENT_TYPE_COLORS, type DataverseEnvironment, type EnvironmentType } from '../../../shared/types/environment';
import { Badge, Button, Card, Field, Input, Select, Switch } from '../../components/ui/primitives';
import { CopyButton, EmptyState, GuidText, KeyValueGrid, Notice, PanelHeader } from '../../components/common';
import { Dialog, useConfirm } from '../../components/Dialog';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';

const TYPES: EnvironmentType[] = ['DEV', 'TEST', 'UAT', 'PROD', 'OTHER'];

function EnvForm({ initial, onDone }: { initial?: DataverseEnvironment; onDone: () => void }) {
  const notify = useAppStore((s) => s.notify);
  const [v, setV] = React.useState<EnvironmentInput>({
    url: initial?.url ?? '',
    name: initial?.name ?? '',
    type: initial?.type,
    color: initial?.color,
    apiVersion: initial?.apiVersion ?? 'v9.2',
    authStrategy: initial?.authStrategy ?? 'browser-session',
    entraClientId: initial?.entraClientId ?? '',
    entraTenantId: initial?.entraTenantId ?? '',
    readOnly: initial?.readOnly ?? false,
  });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const set = (patch: Partial<EnvironmentInput>) => setV((cur) => ({ ...cur, ...patch }));
  const redirectUrl = typeof chrome !== 'undefined' && chrome.identity ? chrome.identity.getRedirectURL('ppsc') : '';

  const save = async () => {
    const parsed = EnvironmentInputSchema.safeParse(v);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    await EnvironmentService.save(parsed.data);
    notify({ tone: 'success', title: initial ? 'Environment updated' : 'Environment added' });
    onDone();
  };

  return (
    <div className="space-y-3">
      <Field label="Organization URL" error={errors.url}>
        <Input value={v.url} onChange={(e) => set({ url: e.target.value })} placeholder="https://contoso-dev.crm.dynamics.com" disabled={!!initial} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Display name">
          <Input value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="Contoso DEV" />
        </Field>
        <Field label="Web API version" error={errors.apiVersion}>
          <Input value={v.apiVersion} onChange={(e) => set({ apiVersion: e.target.value })} className="font-mono" />
        </Field>
        <Field label="Environment type">
          <Select value={v.type ?? ''} onChange={(e) => { const t = (e.target.value || undefined) as EnvironmentType | undefined; set({ type: t, color: t ? ENVIRONMENT_TYPE_COLORS[t] : undefined }); }}>
            <option value="">Auto-detect from URL</option>
            {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Colour">
          <Input type="color" value={v.color ?? ENVIRONMENT_TYPE_COLORS[v.type ?? 'OTHER']} onChange={(e) => set({ color: e.target.value })} className="h-8 p-1" />
        </Field>
      </div>
      <Field label="Authentication" hint="Browser session reuses your signed-in CRM tab (recommended). Entra PKCE signs in with your own app registration.">
        <Select value={v.authStrategy} onChange={(e) => set({ authStrategy: e.target.value as EnvironmentInput['authStrategy'] })}>
          <option value="browser-session">Browser session (signed-in CRM tab)</option>
          <option value="entra-pkce">Microsoft Entra ID — OAuth 2.0 PKCE</option>
        </Select>
      </Field>
      {v.authStrategy === 'entra-pkce' && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Application (client) ID" error={errors.entraClientId}>
            <Input value={v.entraClientId} onChange={(e) => set({ entraClientId: e.target.value })} className="font-mono" />
          </Field>
          <Field label="Tenant ID or domain">
            <Input value={v.entraTenantId} onChange={(e) => set({ entraTenantId: e.target.value })} placeholder="organizations" className="font-mono" />
          </Field>
          <Notice className="col-span-2" tone="info" title="App registration">
            Register a public client with the <b>Single-page application</b> redirect URI below and the Dynamics CRM <code>user_impersonation</code> delegated permission. Tokens stay in the service worker memory only.
            <div className="mt-1 flex items-center gap-1"><code className="break-all font-mono text-xs">{redirectUrl}</code><CopyButton value={redirectUrl} label="redirect URI" /></div>
          </Notice>
        </div>
      )}
      <label className="flex items-center gap-2 text-[13px]">
        <Switch checked={!!v.readOnly} onCheckedChange={(x) => set({ readOnly: x })} label="Read-only" /> Read-only for this environment (block all writes)
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onDone}>Cancel</Button>
        <Button onClick={save}>Save</Button>
      </div>
    </div>
  );
}

function AuthCell({ env }: { env: DataverseEnvironment }) {
  const [st, setSt] = React.useState<AuthStatus | null>(null);
  const notifyError = useAppStore((s) => s.notifyError);
  React.useEffect(() => {
    if (env.authStrategy === 'entra-pkce') void AuthenticationService.status(env.id).then(setSt).catch(() => setSt(null));
  }, [env]);
  if (env.authStrategy !== 'entra-pkce') return <Badge variant="secondary">Browser session</Badge>;
  return (
    <div className="flex items-center gap-1">
      {st?.signedIn ? <Badge variant="success">Entra: {st.account ?? 'signed in'}</Badge> : <Badge variant="warning">Entra: signed out</Badge>}
      {st?.signedIn ? (
        <Button size="iconSm" variant="ghost" title="Sign out" onClick={async () => setSt(await AuthenticationService.signOut(env.id))}><LogOut /></Button>
      ) : (
        <Button size="iconSm" variant="ghost" title="Sign in" onClick={async () => { try { setSt(await AuthenticationService.signIn(env.id)); } catch (e) { notifyError('Sign-in failed', e); } }}><LogIn /></Button>
      )}
    </div>
  );
}

export default function EnvironmentsManager(_: FeatureProps) {
  const envs = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvId);
  const setActive = useAppStore((s) => s.setActiveEnv);
  const ctx = useAppStore((s) => s.pageContext);
  const identity = useAppStore((s) => (activeId ? s.identities[activeId] : undefined));
  const [editing, setEditing] = React.useState<DataverseEnvironment | 'new' | null>(null);
  const { confirm, dialog } = useConfirm();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Server className="size-5" />} title="Environments" subtitle="Detected and saved Dataverse environments. No credentials are ever stored." actions={<Button size="sm" onClick={() => setEditing('new')}><Plus /> Add environment</Button>} />
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
        {ctx?.isCrmPage && (
          <Card className="p-3">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Detected from current CRM tab</div>
            <KeyValueGrid
              items={[
                ['Environment URL', ctx.origin],
                ['Organization', ctx.organizationUniqueName ?? '—'],
                ['Organization ID', <GuidText key="o" value={ctx.organizationId} label="organization ID" />],
                ['Version', ctx.orgVersion ?? '—'],
                ['Current user', `${ctx.userName ?? '—'}`],
                ['User ID', <GuidText key="u" value={ctx.userId} label="user ID" />],
                ['App ID', <GuidText key="a" value={ctx.appId} label="app ID" />],
                ['Entity / record', ctx.entityName ? <span key="e"><code className="font-mono">{ctx.entityName}</code> {ctx.recordId && <GuidText value={ctx.recordId} label="record ID" />}</span> : '—'],
                ['Form', ctx.formName ? `${ctx.formName} (${ctx.formId})` : '—'],
                ['Verified identity (WhoAmI)', identity && !('error' in identity) ? `${identity.fullName} · BU ${identity.businessUnitId}` : identity ? <span key="x" className="text-destructive">{identity.error}</span> : '—'],
              ]}
            />
            <Notice className="mt-2" tone="info">Current solution context is not exposed by the model-driven Client API; PPSC shows the related solutions per component where available (e.g. environment variables).</Notice>
          </Card>
        )}
        {!envs.length ? (
          <EmptyState title="No environments yet" message="Open a Dynamics 365 tab (it is detected automatically) or add one manually." />
        ) : (
          <div className="grid gap-2">
            {envs.map((e) => (
              <Card key={e.id} className="flex flex-wrap items-center gap-3 p-3">
                <EnvTypeBadge type={e.type} color={e.color} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">
                    {e.name}
                    {e.id === activeId && <Badge variant="success"><CheckCircle2 className="size-3" /> Active</Badge>}
                    {e.autoDetected && <Badge variant="secondary">Auto-detected</Badge>}
                    {e.readOnly && <Badge variant="cyan">Read-only</Badge>}
                  </div>
                  <div className="truncate font-mono text-xs text-muted-foreground">{e.url} · {e.apiVersion}{e.organizationId ? ` · org ${e.organizationId}` : ''}</div>
                </div>
                <AuthCell env={e} />
                {e.id !== activeId && <Button size="sm" variant="outline" onClick={() => void setActive(e.id)}>Activate</Button>}
                <Button size="iconSm" variant="ghost" title="Edit" onClick={() => setEditing(e)}><Pencil /></Button>
                <Button
                  size="iconSm"
                  variant="ghost"
                  title="Remove"
                  onClick={async () => {
                    if (await confirm({ title: 'Remove environment?', message: `${e.name} (${e.url}) will be removed from PPSC. Nothing changes in Dataverse.`, confirmLabel: 'Remove', destructive: false })) await EnvironmentService.remove(e.id);
                  }}
                >
                  <Trash2 />
                </Button>
              </Card>
            ))}
          </div>
        )}
      </div>
      <Dialog open={!!editing} onOpenChange={(v) => !v && setEditing(null)} title={editing === 'new' ? 'Add environment' : 'Edit environment'}>
        {editing && <EnvForm initial={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      </Dialog>
      {dialog}
    </div>
  );
}
