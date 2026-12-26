import * as React from 'react';
import { CheckCircle2, LogIn, LogOut, Pencil, Plus, Server, Trash2 } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { EnvironmentInputSchema, EnvironmentService, type EnvironmentInput } from '../../../shared/services/EnvironmentService';
import { AuthenticationService, type AuthStatus } from '../../../shared/services/AuthenticationService';
import { ENVIRONMENT_TYPE_COLORS, type DataverseEnvironment, type EnvironmentType } from '../../../shared/types/environment';
import { Badge, Button, Card, Field, Input, Select, Switch } from '../../components/ui/primitives';
import { CopyButton, EmptyState, GuidText, KeyValueGrid, Notice, PanelHeader, FactList } from '../../components/common';
import { Dialog, useConfirm } from '../../components/Dialog';
import { PlatformEnvironmentService } from '../../../shared/services/PlatformEnvironmentService';
import { createClient } from '../../../shared/services/clientFactory';
import { bannerModel, type BannerSettings } from '../../../shared/utils/banner';
import { normalizeOrigin } from '../../../shared/utils/url';
import { EnvTypeBadge } from '../../components/EnvironmentWidgets';

const TYPES: EnvironmentType[] = ['DEV', 'TEST', 'UAT', 'STG', 'PROD', 'OTHER'];
const TYPE_LABEL: Record<EnvironmentType, string> = { DEV: 'DEV — development', TEST: 'TEST — test / QA', UAT: 'UAT — user acceptance', STG: 'STG — staging / pre-prod', PROD: 'PROD — production', OTHER: 'OTHER' };

/** Live preview of the strip shown on the CRM page for an environment. */
function BannerPreview({ origin, env, banner }: { origin: string; env?: Partial<DataverseEnvironment>; banner: BannerSettings }) {
  let m: ReturnType<typeof bannerModel> = null;
  try { m = bannerModel(origin, env ? [{ ...(env as DataverseEnvironment), id: normalizeOrigin(origin) }] : [], { ...banner, enabled: true }); } catch { /* invalid url while typing */ }
  if (!m) return null;
  return <div className="flex h-5 items-center justify-center rounded text-[12px] font-semibold uppercase tracking-wide" style={{ background: m.color, color: m.textColor }} aria-label="Banner preview">{m.text}</div>;
}

function EnvForm({ initial, onDone }: { initial?: DataverseEnvironment; onDone: () => void }) {
  const notify = useAppStore((s) => s.notify);
  const [v, setV] = React.useState<EnvironmentInput>({
    url: initial?.url ?? '',
    name: initial?.name ?? '',
    type: initial?.type,
    color: initial?.color,
    apiVersion: initial?.apiVersion ?? 'v9.2',
    authStrategy: (initial?.authStrategy === 'entra-pkce' ? 'entra-pkce' : 'browser-session'),
    entraClientId: initial?.entraClientId ?? '',
    entraTenantId: initial?.entraTenantId ?? '',
    readOnly: initial?.readOnly ?? false,
    showBanner: initial?.showBanner ?? true,
    bannerLabel: initial?.bannerLabel ?? '',
    powerPlatformEnvironmentId: initial?.powerPlatformEnvironmentId ?? '',
  });
  const [detecting, setDetecting] = React.useState(false);
  const banner = useAppStore((s) => s.settings.banner);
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
            {TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}
          </Select>
        </Field>
        <Field label="Colour">
          <Input type="color" value={v.color ?? ENVIRONMENT_TYPE_COLORS[v.type ?? 'OTHER']} onChange={(e) => set({ color: e.target.value })} className="h-8 p-1" />
        </Field>
      </div>
      <div className="space-y-2 rounded-lg border border-border p-3">
        <div className="flex items-center justify-between text-[13px] font-medium">Environment banner
          <Switch checked={v.showBanner !== false} onCheckedChange={(c) => set({ showBanner: c })} label="Show banner on this environment" />
        </div>
        <Field label="Banner text" hint="Leave empty for “<TYPE> · <name>”.">
          <Input value={v.bannerLabel ?? ''} onChange={(e) => set({ bannerLabel: e.target.value })} placeholder="e.g. UAT · Contoso — do not demo here" maxLength={60} />
        </Field>
        <Field label="Power Platform environment ID" hint="Lets the banner appear on make.powerapps.com, Power Automate, Power Pages and the admin center (the GUID in …/environments/<id>/…)." error={errors.powerPlatformEnvironmentId}>
          <div className="flex gap-2">
            <Input value={v.powerPlatformEnvironmentId ?? ''} onChange={(e) => set({ powerPlatformEnvironmentId: e.target.value.trim() })} placeholder="00000000-0000-0000-0000-000000000000" className="font-mono" />
            <Button type="button" variant="outline" size="sm" disabled={!initial || detecting} title={initial ? 'Read it from this environment (needs an open, signed-in CRM tab)' : 'Save the environment first'} onClick={async () => {
              setDetecting(true);
              try {
                const id = await PlatformEnvironmentService.detectId(createClient(initial!));
                if (id) set({ powerPlatformEnvironmentId: id }); else notify({ tone: 'warning', title: 'Not reported by this environment', message: 'Paste the GUID from a make.powerapps.com URL instead.' });
              } catch (e) { notify({ tone: 'error', title: 'Could not detect the environment ID', message: (e as Error).message }); } finally { setDetecting(false); }
            }}>{detecting ? 'Detecting…' : 'Detect'}</Button>
          </div>
        </Field>
        {v.showBanner !== false && v.url && <BannerPreview origin={v.url} env={{ name: v.name || undefined, type: v.type, color: v.color, bannerLabel: v.bannerLabel }} banner={banner} />}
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
  const banner = useAppStore((s) => s.settings.banner);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const tried = React.useRef(new Set<string>());
  React.useEffect(() => {
    const env = envs.find((e) => e.id === activeId);
    if (!env || env.powerPlatformEnvironmentId || tried.current.has(env.id)) return;
    tried.current.add(env.id);
    PlatformEnvironmentService.detectId(createClient(env)).then((id) => (id ? EnvironmentService.patch(env.id, { powerPlatformEnvironmentId: id }) : undefined), () => undefined);
  }, [envs, activeId]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Server className="size-5" />} title="Environments" subtitle="Detected and saved Dataverse environments. No credentials are ever stored." actions={<Button size="sm" onClick={() => setEditing('new')}><Plus /> Add environment</Button>} />
      <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
        {ctx?.isCrmPage && (
          <Card className="p-3">
            <div className="mb-2 text-xs font-medium text-muted-foreground">Detected from current CRM tab</div>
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
        <Card className="flex flex-wrap items-center gap-3 p-3">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">Environment banner on Dynamics 365 / CRM pages</div>
            <div className="text-xs text-muted-foreground">Shows “TYPE · name” in the environment’s colour on every <code>*.crm*.dynamics.com</code> page (e.g. <code>contoso-uat.crm4.dynamics.com</code>) and on make.powerapps.com, Power Automate, Power Pages and the admin center (once the environment’s Power Platform ID is known). It cannot be dismissed on the page — switch it on or off here. Name, type (DEV / TEST / UAT / STG / PROD) and colour are assigned automatically from the URL; edit an environment to change them.</div>
          </div>
          <Switch checked={banner.enabled} onCheckedChange={(c) => void updateSettings({ banner: { ...banner, enabled: c } })} label="Show environment banner" />
          <Select className="w-28" aria-label="Banner position" value={banner.position} onChange={(e) => void updateSettings({ banner: { ...banner, position: e.target.value as BannerSettings['position'] } })}><option value="top">Top</option><option value="bottom">Bottom</option></Select>
          <Select className="w-36" aria-label="Banner style" value={banner.style} onChange={(e) => void updateSettings({ banner: { ...banner, style: e.target.value as BannerSettings['style'] } })}><option value="bar">Full bar with text</option><option value="line">Thin line + label</option></Select>
        </Card>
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
                  <div className="break-all font-mono text-xs text-muted-foreground">{e.url}</div>
                  <FactList className="mt-1" items={[['Web API', e.apiVersion], ['Organization', e.organizationId && <code className="break-all font-mono">{e.organizationId}</code>]]} />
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
