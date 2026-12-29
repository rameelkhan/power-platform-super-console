import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ModernThemeService, NEW_THEME, SLOTS, contrast, parseTheme, previewPalette, themeXml, validateTheme, type ThemeModel } from '../src/shared/services/ModernThemeService';
import { base64ToUtf8, utf8ToBase64 } from '../src/shared/utils/encoding';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import ModernThemeDesigner from '../src/ui/features/theme/ModernThemeDesigner';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

const APP = { id: guid(70), name: 'Sales', uniqueName: 'new_sales' };
function world(opts: { noSetting?: boolean; ignore?: boolean; failPublish?: boolean; needsPublish?: boolean } = {}) {
  const resources: any[] = [{ webresourceid: guid(60), name: 'new_/themes/old.xml', webresourcetype: 4, content: utf8ToBase64('<CustomTheme basePaletteColor="#00FF00"/>') }];
  const values: Record<string, string> = { '': 'new_/themes/old.xml' }; const actions: string[] = []; let pending: (() => void) | undefined;
  const t = new MockTransport((r) => {
    const url = new URL(r.url); const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1]; const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    if (r.method === 'POST') actions.push(p === 'PublishXml' ? `PublishXml ${body.ParameterXml}` : p);
    if (p === 'settingdefinitions') return json({ value: [{ uniquename: 'Other', displayname: 'Other' }, ...(opts.noSetting ? [] : [{ uniquename: 'CustomThemeDefinition', displayname: 'Custom theme definition' }])] });
    if (p.startsWith('RetrieveSetting(')) { const app = (url.searchParams.get('@a') ?? '').replace(/'/g, ''); return json({ SettingDetail: { Name: 'x', Value: values[app] ?? values[''] ?? null } }); }
    if (p === 'SaveSettingValue') { const set = () => { values[body.AppUniqueName ?? ''] = body.Value; }; if (opts.needsPublish) pending = set; else if (!opts.ignore) set(); return { status: 204 }; }
    if (/^Publish/.test(p) && !opts.failPublish) pending?.();
    if (/^Publish/.test(p)) return opts.failPublish ? dvError(400, 'busy') : { status: 204 };
    if (p.startsWith('appmodules?')) return json({ value: [{ appmoduleid: APP.id, name: APP.name, uniquename: APP.uniqueName }] });
    if (p === 'webresourceset') { resources.push({ webresourceid: guid(61), ...body }); return { status: 204, headers: { 'OData-EntityId': `x/webresourceset(${guid(61)})` } }; }
    const id = p.match(/^webresourceset\(([^)]+)\)/)?.[1];
    if (id) { const w = resources.find((x) => x.webresourceid === id); if (r.method === 'PATCH') { Object.assign(w, body); return { status: 204 }; } return json(w); }
    if (p.startsWith('webresourceset?')) return json({ value: resources.filter((w) => !p.includes("name eq '") || p.includes(`name eq '${w.name}'`)) });
    if (p.startsWith('solutions?')) return json({ value: [{ uniquename: 'core', friendlyname: 'Core', publisherid: { customizationprefix: 'moj' } }, { uniquename: 'other', friendlyname: 'Other', publisherid: { customizationprefix: 'abc' } }] });
    return json({ value: [] });
  });
  return { t, resources, values, actions, client: makeClient(makeEnv(), t) };
}

describe('theme XML', () => {
  it('survives writing and reading, with special characters', () => {
    const t: ThemeModel = { ...NEW_THEME, basePaletteColor: '#12783F', lockPrimary: true, vibrancy: -20, hueTorsion: 5, font: "'Segoe UI', \"A&B\" <x>", logoWebResource: 'new_logo', logoTooltip: 'شركة', slots: { darker70: '#000000', lighter10: '#ABCDEF' }, headerMode: 'custom', header: { background: '#12783F', foregroundHover: '#FFFFFF' } };
    expect(parseTheme(themeXml(t))).toEqual(t);
    for (const headerMode of ['default', 'theme'] as const) expect(parseTheme(themeXml({ ...NEW_THEME, headerMode }))).toEqual({ ...NEW_THEME, headerMode });
  });
  it('reads attribute names in any case and refuses other XML', () => {
    expect(parseTheme('\uFEFF<CustomTheme BasePaletteColor="#00FF00" LockPrimary="True"><AppHeaderColors Background="#111111"/></CustomTheme>')).toMatchObject({ basePaletteColor: '#00FF00', lockPrimary: true, headerMode: 'custom', header: { background: '#111111' } });
    expect(() => parseTheme('<AppHeaderColors/>')).toThrow(/not a modern theme/);
    expect(() => parseTheme('<CustomTheme')).toThrow(/not a modern theme/);
  });
  it('checks colours and ranges, and knows contrast', () => {
    expect(validateTheme(NEW_THEME)).toEqual([]);
    expect(validateTheme({ ...NEW_THEME, basePaletteColor: 'green', vibrancy: 101, slots: { primary: '#12' }, headerMode: 'custom' })).toHaveLength(4);
    expect(contrast('#FFFFFF', '#000000')).toBeCloseTo(21);
    const p = previewPalette({ ...NEW_THEME, slots: { lighter80: '#010203' } });
    expect(Object.keys(p)).toEqual([...SLOTS]);
    expect([p.primary, p.lighter80]).toEqual(['#0F6CBD', '#010203']);
  });
});

describe('saving and applying', () => {
  it('finds the setting in the environment', async () => {
    expect(await ModernThemeService.settingName(world().client)).toBe('CustomThemeDefinition');
    expect(await ModernThemeService.settingName(world({ noSetting: true }).client)).toBeUndefined();
  });
  it('applies to one app and publishes only that app', async () => {
    const w = world();
    expect(await ModernThemeService.apply(w.client, 'CustomThemeDefinition', 'new_t', { app: APP, publishAll: true })).toEqual({});
    expect(w.values).toEqual({ '': 'new_/themes/old.xml', new_sales: 'new_t' });
    expect(w.actions.at(-1)).toContain(`<appmodule>${APP.id}</appmodule>`);
    expect(w.actions).not.toContain('PublishAllXml');
  });
  it('publishes everything only when asked, and reports a value that did not stick or a failed publish', async () => {
    const w = world(); await ModernThemeService.apply(w.client, 'S', 'new_t', { publishAll: false });
    expect(w.actions).toEqual(['SaveSettingValue']);
    expect(await ModernThemeService.apply(world({ ignore: true }).client, 'S', 'new_t', { publishAll: true })).toEqual({ notConfirmed: expect.stringMatching(/still reports/) });
    expect(await ModernThemeService.apply(world({ needsPublish: true }).client, 'S', 'new_t', { app: APP, publishAll: false })).toEqual({});
    expect(await ModernThemeService.apply(world({ failPublish: true }).client, 'S', 'new_t', { publishAll: true })).toEqual({ publishError: 'busy' });
  });
  it('never overwrites a web resource under a new name', async () => {
    const w = world();
    await expect(ModernThemeService.save(w.client, NEW_THEME, { name: 'new_/themes/old.xml', displayName: '' })).rejects.toThrow(/already exists/);
    expect(w.resources).toHaveLength(1);
  });
});

describe('Modern Theme Designer screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  const show = (w: ReturnType<typeof world>) => { const env = makeEnv(); setTransport(w.t); useAppStore.setState({ environments: [env], activeEnvId: env.id }); render(<ModernThemeDesigner />); };
  const pick = async (solution: string) => { await screen.findByRole('option', { name: 'Core (moj_)' }); fireEvent.change(screen.getByLabelText('Solution'), { target: { value: solution } }); };
  it('takes the prefix of a new theme only from the solution', async () => {
    show(world());
    await screen.findByText('new_/themes/old.xml', { selector: 'b' });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await pick('core');
    expect(screen.getByTestId('name-prefix')).toHaveTextContent('moj_');
    fireEvent.change(screen.getByLabelText('Web resource name'), { target: { value: 'moj_/themes/green.xml' } });
    expect(screen.getByLabelText('Web resource name')).toHaveValue('/themes/green.xml');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    await pick('other');
    expect(screen.getByTestId('name-prefix')).toHaveTextContent('abc_');
    expect(screen.getByLabelText('Web resource name')).toHaveValue('/themes/green.xml');
  });
  it('creates a theme and applies it to the environment after confirmation', async () => {
    const w = world(); show(w);
    await screen.findByText('new_/themes/old.xml', { selector: 'b' });
    await pick('core');
    fireEvent.change(screen.getByLabelText('Base colour', { selector: 'input:not([type=color])' }), { target: { value: '#12783F' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save and apply' }));
    const go = await screen.findByRole('button', { name: 'Apply' });
    expect(screen.getByText(/including those of other people/)).toBeInTheDocument();
    expect(w.actions).toEqual([]);
    fireEvent.click(go);
    expect(await screen.findByText('Theme applied')).toBeInTheDocument();
    expect(w.values['']).toBe('moj_/themes/custom-theme.xml');
    expect(base64ToUtf8(w.resources[1].content)).toContain('basePaletteColor="#12783F"');
    expect(w.actions.map((a) => a.split(' ')[0])).toEqual(['webresourceset', 'PublishXml', 'SaveSettingValue', 'PublishAllXml']);
  });
  it('opens the theme in use and updates the same web resource', async () => {
    const w = world(); show(w);
    const open = await screen.findByRole('button', { name: 'open' });
    await screen.findByText('new_/themes/old.xml', { selector: 'b' });
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(open);
    expect(await screen.findByText(/Editing/)).toBeInTheDocument();
    expect(screen.getByLabelText('Base colour', { selector: 'input:not([type=color])' })).toHaveValue('#00FF00');
    fireEvent.change(screen.getByLabelText('Base colour', { selector: 'input:not([type=color])' }), { target: { value: '#0000FF' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Update the theme?');
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
    await vi.waitFor(() => expect(base64ToUtf8(w.resources[0].content)).toContain('#0000FF'));
    expect(w.resources).toHaveLength(1);
  });
  it('publishes again after a failed publish instead of only saying so', async () => {
    const opts = { failPublish: true }; const w = world(opts); show(w);
    await screen.findByText('new_/themes/old.xml', { selector: 'b' });
    await pick('core');
    const save = async (label: string, title: string) => { fireEvent.click(screen.getByRole('button', { name: label })); await screen.findByText(title); fireEvent.click(screen.getAllByRole('button', { name: label === 'Save' ? 'Save' : 'Apply' }).at(-1)!); };
    await save('Save', 'Create the theme?');
    await vi.waitFor(() => expect(w.actions.filter((a) => a.startsWith('PublishXml'))).toHaveLength(1));
    opts.failPublish = false;
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Save and apply' })).toBeEnabled());
    await save('Save and apply', 'Apply this theme to Contoso DEV?');
    expect(await screen.findByText('Theme applied')).toBeInTheDocument();
    expect(w.actions.map((a) => a.split(' ')[0])).toEqual(['webresourceset', 'PublishXml', 'PublishXml', 'SaveSettingValue', 'PublishAllXml']);
  });
  it('disables applying when the environment has no such setting', async () => {
    show(world({ noSetting: true }));
    expect(await screen.findByText(/has no “Custom theme definition” setting/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save and apply' })).toBeDisabled();
  });
});
