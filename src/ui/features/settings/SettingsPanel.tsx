import * as React from 'react';
import { BROWSER } from '../../../shared/utils/browserInfo';
import { Download, Keyboard, Settings, Upload } from 'lucide-react';
import type { FeatureProps } from '../types';
import { useAppStore } from '../../state/appStore';
import { Button, Card, Field, Input, Kbd, Select, Switch, Tabs } from '../../components/ui/primitives';
import { Notice, PanelHeader } from '../../components/common';
import { ConfigService } from '../../../shared/services/ConfigService';
import { ExportService, ImportService } from '../../../shared/services/ExportService';
import { DEFAULT_SHORTCUTS } from '../../../shared/types/settings';
import { timestampForFile } from '../../../shared/utils/browser';
import { useConfirm } from '../../components/Dialog';

function Row({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 border-b border-border/60 py-2.5 last:border-0">
      <div>
        <div className="text-[13px] font-medium">{title}</div>
        {description && <div className="text-xs text-muted-foreground">{description}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export default function SettingsPanel(_: FeatureProps) {
  const s = useAppStore((x) => x.settings);
  const update = useAppStore((x) => x.updateSettings);
  const notify = useAppStore((x) => x.notify);
  const notifyError = useAppStore((x) => x.notifyError);
  const [tab, setTab] = React.useState<'general' | 'shortcuts' | 'data'>('general');
  const { confirm, dialog } = useConfirm();

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PanelHeader icon={<Settings className="size-5" />} title="Settings" subtitle="Preferences are synchronised between the popup and the full console." />
      <div className="px-4 pt-2">
        <Tabs value={tab} onChange={setTab} items={[{ value: 'general', label: 'General' }, { value: 'shortcuts', label: 'Keyboard shortcuts' }, { value: 'data', label: 'Configuration import/export' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {tab === 'general' && (
          <Card className="max-w-3xl px-4 py-1">
            <Row title="Theme" description="Dark is the default.">
              <Select className="w-32" value={s.theme} onChange={(e) => void update({ theme: e.target.value as typeof s.theme })}>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </Select>
            </Row>
            <Row title="Popup size" description="Auto sizes from your screen resolution. Chromium browsers cap toolbar popups at 800×600 and does not let you drag-resize them, so choose 'Resizable window' to open PPSC quick actions in a window you can stretch freely (size and position are remembered).">
              <Select className="w-48" value={s.popup.mode} onChange={(e) => void update({ popup: { ...s.popup, mode: e.target.value as typeof s.popup.mode } })}>
                <option value="auto">Auto (screen resolution)</option>
                <option value="custom">Custom size</option>
                <option value="window">Resizable window</option>
              </Select>
            </Row>
            {s.popup.mode === 'custom' && (
              <Row title="Custom popup size (px)" description="Width 360–800, height 420–600 (browser limit).">
                <div className="flex items-center gap-1">
                  <Input type="number" className="w-20" min={360} max={800} value={s.popup.width} onChange={(e) => void update({ popup: { ...s.popup, width: Math.min(800, Math.max(360, Number(e.target.value) || 360)) } })} aria-label="Popup width" />
                  ×
                  <Input type="number" className="w-20" min={420} max={600} value={s.popup.height} onChange={(e) => void update({ popup: { ...s.popup, height: Math.min(600, Math.max(420, Number(e.target.value) || 420)) } })} aria-label="Popup height" />
                </div>
              </Row>
            )}
            <Row title="Read-only mode" description="Blocks every PATCH/POST/PUT/DELETE in the central Dataverse client before it is sent.">
              <Switch checked={s.readOnlyMode} onCheckedChange={(v) => void update({ readOnlyMode: v })} label="Read-only mode" />
            </Row>
            <Row title="Default Web API version" description="Used for new environments.">
              <Input className="w-24 font-mono" value={s.defaultApiVersion} onChange={(e) => /^v\d+\.\d+$/.test(e.target.value) && void update({ defaultApiVersion: e.target.value })} />
            </Row>
            <Row title="Request timeout (seconds)">
              <Input type="number" className="w-24" min={5} max={600} value={s.requestTimeoutMs / 1000} onChange={(e) => void update({ requestTimeoutMs: Math.min(600, Math.max(5, Number(e.target.value))) * 1000 })} />
            </Row>
            <Row title="Max retries" description="Only transient errors (429 with Retry-After, 502/503/504 on idempotent requests) are retried.">
              <Input type="number" className="w-24" min={0} max={8} value={s.maxRetries} onChange={(e) => void update({ maxRetries: Math.min(8, Math.max(0, Number(e.target.value))) })} />
            </Row>
            <Row title="Default page size">
              <Input type="number" className="w-24" min={10} max={5000} value={s.pageSize} onChange={(e) => void update({ pageSize: Math.min(5000, Math.max(10, Number(e.target.value))) })} />
            </Row>
            <Row title="Show logical names by default" description="List modules show logical names instead of display names.">
              <Switch checked={s.showLogicalNamesByDefault} onCheckedChange={(v) => void update({ showLogicalNamesByDefault: v })} label="Logical names by default" />
            </Row>
            <Row title="Local operation log size" description="Method, redacted path, status and identity only — never record contents. 0 disables logging.">
              <Input type="number" className="w-24" min={0} max={10000} value={s.operationLogLimit} onChange={(e) => void update({ operationLogLimit: Math.min(10000, Math.max(0, Number(e.target.value))) })} />
            </Row>
          </Card>
        )}

        {tab === 'shortcuts' && (
          <div className="max-w-3xl space-y-3">
            <Notice tone="info" title="Browser-level shortcuts">
              Work everywhere in {BROWSER.name} and are configured at <code className="font-mono">{BROWSER.shortcutsUrl}</code>: Open console (<Kbd>Ctrl+Shift+P</Kbd>), Copy record ID (<Kbd>Alt+Shift+C</Kbd>), Toggle logical names (<Kbd>Alt+Shift+L</Kbd>), All Attributes (<Kbd>Alt+Shift+A</Kbd>), GOD Mode toggle and Form Inspector (unassigned by default). Ctrl+Shift+C / Ctrl+Shift+A were avoided because Chrome uses them for DevTools inspect and tab search.
              <div className="mt-2"><Button size="sm" variant="outline" onClick={() => chrome.tabs.create({ url: BROWSER.shortcutsUrl })}><Keyboard /> Open {BROWSER.name} shortcut settings</Button></div>
            </Notice>
            <Card className="px-4 py-1">
              <div className="py-2 text-xs font-medium text-muted-foreground">In-console shortcuts (mod = Ctrl / ⌘)</div>
              {s.shortcuts.map((sc) => (
                <Row key={sc.id} title={sc.label}>
                  <Input
                    className="w-40 font-mono"
                    value={sc.keys}
                    onChange={(e) => void update({ shortcuts: s.shortcuts.map((x) => (x.id === sc.id ? { ...x, keys: e.target.value.toLowerCase().replace(/\s/g, '') } : x)) })}
                    aria-label={`Shortcut for ${sc.label}`}
                  />
                </Row>
              ))}
              <div className="py-2 text-right">
                <Button size="sm" variant="ghost" onClick={() => void update({ shortcuts: DEFAULT_SHORTCUTS })}>Reset to defaults</Button>
              </div>
            </Card>
          </div>
        )}

        {tab === 'data' && (
          <Card className="max-w-3xl space-y-3 p-4">
            <p className="text-[13px] text-muted-foreground">Export environments, settings, API collections, saved queries, data-filler templates and code drafts. Session data (active impersonation, tokens, secret variables) is never exported.</p>
            <div className="flex gap-2">
              <Button onClick={async () => ExportService.text(`ppsc-config-${timestampForFile()}.json`, await ConfigService.export(), 'application/json')}><Download /> Export configuration</Button>
              {(['merge', 'replace'] as const).map((mode) => (
                <Button
                  key={mode}
                  variant="outline"
                  onClick={async () => {
                    const f = await ImportService.pickText('.json,application/json');
                    if (!f) return;
                    try {
                      const { keys } = ConfigService.parse(f.text);
                      if (!(await confirm({ title: `Import configuration (${mode})?`, message: `${keys.length} section(s) from ${f.name}: ${keys.join(', ')}`, confirmLabel: 'Import' }))) return;
                      await ConfigService.import(f.text, mode);
                      notify({ tone: 'success', title: 'Configuration imported', message: keys.join(', ') });
                    } catch (e) {
                      notifyError('Import failed', e);
                    }
                  }}
                >
                  <Upload /> Import ({mode})
                </Button>
              ))}
            </div>
            <Field label="Build">
              <span className="font-mono text-xs">PPSC {chrome.runtime.getManifest?.().version}</span>
            </Field>
          </Card>
        )}
      </div>
      {dialog}
    </div>
  );
}
