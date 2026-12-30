import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { readAssembly } from '../src/shared/services/plugins/DotNetAssembly';
import { PluginRegistrationService as Reg, planUpdate, validateImage, validateStep, type PluginAssembly, type PluginStep, type PluginType, type StepDraft } from '../src/shared/services/plugins/PluginRegistrationService';
import { AssemblyBackupService } from '../src/shared/services/plugins/AssemblyBackupService';
import { createZip, readZip } from '../src/shared/services/codegen/zip';
import { base64ToBytes } from '../src/shared/utils/encoding';
import { preciseTimestamp } from '../src/shared/utils/browser';
import { setTransport } from '../src/shared/services/clientFactory';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { useAppStore } from '../src/ui/state/appStore';
import { NameChips, StateBadge } from '../src/ui/components/common';
import { toneColor } from '../src/ui/features/automation/AutomationViews';
import { ImageDialog, defaultImageName } from '../src/ui/features/plugins/PluginDialogs';
import PluginRegistration from '../src/ui/features/plugins/PluginRegistration';
import PluginAssemblyBackup from '../src/ui/features/plugins/PluginAssemblyBackup';
import { PLUGIN_DLL_BASE64 } from './fixtures/pluginAssembly';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

const dll = base64ToBytes(PLUGIN_DLL_BASE64);
const asm = (o: Partial<PluginAssembly> = {}): PluginAssembly => ({ id: guid(1), name: 'Contoso.Plugins', version: '1.2.0.0', culture: 'neutral', publicKeyToken: '', isolation: 2, sourceType: 0, managed: false, microsoft: false, ...o });
const step = (o: Partial<PluginStep> = {}): PluginStep => ({ id: guid(30), typeId: guid(20), name: 'S', messageId: guid(40), message: 'Update', table: 'account', stage: 40, mode: 0, rank: 1, filteringAttributes: '', enabled: true, managed: false, description: '', configuration: 'key=1', asyncAutoDelete: false, images: [], ...o });
const type = (typeName: string, n = 20, steps: PluginStep[] = []): PluginType => ({ id: guid(n), typeName, workflow: false, managed: false, steps });
const draft = (o: Partial<StepDraft> = {}): StepDraft => ({ typeId: guid(20), name: 'S', messageId: guid(40), message: 'Update', filterId: guid(41), table: 'account', stage: 20, mode: 0, rank: 1, filteringAttributes: '', description: '', configuration: '', asyncAutoDelete: true, secureConfiguration: '', runAs: '', ...o });
const created = (n: number) => ({ status: 204, bodyText: '', headers: { 'OData-EntityId': `https://x/api/data/v9.2/t(${guid(n)})` } });
const setup = (handler: (path: string, method: string) => any = () => created(99)) => {
  const t = new MockTransport((r) => handler(decodeURIComponent(r.url).split('/api/data/v9.2/')[1], r.method));
  const log = () => t.calls.map((c) => `${c.method} ${decodeURIComponent(c.url).split('/api/data/v9.2/')[1]}`);
  return { t, log, client: makeClient(makeEnv(), t) };
};
const body = (t: MockTransport, i: number) => JSON.parse(t.calls[i].bodyText!);

describe('reading a DLL', () => {
  it('finds the identity and the classes Dataverse can run', async () => {
    const info = await readAssembly(dll);
    expect(info).toMatchObject({ name: 'Contoso.Plugins', version: '1.2.3.4', culture: 'neutral' });
    expect(info.publicKeyToken).toMatch(/^[0-9a-f]{16}$/);
    expect(info.classes).toEqual([
      { typeName: 'Contoso.AccountPlugin', kind: 'plugin' }, { typeName: 'Contoso.Activity1', kind: 'workflow' }, { typeName: 'Contoso.DirectPlugin', kind: 'plugin' },
      { typeName: 'Contoso.FromGeneric', kind: 'plugin' }, { typeName: 'Contoso.Unknown', kind: 'possible', base: 'Shared.PluginCore' },
    ]);
  });
  it('refuses other and cut-off files', async () => {
    for (const b of [new Uint8Array(0), new TextEncoder().encode('MZ but not really a program, only some text that is long enough to look at'), dll.slice(0, 900)]) await expect(readAssembly(b)).rejects.toThrow(/not a \.NET assembly/);
  });
});

describe('updating an assembly', () => {
  /** Dataverse never answers the update; `finished` tells whether it did the work all the same. */
  const silent = async (finished: boolean) => {
    const info = { ...(await readAssembly(dll)), publicKeyToken: '' };
    let sent = false;
    const s = setup((_p, m) => {
      if (m === 'PATCH') { sent = true; return { status: 0, timedOut: true }; }
      if (m === 'GET') return json(sent && finished ? { version: info.version, modifiedon: '2026-12-30T10:05:00Z' } : { version: '1.2.0.0', modifiedon: '2026-12-01T10:00:00Z' });
      return created(9);
    });
    return { ...s, run: Reg.update(s.client, asm(), dll, info, planUpdate(asm(), [type('Gone', 21)], info), []) };
  };
  it('gives Dataverse minutes, and accepts an update that finished without an answer', async () => {
    const s = await silent(true);
    expect(await s.run).toEqual({ failed: [] });
    expect(s.t.calls.find((c) => c.method === 'PATCH')!.timeoutMs).toBe(280_000);
  });
  it('says that the result is not known, and leaves the classes alone, while the update may still run', async () => {
    const s = await silent(false);
    await expect(s.run).rejects.toThrow(/result is not known.*Unregistered for this update: Gone/);
    expect(s.log().filter((l) => l.startsWith('POST'))).toEqual([]);
  });
  it('names the saved DLL with the local time down to the microsecond', () => {
    expect(preciseTimestamp(new Date(2026, 0, 2, 3, 4, 5, 67), 8)).toBe('2026-01-02-03-04-05-067008');
    expect(preciseTimestamp()).toMatch(/^\d{4}(-\d{2}){5}-\d{6}$/);
  });
  it('blocks another assembly, another key, managed and packaged ones, and lost classes that have steps', async () => {
    const info = await readAssembly(dll);
    const same = asm({ publicKeyToken: info.publicKeyToken.toUpperCase() });
    const ok = planUpdate(same, [type('Contoso.AccountPlugin')], info);
    expect(ok.problems).toEqual([]);
    expect(ok.warnings).toEqual([]);
    expect(ok.added.map((c) => c.typeName)).not.toContain('Contoso.AccountPlugin');
    expect(planUpdate({ ...same, version: '1.1.0.0' }, [], info).warnings).toHaveLength(1);
    expect(planUpdate(asm({ name: 'Other', publicKeyToken: 'aa', managed: true, packageId: guid(7) }), [type('Gone', 21, [step()])], info).problems).toHaveLength(5);
  });
  it('unregisters lost classes first and puts them back when Dataverse refuses the file', async () => {
    const info = { ...(await readAssembly(dll)), publicKeyToken: '' };
    const { client, log, t } = setup((_p, m) => (m === 'PATCH' ? dvError(400, 'refused') : created(9)));
    const plan = planUpdate(asm(), [type('Gone', 21)], info);
    await expect(Reg.update(client, asm(), dll, info, plan, plan.added)).rejects.toThrow('refused');
    expect(log()).toEqual([`DELETE plugintypes(${guid(21)})`, `GET pluginassemblies(${guid(1)})?$select=version,modifiedon`, `PATCH pluginassemblies(${guid(1)})`, 'POST plugintypes']);
    expect(body(t, 3)).toMatchObject({ plugintypeid: guid(21), typename: 'Gone' });
  });
});

describe('registering', () => {
  it('creates the assembly and its classes in the solution, and reports a refused class', async () => {
    const info = await readAssembly(dll);
    let n = 0;
    const { client, t } = setup((p) => (p === 'plugintypes' && ++n === 2 ? dvError(400, 'bad class') : created(9)));
    const r = await Reg.register(client, dll, info, info.classes.slice(0, 3), { solution: 'core' });
    expect(r).toEqual({ id: guid(9), failed: ['Contoso.Activity1: bad class'] });
    expect(body(t, 0)).toMatchObject({ name: 'Contoso.Plugins', isolationmode: 2, sourcetype: 0, content: PLUGIN_DLL_BASE64 });
    expect(body(t, 2).workflowactivitygroupname).toBe('Contoso.Plugins (1.2.3.4)');
    expect(t.calls.every((c) => c.headers['MSCRM.SolutionUniqueName'] === 'core')).toBe(true);
  });
  it('checks steps and images before sending', () => {
    expect(validateStep(draft())).toEqual([]);
    expect(validateStep(draft({ mode: 1, rank: 1.5, name: ' ', messageId: '' }))).toHaveLength(4);
    expect(validateStep(draft({ message: 'Create', filteringAttributes: 'name' }))).toHaveLength(1);
    const image = { name: 'i', alias: 'i', type: 0, attributes: '' };
    expect(validateImage(image, step())).toEqual([]);
    expect(validateImage(image, step({ message: 'Create' }))).toHaveLength(1);
    expect(validateImage({ ...image, type: 1 }, step({ stage: 20 }))).toHaveLength(1);
    expect(validateImage(image, step({ message: 'Retrieve' }))).toHaveLength(1);
  });
  it('creates a step, and removes its new secure configuration when the step is refused', async () => {
    const ok = setup();
    await Reg.saveStep(ok.client, draft({ filteringAttributes: 'Name, telephone1 name' }), 'core');
    expect(body(ok.t, 0)).toMatchObject({ filteringattributes: 'name,telephone1', asyncautodelete: false, 'eventhandler_plugintype@odata.bind': `/plugintypes(${guid(20)})`, 'sdkmessagefilterid@odata.bind': `/sdkmessagefilters(${guid(41)})` });
    const bad = setup((p) => (p === 'sdkmessageprocessingsteps' ? dvError(400, 'no') : created(50)));
    await expect(Reg.saveStep(bad.client, draft({ secureConfiguration: 'pw' }))).rejects.toThrow('no');
    expect(bad.log().at(-1)).toBe(`DELETE sdkmessageprocessingstepsecureconfigs(${guid(50)})`);
  });
  it('edits a step without touching its message, and can go back to the calling user', async () => {
    const { client, log, t } = setup();
    await Reg.saveStep(client, draft({ id: guid(30), hadRunAs: true }));
    expect(log()).toEqual([`PATCH sdkmessageprocessingsteps(${guid(30)})`, `DELETE sdkmessageprocessingsteps(${guid(30)})/impersonatinguserid/$ref`]);
    expect(Object.keys(body(t, 0)).some((k) => k.startsWith('sdkmessage'))).toBe(false);
  });
  it('does not guess between users with the same name', async () => {
    const { client } = setup(() => json({ value: [{ systemuserid: guid(1) }, { systemuserid: guid(2) }] }));
    await expect(Reg.saveStep(client, draft({ runAs: 'Ann' }))).rejects.toThrow(/More than one user/);
  });
  it('unregisters steps, then classes, then the assembly', async () => {
    const { client, log } = setup();
    await Reg.unregister(client, [type('A', 20, [step({ secureConfigId: guid(50) })])], asm());
    expect(log().map((l) => l.split('(')[0])).toEqual(['DELETE sdkmessageprocessingsteps', 'DELETE sdkmessageprocessingstepsecureconfigs', 'DELETE plugintypes', 'DELETE pluginassemblies']);
  });
  it('sends nothing in read-only mode', async () => {
    const t = new MockTransport(() => created(1));
    await expect(Reg.setEnabled(makeClient(makeEnv({ readOnly: true }), t), step(), false)).rejects.toThrow();
    expect(t.calls).toHaveLength(0);
  });
});

/** An environment with one custom and one Microsoft assembly. */
const world = (p: string) => {
  if (p.startsWith('pluginassemblies?')) return json({ value: [{ pluginassemblyid: guid(1), name: 'Contoso.Plugins', version: '1.2.3.4', publickeytoken: 'aa', isolationmode: 2, sourcetype: 0, ismanaged: false }, { pluginassemblyid: guid(2), name: 'Microsoft.Crm.Thing', version: '9.0.0.0', publickeytoken: '31bf3856ad364e35', sourcetype: 0, ismanaged: true }] });
  if (p.startsWith(`pluginassemblies(${guid(1)})`)) return json({ content: PLUGIN_DLL_BASE64 });
  if (p.startsWith('pluginassemblies(')) return json({ content: null });
  if (p.startsWith('plugintypes?')) return json({ value: [{ plugintypeid: guid(20), typename: 'Contoso.AccountPlugin' }] });
  if (p.startsWith('sdkmessageprocessingsteps?')) return json({ value: [{ sdkmessageprocessingstepid: guid(30), name: 'On update', stage: 40, mode: 1, rank: 1, statecode: 0, configuration: 'key=secret', _plugintypeid_value: guid(20), _sdkmessageid_value: guid(40), _sdkmessagefilterid_value: guid(41), sdkmessageid: { name: 'Update' }, sdkmessagefilterid: { primaryobjecttypecode: 'account' }, _sdkmessageprocessingstepsecureconfigid_value: guid(50) }] });
  if (p.startsWith('sdkmessageprocessingstepimages?')) return json({ value: [{ sdkmessageprocessingstepimageid: guid(60), name: 'Pre', entityalias: 'pre', imagetype: 0, attributes: 'name', messagepropertyname: 'Target', _sdkmessageprocessingstepid_value: guid(30) }] });
  return json({ value: [] });
};

describe('assembly backup', () => {
  it('writes DLLs and steps to a ZIP, leaves secrets out unless asked, and reports what is missing', async () => {
    const { client, t } = setup(world);
    const items = await AssemblyBackupService.collect(client, await Reg.assemblies(client), true);
    expect(items[1].error).toMatch(/no content/);
    const files = (config: boolean) => new Map(readZip(createZip(AssemblyBackupService.entries(items, 'DEV', config))).map((e) => [e.path, e.content]));
    const text = (config: boolean) => new TextDecoder().decode(files(config).get('Contoso.Plugins_1.2.3.4/registration.json'));
    expect(files(false).get('Contoso.Plugins_1.2.3.4/Contoso.Plugins.dll')).toEqual(dll);
    expect(text(false)).not.toContain('key=secret');
    expect(text(true)).toContain('key=secret');
    expect(JSON.parse(text(false)).types[0].steps[0]).toMatchObject({ message: 'Update', table: 'account', hasSecureConfiguration: true, images: [{ alias: 'pre' }] });
    expect(JSON.parse(new TextDecoder().decode(files(false).get('backup.json'))).assemblies[1]).toMatchObject({ file: null, error: expect.any(String) });
    expect(t.calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('falls back to the plug-in package', async () => {
    const { client } = setup((p) => (p.startsWith('pluginassemblies(') ? json({ content: null }) : p.includes('$value') ? { bodyBase64: btoa('PK\x03\x04x') } : json({ name: 'new_Pack', version: '1.0.0' })));
    expect((await AssemblyBackupService.file(client, asm({ packageId: guid(7) }))).name).toBe('new_Pack.1.0.0.nupkg');
  });
});

describe('plug-in screens', () => {
  const open = async (ui: React.ReactElement) => {
    const env = makeEnv();
    const t = new MockTransport((r) => (r.method === 'GET' ? world(decodeURIComponent(r.url).split('/api/data/v9.2/')[1]) : created(9)));
    setTransport(t);
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(ui);
    return t;
  };
  afterEach(() => { useAppStore.setState({ environments: [], activeEnvId: null }); vi.restoreAllMocks(); });

  it('lists steps and disables one only after confirmation', async () => {
    const t = await open(<PluginRegistration />);
    fireEvent.click(await screen.findByText('Contoso.Plugins'));
    expect(screen.queryByText('Microsoft.Crm.Thing')).toBeNull();
    const step = await screen.findByRole('group', { name: 'Update of account' });
    expect(within(step).getByText('Enabled').className).toContain('text-success');
    expect(within(step).getByText('Stage').nextSibling).toHaveTextContent(/operation|validation/);
    expect(within(within(step).getByRole('list', { name: 'Images' })).getByText('Alias').nextSibling).toHaveTextContent('pre');
    fireEvent.click(screen.getByRole('button', { name: 'Disable step' }));
    expect(t.calls.some((c) => c.method !== 'GET')).toBe(false);
    fireEvent.click((await screen.findAllByRole('button', { name: 'Disable step' })).at(-1)!);
    await waitFor(() => expect(t.calls.filter((c) => c.method === 'PATCH').map((c) => JSON.parse(c.bodyText!))).toEqual([{ statecode: 1, statuscode: 2 }]));
  });
  it('names the assembly, the step and the image with its step in every message', async () => {
    let refuse = false;
    const env = makeEnv();
    setTransport(new MockTransport((r) => (r.method === 'GET' ? world(decodeURIComponent(r.url).split('/api/data/v9.2/')[1]) : refuse ? dvError(400, 'refused') : created(9))));
    await StorageService.set(StorageKeys.environments, [env]);
    useAppStore.setState({ environments: [env], activeEnvId: env.id, notifications: [] });
    render(<PluginRegistration />);
    fireEvent.click(await screen.findByText('Contoso.Plugins'));
    await screen.findByRole('group', { name: 'Update of account' });
    const titles = () => useAppStore.getState().notifications.map((n) => n.title);
    const save = async (button: string | RegExp, said: RegExp) => {
      fireEvent.click(await screen.findByRole('button', { name: button }));
      const dialog = await screen.findByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^(Save|Register|Update)/ }));
      await waitFor(() => expect(titles().join('\n')).toMatch(new RegExp(said.source, 'm')));
    };
    await save('Edit step', /^Step “.+” was updated$/);
    await save(/^Edit image/, /^Image “.+” of step “.+” was updated$/);
    refuse = true;
    await save('Edit step', /^Step “.+” was not updated$/);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await save(/^Edit image/, /^Image “.+” of step “.+” was not updated$/);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: /Register assembly/ }));
    const file = new File([dll as BlobPart], 'x.dll');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => dll.slice().buffer });
    fireEvent.change(await screen.findByLabelText('Assembly file'), { target: { files: [file] } });
    await screen.findByLabelText('Contoso.AccountPlugin');
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(titles()).toContain('Assembly “Contoso.Plugins” was not registered'));
    refuse = false;
    fireEvent.click(screen.getByRole('button', { name: 'Register' }));
    await waitFor(() => expect(titles()).toContain('Assembly “Contoso.Plugins” 1.2.3.4 was registered'));
  });
  it('shows what is switched off in red, and long column lists on request', () => {
    render(<><StateBadge on={false} /><NameChips names="a, b,c" max={2} /><NameChips names="" empty="Any column" /></>);
    expect(screen.getByText('Disabled').className).toContain('text-destructive');
    expect(screen.queryByText('c')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '1 more' }));
    expect(screen.getByText('c')).toBeInTheDocument();
    expect(screen.getByText('Any column')).toBeInTheDocument();
    for (const s of ['Disabled', 'Off', 'Draft', 'Suspended', 'Inactive']) expect(toneColor(s)).toBe(toneColor('failed'));
    expect(toneColor('not loaded')).toBeUndefined();
  });
  it('proposes the usual name for a new image and leaves a typed one alone', async () => {
    const step = { id: 's', message: 'Update', table: 'account', stage: 40, images: [] as any[], name: 'S' } as unknown as PluginStep;
    await open(<ImageDialog client={makeClient(makeEnv(), new MockTransport(() => json({ value: [] })) as any) as any} step={step} onClose={() => undefined} onDone={() => undefined} />);
    const [type, name, alias] = ['Image type', 'Image name', 'Alias'].map((l) => screen.getByLabelText(l));
    expect([name, alias].map((e) => (e as HTMLInputElement).value)).toEqual(['PreImage', 'PreImage']);
    fireEvent.change(type, { target: { value: '1' } });
    expect([name, alias].map((e) => (e as HTMLInputElement).value)).toEqual(['PostImage', 'PostImage']);
    fireEvent.change(alias, { target: { value: 'after' } });
    fireEvent.change(type, { target: { value: '0' } });
    expect([name, alias].map((e) => (e as HTMLInputElement).value)).toEqual(['PreImage', 'after']);
    expect(defaultImageName(0, [{ name: 'preimage', alias: 'x' }])).toBe('PreImage2');
  });
  it('reads a chosen DLL and offers its classes', async () => {
    await open(<PluginRegistration />);
    fireEvent.click(await screen.findByRole('button', { name: /Register assembly/ }));
    const file = new File([dll as BlobPart], 'Contoso.Plugins.dll');
    Object.defineProperty(file, 'arrayBuffer', { value: async () => dll.slice().buffer });
    fireEvent.change(await screen.findByLabelText('Assembly file'), { target: { files: [file] } });
    expect(await screen.findByLabelText('Contoso.AccountPlugin')).toBeChecked();
    expect(screen.getByLabelText('Contoso.Unknown')).not.toBeChecked();
  });
  it('makes a ZIP of the selected assemblies', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await open(<PluginAssemblyBackup />);
    await screen.findByText('Contoso.Plugins');
    fireEvent.click(screen.getAllByRole('checkbox').at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: 'Download ZIP (1)' }));
    expect(await screen.findByText('1 assembly file(s) saved.')).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });
});
