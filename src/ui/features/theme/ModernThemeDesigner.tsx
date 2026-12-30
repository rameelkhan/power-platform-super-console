import * as React from 'react';
import { Download, Palette, RefreshCw } from 'lucide-react';
import type { FeatureProps } from '../types';
import type { DataverseClient } from '../../../shared/dataverse/DataverseClient';
import type { DataverseEnvironment } from '../../../shared/types/environment';
import { HEADER_KEYS, ModernThemeService, NEW_THEME, SLOTS, contrast, isHex, parseTheme, previewPalette, readableOn, themeXml, validateTheme, type ThemeModel } from '../../../shared/services/ModernThemeService';
import { WebResourceService, type WebResourceSummary } from '../../../shared/services/WebResourceService';
import { PolymorphicLookupService } from '../../../shared/services/PolymorphicLookupService';
import { validResourceName } from '../../../shared/services/TableIconService';
import { downloadText, readFileAsText } from '../../../shared/utils/browser';
import { Badge, Button, Card, Checkbox, Field, Input, Select, Tabs, tabPanel } from '../../components/ui/primitives';
import { CopyButton, EmptyState, ErrorState, Notice, PanelHeader, PrefixedInput } from '../../components/common';
import { useConfirm } from '../../components/Dialog';
import { FileDrop } from '../../components/FileDrop';
import { useAppStore } from '../../state/appStore';
import { useAction, useActiveEnv, useAsync, useClient } from '../../hooks/useEnv';

const words = (k: string) => k.replace(/([A-Z]|\d+)/g, ' $1').replace(/^./, (c) => c.toUpperCase());

export default function ModernThemeDesigner(_: FeatureProps) {
  const env = useActiveEnv();
  const client = useClient();
  if (!env || !client) return <EmptyState title="No environment" message="Select a Dataverse environment first." />;
  return <Designer key={env.id} env={env} client={client} />;
}

/** Colour picker plus hex field. An optional colour can be empty. */
function ColorField({ label, value, fallback, optional, onChange }: { label: string; value: string; fallback: string; optional?: boolean; onChange: (v: string) => void }) {
  return (
    <Field label={label} error={value && !isHex(value) ? 'Use #RRGGBB' : undefined}>
      <div className="flex items-center gap-1">
        <input type="color" aria-label={`${label} picker`} className="h-8 w-9 shrink-0 cursor-pointer rounded border border-input bg-background p-0.5" value={isHex(value) ? value : fallback} onChange={(e) => onChange(e.target.value.toUpperCase())} />
        <Input value={value} aria-label={label} placeholder={optional ? 'Automatic' : '#RRGGBB'} className="font-mono" onChange={(e) => onChange(e.target.value.trim())} />
      </div>
    </Field>
  );
}

function Designer({ env, client }: { env: DataverseEnvironment; client: DataverseClient }) {
  const { confirm, dialog } = useConfirm();
  const notify = useAppStore((s) => s.notify);
  const [theme, setTheme] = React.useState<ThemeModel>(NEW_THEME);
  const [savedXml, setSavedXml] = React.useState(() => themeXml(NEW_THEME));
  const [opened, setOpened] = React.useState<{ resource: WebResourceSummary; locked?: string } | null>(null);
  const [openName, setOpenName] = React.useState('');
  /** The part of a new web resource's name after the prefix, which always comes from the solution. */
  const [rest, setRest] = React.useState('/themes/custom-theme.xml');
  const [displayName, setDisplayName] = React.useState('Custom theme');
  const [solution, setSolution] = React.useState('');
  const [scope, setScope] = React.useState('');
  const [publishAll, setPublishAll] = React.useState(true);
  const [tab, setTab] = React.useState<'theme' | 'header' | 'palette' | 'xml'>('theme');
  /** A web resource that was saved but whose publish failed: the next save or apply publishes it. */
  const [unpublished, setUnpublished] = React.useState('');
  const [status, setStatus] = React.useState<{ tone: 'success' | 'warning'; title: string; text: string } | null>(null);
  const set = (patch: Partial<ThemeModel>) => setTheme((t) => ({ ...t, ...patch }));

  const resources = useAsync(() => ModernThemeService.xmlResources(client), [client]);
  const images = useAsync(() => ModernThemeService.images(client), [client]);
  const solutions = useAsync(() => PolymorphicLookupService.solutions(client), [client]);
  const prefix = solutions.data?.find((s) => s.uniqueName === solution)?.prefix ?? '';
  const name = prefix ? `${prefix}_${rest}` : '';
  const apps = useAsync(() => ModernThemeService.apps(client), [client]);
  const setting = useAsync(() => ModernThemeService.settingName(client).then((n) => ({ name: n })), [client]);
  const app = apps.data?.find((a) => a.id === scope);
  const settingName = setting.data?.name;
  const current = useAsync(settingName ? () => ModernThemeService.current(client, settingName, app?.uniqueName).then((value) => ({ scope, value })) : null, [client, settingName, scope]);
  const active = current.data?.scope === scope ? current.data.value : undefined;

  const xml = themeXml(theme);
  const problems = validateTheme(theme);
  const dirty = xml !== savedXml;
  const discard = async () => !dirty || confirm({ title: 'Discard the changes to this theme?', confirmLabel: 'Discard', message: 'They have not been saved to Dataverse.' });
  const load = (t: ThemeModel, isSaved: boolean) => { setTheme(t); setSavedXml(isSaved ? themeXml(t) : ''); setStatus(null); };

  const open = useAction(async (resourceName: string) => {
    if (!await discard()) return;
    const r = resources.data?.find((x) => x.name === resourceName);
    if (!r) throw new Error(`"${resourceName}" is not an XML web resource of this environment.`);
    const o = await ModernThemeService.open(client, r.webresourceid);
    load(o.theme, true); setOpened(o); setOpenName('');
  }, 'The theme could not be opened');
  const fromFile = useAction(async (f: File) => { if (await discard()) { load(parseTheme(await readFileAsText(f)), false); setOpened(null); } }, 'The file could not be opened');

  const save = useAction(async (alsoApply: boolean) => {
    if (alsoApply && !settingName) return;
    const target = opened && !opened.locked ? opened.resource : null;
    const mustSave = !opened || (!opened.locked && (dirty || !alsoApply));
    const mustPublish = mustSave || unpublished === opened?.resource.webresourceid;
    const resourceName = opened?.resource.name ?? name;
    const where = app ? `the app ${app.name}` : `every app in ${env.name} that has no theme of its own`;
    const ok = await confirm({
      title: alsoApply ? `Apply this theme to ${app ? app.name : env.name}?` : target ? 'Update the theme?' : 'Create the theme?', confirmLabel: alsoApply ? 'Apply' : 'Save',
      message: <div className="space-y-2">
        <p>{mustSave ? `${target ? 'Updates' : 'Creates'} and publishes the web resource ${resourceName}. ` : ''}{alsoApply ? `Users of ${where} will see it.` : target ? 'Apps that use this theme will change.' : 'No app uses it until you apply it.'}</p>
        {alsoApply && <p>{active === undefined ? 'The theme in use now could not be read.' : active ? <>In use now: <b>{active}</b>. To go back, open that theme and apply it.</> : 'No custom theme is in use now.'}</p>}
        {alsoApply && !app && publishAll && <Notice tone="warning">All unpublished customizations in this environment are published too, including those of other people.</Notice>}
        {alsoApply && app && <Notice>The app is published too, including other unpublished changes to it.</Notice>}
      </div>,
    });
    if (!ok) return;
    setStatus(null);
    let id = opened?.resource.webresourceid ?? '';
    if (mustSave) {
      id = await ModernThemeService.save(client, theme, { id: target?.webresourceid, name, displayName, solution: solution || undefined });
      setSavedXml(xml); setUnpublished(id);
      setOpened({ resource: target ?? { webresourceid: id, name, displayname: displayName, webresourcetype: 4 } });
      resources.reload();
    }
    if (mustPublish) { await WebResourceService.publish(client, [id]); setUnpublished(''); }
    if (!alsoApply) { notify({ tone: 'success', title: 'Theme saved and published', message: resourceName }); return; }
    const r = await ModernThemeService.apply(client, settingName!, resourceName, { app, solution: solution || undefined, publishAll });
    current.reload();
    setStatus(r.publishError
      ? { tone: 'warning', title: 'Theme applied, but not published', text: `${r.publishError} Publish in the maker portal.` }
      : r.notConfirmed ? { tone: 'warning', title: 'Theme applied, but not confirmed', text: `${r.notConfirmed} Refresh in a moment and check “In use now”.` }
      : { tone: 'success', title: 'Theme applied', text: `Reload the app to see it.${!app && !publishAll ? ' If it does not show, publish all customizations.' : ''}` });
  }, 'The theme was not saved or applied completely');
  const busy = save.busy || open.busy;

  const p = previewPalette(theme);
  const headerBg = theme.headerMode === 'custom' && isHex(theme.header.background ?? '') ? theme.header.background! : p.primary;
  const headerFg = theme.headerMode === 'custom' && isHex(theme.header.foreground ?? '') ? theme.header.foreground! : readableOn(headerBg);
  const pairs = theme.headerMode !== 'custom' ? [] : (['', 'Hover', 'Pressed', 'Selected'] as const).flatMap((s) => {
    const bg = theme.header[`background${s}` as const] ?? ''; const fg = theme.header[`foreground${s}` as const] ?? '';
    return isHex(bg) && isHex(fg) ? [{ label: s || 'Normal', ratio: contrast(bg, fg) }] : [];
  });
  const newName = !opened;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader title="Modern Theme Designer" icon={<Palette className="size-4" />} subtitle={`${env.name} · create a modern theme and apply it to model-driven apps`}
        actions={<>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { resources.reload(); images.reload(); apps.reload(); setting.reload(); current.reload(); }}><RefreshCw /> Refresh</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void discard().then((ok) => { if (ok) { load(NEW_THEME, true); setOpened(null); } })}>New</Button>
          <Button size="sm" variant="outline" disabled={busy || !!problems.length || !!opened?.locked || (newName && !validResourceName(name))} onClick={() => void save.run(false)}>Save</Button>
          <Button size="sm" disabled={busy || !!problems.length || !settingName || (!!opened?.locked && dirty) || (newName && !validResourceName(name))} onClick={() => void save.run(true)}>Save and apply</Button>
        </>} />
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card className="space-y-3 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Open a theme (XML web resource)" className="min-w-64 flex-1"><Input list="ppsc-theme-list" value={openName} aria-label="Open theme" placeholder={resources.loading ? 'Reading…' : 'Type to search'} onChange={(e) => setOpenName(e.target.value)} /></Field>
                <datalist id="ppsc-theme-list">{resources.data?.map((r) => <option key={r.webresourceid} value={r.name}>{r.displayname}</option>)}</datalist>
                <Button variant="outline" disabled={busy || !openName.trim()} onClick={() => void open.run(openName.trim())}>Open</Button>
              </div>
              <FileDrop compact tone="success" label="Theme file" accept={['.xml']} title="Or drop a theme file here, or click to choose it" hint="Theme (.xml)" busy={fromFile.busy} disabled={busy} onFile={(f) => void fromFile.run(f)} />
              <Field label="Solution" error={solutions.error ? 'The solutions could not be read.' : undefined}><Select value={solution} aria-label="Solution" onChange={(e) => setSolution(e.target.value)}><option value="">{opened ? 'Do not add to a solution' : 'Select a solution'}</option>{solutions.data?.map((s) => <option key={s.uniqueName} value={s.uniqueName}>{s.friendlyName} ({s.prefix}_)</option>)}</Select></Field>
              {opened ? <div className="text-[13px]">Editing <b>{opened.resource.name}</b> {dirty && <Badge variant="warning">Not saved</Badge>}</div> : (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Name of the new web resource" error={!prefix ? 'Choose a solution to get the prefix.' : validResourceName(name) ? undefined : 'Use letters, digits, _ . / and -, for example /themes/green.xml'}><PrefixedInput label="Web resource name" prefix={prefix} rest={rest} onChange={setRest} /></Field>
                  <Field label="Display name"><Input value={displayName} aria-label="Display name" onChange={(e) => setDisplayName(e.target.value)} /></Field>
                </div>
              )}
              {opened?.locked && <Notice tone="warning">{opened.locked} You can apply it unchanged, or save a copy: <Button size="xs" variant="link" onClick={() => setOpened(null)}>use as a new theme</Button></Notice>}
            </Card>

            <Card className="p-3">
              <Tabs panelId="modern-theme" value={tab} onChange={setTab} items={[{ value: 'theme', label: 'Theme' }, { value: 'header', label: 'App header' }, { value: 'palette', label: 'Palette', count: Object.values(theme.slots).filter(Boolean).length }, { value: 'xml', label: 'XML' }]} />
              <div className="pt-3" {...tabPanel('modern-theme', tab)}>
                {tab === 'theme' && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ColorField label="Base colour" value={theme.basePaletteColor} fallback="#0F6CBD" onChange={(v) => set({ basePaletteColor: v })} />
                    <div className="self-center"><Checkbox checked={theme.lockPrimary} onChange={(v) => set({ lockPrimary: v })} label="Use exactly this colour (may reduce contrast)" /></div>
                    {([['Vibrancy', 'vibrancy'], ['Hue torsion', 'hueTorsion']] as const).map(([label, key]) => <Field key={key} label={`${label}: ${theme[key]}`} hint={theme.lockPrimary ? undefined : 'Only used with the exact colour'}><input type="range" min={-100} max={100} aria-label={label} disabled={!theme.lockPrimary} value={theme[key]} onChange={(e) => set({ [key]: Number(e.target.value) })} /></Field>)}
                    <Field label="Font" hint="Must be available on the users' devices"><Input value={theme.font} aria-label="Font" placeholder="'Segoe UI', sans-serif" onChange={(e) => set({ font: e.target.value })} /></Field>
                    <Field label="Logo (web resource)" hint="Best size: 156 × 48 pixels"><Input list="ppsc-logo-list" value={theme.logoWebResource} aria-label="Logo" onChange={(e) => set({ logoWebResource: e.target.value })} /><datalist id="ppsc-logo-list">{images.data?.map((r) => <option key={r.webresourceid} value={r.name} />)}</datalist></Field>
                    <Field label="Logo tooltip"><Input value={theme.logoTooltip} aria-label="Logo tooltip" placeholder="Dynamics 365" onChange={(e) => set({ logoTooltip: e.target.value })} /></Field>
                  </div>
                )}
                {tab === 'header' && (
                  <div className="space-y-3">
                    <Field label="App header"><Select value={theme.headerMode} aria-label="App header" onChange={(e) => set({ headerMode: e.target.value as ThemeModel['headerMode'] })}><option value="theme">Theme colours</option><option value="custom">Own colours</option><option value="default">Default of the app (no colour with the refreshed header)</option></Select></Field>
                    {theme.headerMode === 'custom' && <div className="grid gap-3 sm:grid-cols-2">{HEADER_KEYS.map((k) => <ColorField key={k} label={words(k)} optional={k !== 'background'} value={theme.header[k] ?? ''} fallback={k.startsWith('background') ? headerBg : headerFg} onChange={(v) => set({ header: { ...theme.header, [k]: v } })} />)}</div>}
                    {!!pairs.length && <div className="flex flex-wrap gap-2 text-xs">Contrast: {pairs.map((x) => <Badge key={x.label} variant={x.ratio >= 4.5 ? 'success' : 'warning'}>{x.label} {x.ratio.toFixed(1)}:1{x.ratio < 4.5 ? ' (below 4.5)' : ''}</Badge>)}</div>}
                  </div>
                )}
                {tab === 'palette' && <div className="space-y-2"><p className="text-xs text-muted-foreground">Leave a slot empty to let Dataverse calculate it from the base colour.</p><div className="grid gap-3 sm:grid-cols-2">{SLOTS.map((s) => <ColorField key={s} label={words(s)} optional value={theme.slots[s] ?? ''} fallback={p[s]} onChange={(v) => set({ slots: { ...theme.slots, [s]: v } })} />)}</div></div>}
                {tab === 'xml' && <div className="space-y-2"><div className="flex gap-2"><CopyButton value={xml} label="XML" showText /><Button size="xs" variant="outline" onClick={() => downloadText('custom-theme.xml', xml, 'application/xml')}><Download /> Download</Button></div><pre className="overflow-auto rounded bg-secondary p-3 font-mono text-xs" data-testid="theme-xml">{xml}</pre></div>}
              </div>
              {!!problems.length && <Notice tone="danger" className="mt-3">{problems.map((x) => <div key={x}>{x}</div>)}</Notice>}
            </Card>
          </div>

          <div className="space-y-4">
            <Card className="space-y-3 p-3">
              <div className="text-[13px] font-semibold">Apply to</div>
              {setting.error ? <ErrorState title="App settings could not be read" error={setting.error} onRetry={setting.reload} /> : setting.data && !settingName ? <Notice tone="warning" title="This environment has no “Custom theme definition” setting">You can still save the theme and download its XML.</Notice> : (
                <>
                  <Select value={scope} aria-label="Apply to" disabled={busy} onChange={(e) => { setScope(e.target.value); setStatus(null); }}><option value="">Whole environment</option>{apps.data?.map((a) => <option key={a.id} value={a.id}>App: {a.name}</option>)}</Select>
                  <div className="text-xs text-muted-foreground">In use now: {current.error ? 'could not be read' : active === undefined ? 'reading…' : active ? <><b>{active}</b> <Button size="xs" variant="link" disabled={busy || !resources.data} onClick={() => void open.run(active)}>open</Button></> : 'no custom theme'}</div>
                  {!scope && <Checkbox checked={publishAll} onChange={setPublishAll} disabled={busy} label="Publish all customizations afterwards (Microsoft's documented step)" />}
                </>
              )}
              {status && <Notice tone={status.tone} title={status.title}>{status.text}</Notice>}
            </Card>
            <Card className="overflow-hidden">
              <div className="px-3 py-2 text-xs text-muted-foreground">Preview (approximate: the app calculates the final palette)</div>
              <div style={{ fontFamily: theme.font || undefined, color: '#242424', background: '#F5F5F5' }}>
                <div className="flex items-center gap-3 px-3 py-2 text-[13px]" style={theme.headerMode === 'default' ? { background: '#FFFFFF', color: '#242424' } : { background: headerBg, color: headerFg }}><b>{theme.logoTooltip || 'Dynamics 365'}</b><span>Sales Hub</span></div>
                <div className="m-3 space-y-3 rounded bg-white p-3 text-[13px] shadow-sm">
                  <div className="flex gap-4"><span className="border-b-2 pb-1 font-semibold" style={{ borderColor: p.primary }}>Summary</span><span>Details</span></div>
                  <div>Primary contact: <span style={{ color: p.darker10 }} className="underline">Jane Example</span></div>
                  <div className="rounded px-2 py-1" style={{ background: p.lighter70 }}>Selected row</div>
                  <span className="inline-block rounded px-3 py-1.5 font-semibold" style={{ background: p.primary, color: readableOn(p.primary) }}>Save</span>
                </div>
              </div>
              <div className="flex">{SLOTS.map((s) => <div key={s} title={`${words(s)} ${p[s]}`} className="h-8 flex-1" style={{ background: p[s] }} />)}</div>
            </Card>
          </div>
        </div>
      </div>
      {dialog}
    </div>
  );
}
