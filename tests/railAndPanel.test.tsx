import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as page from '../src/injected/pageFunctions';
import { initials, railLabel, startRail } from '../src/content/rail';
import { RAIL_TOOLS } from '../src/shared/railTools';
import { DEFAULT_RAIL_TOOLS, DEFAULT_SETTINGS } from '../src/shared/types/settings';
import { FEATURE_MAP } from '../src/ui/features/registry';
import { readDebugSwitches, withDebugSwitches } from '../src/shared/utils/debugUrl';
import { activeToggles, allTogglesOff, setToggle, type ToggleState } from '../src/shared/services/quickToggles';
import { withRecent } from '../src/shared/services/RecentToolsService';
import { LIST_TOOLS, RECORD_TOOLS, contextTools, targetParams } from '../src/ui/layout/contextTools';
import { samePage } from '../src/apps/popup/usePageFollow';
import { PopupApp } from '../src/apps/popup/PopupApp';
import { CommandPalette } from '../src/ui/layout/CommandPalette';
import { DataTable } from '../src/ui/components/DataTable';
import { Field, Input, Tabs, tabPanel } from '../src/ui/components/ui/primitives';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import type { BackgroundMessage } from '../src/shared/types/messages';
import { makeEnv } from './helpers';

const isolated = <T extends (...a: any[]) => any>(fn: T): T => new Function(`return (${fn.toString()})`)() as T;
const env = makeEnv();
const ID = '11111111-2222-3333-4444-555555555555';

describe('Debug switches in the address', () => {
  const url = 'https://x.crm.dynamics.com/main.aspx?appid=1&etn=account&flags=Other=1,DisableFormHandlers=true#h';
  it('reads, replaces and removes them without touching anything else', () => {
    expect(readDebugSwitches(url)).toEqual(['handlers']);
    const on = withDebugSwitches(url, ['libraries', 'monitor']);
    expect(on).toBe('https://x.crm.dynamics.com/main.aspx?appid=1&etn=account&monitor=true&flags=Other=1,DisableFormLibraries=true#h');
    expect(readDebugSwitches(on)).toEqual(['libraries', 'monitor']);
    expect(withDebugSwitches(on, [])).toBe('https://x.crm.dynamics.com/main.aspx?appid=1&etn=account&flags=Other=1#h');
    expect(readDebugSwitches(url.replace('flags=Other=1,DisableFormHandlers=true', 'flags=DisableFormHandlers%3Dtrue'))).toEqual(['handlers']);
  });
  it('sends the handlers flag once when both script switches are on', () => {
    expect(withDebugSwitches('https://x.crm.dynamics.com/main.aspx', ['handlers', 'businessRules'])).toBe('https://x.crm.dynamics.com/main.aspx?flags=DisableFormHandlers=true');
  });
});

describe('Recent and context tools', () => {
  it('keeps the latest first without repeats, eight at most', () => {
    expect(withRecent(['a', 'b'], 'b')).toEqual(['b', 'a']);
    expect(withRecent([...'abcdefgh'], 'z')).toHaveLength(8);
  });
  const ctx = { tabId: 1, url: '', origin: env.id, isCrmPage: true, hasXrm: true, entityName: 'account' } as any;
  it('offers record tools on a record and query tools on a list, never for another environment', () => {
    expect(contextTools({ ...ctx, recordId: ID }, env.id)).toMatchObject({ kind: 'record', tools: RECORD_TOOLS });
    expect(contextTools(ctx, env.id)).toMatchObject({ kind: 'list', tools: LIST_TOOLS });
    expect(contextTools(ctx, 'https://other')).toBeNull();
    for (const id of [...RECORD_TOOLS, ...LIST_TOOLS]) expect(FEATURE_MAP.has(id), id).toBe(true);
    expect(targetParams('open-list', 'account', ID)).toEqual({ entity: 'account' });
  });
  it('sees a new record or table as another page, but not a form tab or parameter', () => {
    const url = `${env.url}/main.aspx?pagetype=entityrecord&etn=account&id=${ID}`;
    expect(samePage({ ...ctx, url }, { id: 1, url: `${url}&flags=x` })).toBe(true);
    expect(samePage({ ...ctx, url }, { id: 2, url })).toBe(false);
    expect(samePage({ ...ctx, url }, { id: 1, url: `${env.url}/main.aspx?pagetype=entitylist&etn=contact` })).toBe(false);
  });
});

describe('Quick toggles', () => {
  const state = (on: string[]): ToggleState => ({ blur: on.includes('blur'), highlight: on.includes('highlight'), collapse: on.includes('collapse'), logicalNames: on.includes('logicalNames'), godMode: on.includes('godMode'), hasForm: true });
  it('turns everything off, continues past a failure and reports it', async () => {
    let on = ['blur', 'logicalNames', 'godMode'];
    const run = (async (op: string, args: any[] = []) => {
      if (op === 'godMode') throw new Error('form busy');
      if (op === 'toggleLogicalNames') { on = on.filter((x) => x !== 'logicalNames'); return {}; }
      if (args[0] === 'set') on = args[2] ? [...on, args[1]] : on.filter((x) => x !== args[1]);
      return state(on);
    }) as any;
    const end = await allTogglesOff(run);
    expect(activeToggles(end)).toEqual(['godMode']);
    expect(end.error).toBe('form busy');
    expect((await setToggle(run, 'highlight', true)).highlight).toBe(true);
  });
});

describe('Page functions', () => {
  const w = window as any;
  const mk = (name: string, dirty: boolean) => {
    const c: any = { visible: true, getName: () => name, getLabel: () => name.toUpperCase(), getVisible: () => c.visible, setVisible: (v: boolean) => { c.visible = v; }, setFocus: vi.fn(), getParent: () => section };
    return { control: c, attribute: { getName: () => name, getIsDirty: () => dirty, controls: { get: () => c, forEach: (f: any) => f(c) } } };
  };
  const section: any = { visible: true, getName: () => 's', getVisible: () => section.visible, setVisible: (v: boolean) => { section.visible = v; }, getParent: () => null };
  const a = mk('name', true);
  const b = mk('phone', false);
  beforeEach(() => {
    document.body.innerHTML = '<div data-id="name"><input></div><div data-id="phone"><input></div>';
    Element.prototype.scrollIntoView = vi.fn();
    w.Xrm = {
      Utility: { getGlobalContext: () => ({ userSettings: { userName: 'Ann Lee' }, organizationSettings: { uniqueName: 'org' }, getVersion: () => '9.2' }) },
      Page: { data: { entity: { getEntityName: () => 'account', getId: () => `{${ID.toUpperCase()}}`, attributes: { forEach: (f: any) => [a.attribute, b.attribute].forEach(f) } } }, ui: { controls: { forEach: (f: any) => [a.control, b.control].forEach(f) }, tabs: { forEach: () => undefined } } },
    };
  });
  afterEach(() => { isolated(page.pageTweaks)('set', 'highlight', false); isolated(page.pageTweaks)('set', 'blur', false); delete w.Xrm; });

  it('report unsaved field names and labels, never values', async () => {
    expect(await isolated(page.pageRailState)()).toEqual({ ms: expect.any(Number), hasForm: true, userName: 'Ann Lee', orgName: 'org', version: '9.2', entityName: 'account', recordId: ID, dirty: [{ name: 'name', label: 'NAME', control: 'name' }] });
  });
  it('blur and highlight switch on and off and remember only the blur', () => {
    const t = isolated(page.pageTweaks);
    expect(t('set', 'blur', true).blur).toBe(true);
    expect(sessionStorage.getItem('ppsc.blur')).toBe('1');
    expect(t('set', 'highlight', true).highlight).toBe(true);
    expect(document.getElementById('ppsc-highlight-style')!.textContent).toContain('[data-id="name"]');
    expect(document.getElementById('ppsc-highlight-style')!.textContent).not.toContain('phone');
    expect(t('set', 'blur', false).blur).toBe(false);
    expect(t('set', 'highlight', false).highlight).toBe(false);
    expect(document.getElementById('ppsc-blur-style')).toBeNull();
    expect(sessionStorage.getItem('ppsc.blur')).toBeNull();
  });
  it('jump to a field, and show a hidden one only when asked', () => {
    const jump = isolated(page.pageJumpToField);
    expect(jump('name')).toMatchObject({ ok: true });
    expect(a.control.setFocus).toHaveBeenCalled();
    b.control.visible = false;
    section.visible = false;
    expect(jump('phone')).toMatchObject({ ok: false });
    expect(jump('phone', true)).toMatchObject({ ok: true, revealed: ['section', 'field'] });
    expect(jump('nope').ok).toBe(false);
  });
});

describe('Rail', () => {
  it('lists only real tools, and marks as panel tools only those that fit the panel', () => {
    for (const t of RAIL_TOOLS) {
      const f = FEATURE_MAP.get(t.id);
      expect(f, t.id).toBeDefined();
      expect(t.panel, t.id).toBe(!!f!.popup);
      expect(f!.title.startsWith(t.label), t.id).toBe(true);
    }
    for (const id of DEFAULT_RAIL_TOOLS) expect(RAIL_TOOLS.some((t) => t.id === id), id).toBe(true);
  });
  it('makes initials', () => { expect([initials('Ann Lee'), initials('Ann B. Lee (X)'), initials('ann'), initials(undefined)]).toEqual(['AL', 'AL', 'AN', '?']); });

  it('names the environment in capitals', () => {
    expect(railLabel({ name: 'Contoso-dev' })).toBe('CONTOSO-DEV');
  });

  const start = async (settings = {}) => {
    await chrome.storage.local.set({ 'ppsc.environments': [{ ...env, id: location.origin, url: location.origin }], 'ppsc.settings': settings });
    const sent: BackgroundMessage[] = [];
    let blur = false;
    const send = async (m: any) => {
      sent.push(m);
      if (m.type === 'rail.state') return { hasForm: true, userName: 'Ann Lee', entityName: 'account', recordId: ID, dirty: [{ name: 'name', label: '<b>Name</b>', control: 'name' }] };
      if (m.type === 'page.exec' && m.op === 'tweaks') { if (m.args[0] === 'set') blur = m.args[2]; return { hasForm: true, blur, highlight: false, collapse: false, logicalNames: false, godMode: false }; }
      return true;
    };
    let live = true;
    const rail = startRail(() => live, send as any);
    await waitFor(() => expect(rail.root).not.toBeNull());
    return { rail, sent, q: (s: string) => rail.root!.querySelector<HTMLElement>(s)!, stop: () => { live = false; document.getElementById('ppsc-rail')?.remove(); } };
  };

  it('shows unsaved fields and identity, treats labels as text and opens tools', async () => {
    const r = await start();
    await waitFor(() => expect(r.q('[data-key=unsaved]').getAttribute('aria-label')).toBe('1 unsaved field'));
    expect(r.q('.who').textContent).toBe('AL');
    expect(r.q('.cap').textContent).toBe(env.type);
    r.q('[data-key=unsaved]').click();
    expect(r.q('.fly .grow').firstChild!.textContent).toBe('<b>Name</b>');
    r.q('[data-key="tool:find-on-form"]').click();
    expect(r.sent).toContainEqual({ type: 'rail.open', tool: 'find-on-form' });
    r.stop();
  });
  it('switches a toggle, shows it is on and turns all off', async () => {
    const r = await start();
    await waitFor(() => expect(r.q('[data-key=unsaved] .count')).not.toBeNull());
    r.q('[data-key=toggles]').click();
    r.q('[data-key="t:blur"]').click();
    await waitFor(() => expect(r.q('[data-key="t:blur"]').getAttribute('aria-checked')).toBe('true'));
    expect(r.q('[data-key=toggles]').getAttribute('aria-label')).toBe('Quick toggles, 1 on');
    r.q('[data-key=all-off]').click();
    await waitFor(() => expect(r.q('[data-key="t:blur"]').getAttribute('aria-checked')).toBe('false'));
    r.stop();
  });
  it('moves with arrow keys, closes with Escape, and stays away when switched off', async () => {
    const r = await start();
    const cap = r.q('[data-key=env]');
    cap.focus();
    cap.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect((r.rail.root!.activeElement as HTMLElement).dataset.key).toBe('unsaved');
    cap.click();
    r.q('.fly').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(r.q('.fly')).toBeNull();
    await act(async () => { await chrome.storage.local.set({ 'ppsc.settings': { rail: { enabled: false } } }); });
    await waitFor(() => expect(document.getElementById('ppsc-rail')).toBeNull());
    r.stop();
  });
});

const CTX = { tabId: 7, url: `${env.url}/main.aspx?pagetype=entityrecord&etn=account&id=${ID}`, origin: env.url, isCrmPage: true, hasXrm: true, entityName: 'account', recordId: ID };
async function setup(surface: 'popup' | 'panel' | 'console') {
  const sent: any[] = [];
  (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
    sent.push(msg);
    if (msg.type === 'page.context') return { ok: true, data: CTX };
    if (msg.type === 'page.exec') return { ok: true, data: msg.op === 'tweaks' ? { hasForm: true, blur: true, highlight: false, collapse: false, logicalNames: false, godMode: false } : { hasForm: true, dirty: [] } };
    if (msg.type === 'dv.fetch') return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify({ value: [] }), durationMs: 1, via: 'tab-proxy' } };
    return { ok: true, data: true };
  });
  await StorageService.set(StorageKeys.environments, [env]);
  await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
  await act(async () => { await useAppStore.getState().init(surface, { tabId: 7 }); });
  return sent;
}

describe('Side panel', () => {
  beforeEach(() => { (chrome as any).windows = { getCurrent: async () => ({ id: 3 }) }; });
  it('offers context tools, shows active toggles and keeps the panel open when the console opens', async () => {
    const sent = await setup('panel');
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    render(<PopupApp docked />);
    expect(await screen.findByRole('region', { name: 'On this record' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Turn all off (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Blur field values' })).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Open full console/ })); });
    expect(sent.some((m) => m.type === 'console.open')).toBe(true);
    expect(close).not.toHaveBeenCalled();
    close.mockRestore();
  });
  it('opens the tool the rail asked for, once, and remembers it as recent', async () => {
    await setup('panel');
    render(<PopupApp docked />);
    await act(async () => { await StorageService.set(StorageKeys.panelRequest, { tool: 'debug-switches', tabId: 7, windowId: 3, at: Date.now() }, 'session'); });
    expect(await screen.findByText('Load the form without')).toBeInTheDocument();
    expect(useAppStore.getState().recentTools[0]).toBe('debug-switches');
    expect(await StorageService.get(StorageKeys.panelRequest, null, 'session')).toBeNull();
  });
  it('filters tools by name and by what they do', async () => {
    await setup('panel');
    render(<PopupApp docked />);
    const box = await screen.findByPlaceholderText('Filter tools');
    fireEvent.change(box, { target: { value: 'ribbon' } });
    const hits = screen.getByRole('region', { name: 'Matching tools' });
    expect(hits).toHaveTextContent('Explain Command Bar Buttons');
    expect(screen.queryByRole('region', { name: 'Quick toggles' })).toBeNull();
    fireEvent.change(box, { target: { value: 'zzzz' } });
    expect(screen.getByText('No tool found')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: '' } });
    expect(screen.getByText('All tools (including Favourites)')).toBeInTheDocument();
  });
  it('ignores a request meant for another window', async () => {
    await setup('panel');
    render(<PopupApp docked />);
    await act(async () => { await StorageService.set(StorageKeys.panelRequest, { tool: 'debug-switches', windowId: 4, at: Date.now() }, 'session'); });
    expect(screen.queryByText('Load the form without')).toBeNull();
  });
});

describe('Settings', () => {
  it('open in the side panel by default, at normal size', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ popup: { mode: 'dock' }, display: { textSize: 'normal', density: 'comfortable' }, rail: { enabled: true } });
  });
});

describe('Accessibility of shared controls', () => {
  it('Field links label, hint and error to its control', () => {
    const { rerender } = render(<Field label="Name" hint="Your name"><Input /></Field>);
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Your name');
    rerender(<Field label="Name" error="Required"><Input /></Field>);
    expect(screen.getByLabelText('Name')).toBeInvalid();
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Required');
  });
  it('Tabs move with arrow keys and point at their panel', () => {
    function Demo() {
      const [v, setV] = React.useState('a');
      return <><Tabs panelId="p" label="Demo" value={v} onChange={setV} items={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} /><div {...tabPanel('p', v)}>{v}</div></>;
    }
    render(<Demo />);
    const first = screen.getByRole('tab', { name: 'A' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const second = screen.getByRole('tab', { name: 'B' });
    expect(second).toHaveFocus();
    expect(second).toHaveAttribute('aria-selected', 'true');
    expect(first.tabIndex).toBe(-1);
    expect(screen.getByRole('tabpanel', { name: 'B' }).id).toBe(second.getAttribute('aria-controls'));
  });
  it('DataTable rows work by keyboard, say how they are sorted and name their checkboxes', () => {
    const open = vi.fn();
    render(<DataTable rows={[{ n: 'x' }, { n: 'y' }]} rowKey={(r) => r.n} columns={[{ key: 'n', header: 'Name' }]} onRowClick={open} selectable selected={new Set()} onSelectedChange={() => undefined} />);
    const rows = screen.getAllByRole('row').slice(1);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });
    expect(rows[1]).toHaveFocus();
    fireEvent.keyDown(rows[1], { key: 'Enter' });
    expect(open).toHaveBeenCalledWith({ n: 'y' });
    fireEvent.click(screen.getByRole('button', { name: 'Name' }));
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveAttribute('aria-sort', 'ascending');
    expect(screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label'))).toEqual(['Select all rows', expect.stringContaining('x'), expect.stringContaining('y')]);
  });
  it('Ctrl+K is a combobox that names the highlighted result', async () => {
    await setup('console');
    render(<CommandPalette open onOpenChange={() => undefined} onOpenTool={() => undefined} {...({} as any)} />);
    const box = await screen.findByRole('combobox');
    fireEvent.change(box, { target: { value: 'compare' } });
    await waitFor(() => expect(document.getElementById(box.getAttribute('aria-activedescendant')!)).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('listbox').id).toBe(box.getAttribute('aria-controls'));
  });
});
