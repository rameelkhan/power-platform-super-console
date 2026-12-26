import { afterEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import * as page from '../src/injected/pageFunctions';
import { columnValue } from '../src/shared/services/recordEditor/RecordEditorService';
import { encodeQueryValue } from '../src/shared/services/WebApiPlaygroundService';
import { PopupApp } from '../src/apps/popup/PopupApp';
import { FEATURES } from '../src/ui/features/registry';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { makeEnv } from './helpers';

const isolated = <T extends (...a: any[]) => any>(fn: T): T => new Function(`return (${fn.toString()})`)() as T;

function mockForm() {
  const ctl = (name: string, attr: string, visible: boolean, disabled: boolean) => {
    const st = { visible, disabled };
    return {
      st,
      getName: () => name,
      getVisible: () => st.visible,
      setVisible: (v: boolean) => { st.visible = v; },
      getDisabled: () => st.disabled,
      setDisabled: (v: boolean) => { st.disabled = v; },
      getAttribute: () => attrs.find((a) => a.getName() === attr),
    };
  };
  const mkAttr = (name: string, level: string, canUpdate = true) => {
    const st = { level };
    return { st, getName: () => name, getRequiredLevel: () => st.level, setRequiredLevel: (l: string) => { st.level = l; }, getUserPrivilege: () => ({ canRead: true, canUpdate, canCreate: canUpdate }) };
  };
  const attrs = [mkAttr('name', 'required'), mkAttr('secret_salary', 'recommended', false), mkAttr('telephone1', 'none')];
  const controls = [ctl('name', 'name', true, true), ctl('secret_salary', 'secret_salary', false, true), ctl('telephone1', 'telephone1', false, false)];
  const sec = { visible: false, getName: () => 's2', getVisible() { return this.visible; }, setVisible(v: boolean) { this.visible = v; } };
  const tab = { visible: false, state: 'collapsed', getName: () => 'hidden_tab', getVisible() { return this.visible; }, setVisible(v: boolean) { this.visible = v; }, getDisplayState() { return this.state; }, setDisplayState(s: string) { this.state = s; }, sections: { forEach: (f: any) => f(sec) } };
  (window as any).Xrm = {
    Page: {
      data: { entity: { attributes: { forEach: (f: any) => attrs.forEach(f) } } },
      ui: { controls: { forEach: (f: any) => controls.forEach(f) }, tabs: { forEach: (f: any) => f(tab) }, getFormType: () => 2 },
    },
  };
  return { attrs, controls, tab, sec };
}

afterEach(() => {
  delete (window as any).Xrm;
  delete (window as any).__ppscGodMode;
});

describe('GOD Mode page function (mocked Xrm, serialised like chrome.scripting)', () => {
  it('shows all, makes all optional, enables all except field-security-restricted columns, then restores', async () => {
    const m = mockForm();
    const god = isolated(page.pageGodMode);
    const on = await god(true, { showAll: true, optional: true, enableAll: true });
    expect(on.enabled).toBe(true);
    expect(m.controls.every((c) => c.st.visible)).toBe(true);
    expect(m.tab.visible && m.sec.visible).toBe(true);
    expect(m.tab.state).toBe('expanded');
    expect(m.attrs.map((a) => a.st.level)).toEqual(['none', 'none', 'none']);
    expect(m.controls[0].st.disabled).toBe(false); // name unlocked
    expect(m.controls[1].st.disabled).toBe(true); // FLS: no update privilege → kept read-only
    expect(on.restricted).toEqual(['secret_salary']);
    expect(on.counts).toMatchObject({ shown: 2, tabs: 1, sections: 1, optional: 2, enabled: 1 });
    expect(isolated(page.pageGodModeState)().enabled).toBe(true);

    const off = await god(false);
    expect(off.enabled).toBe(false);
    expect(m.controls.map((c) => [c.st.visible, c.st.disabled])).toEqual([[true, true], [false, true], [false, false]]);
    expect(m.attrs.map((a) => a.st.level)).toEqual(['required', 'recommended', 'none']);
    expect(m.tab.visible).toBe(false);
    expect(m.tab.state).toBe('collapsed');
    expect(m.sec.visible).toBe(false);
    expect(isolated(page.pageGodModeState)().enabled).toBe(false);
  });

  it('honours individual options and reports when no form is open', async () => {
    const m = mockForm();
    await isolated(page.pageGodMode)(true, { showAll: false, optional: true, enableAll: false });
    expect(m.controls[2].st.visible).toBe(false);
    expect(m.controls[0].st.disabled).toBe(true);
    expect(m.attrs[0].st.level).toBe('none');
    delete (window as any).Xrm;
    expect((await isolated(page.pageGodMode)(true)).error).toMatch(/No model-driven form/);
  });
});

describe('All Attributes values', () => {
  const rec = {
    _createdby_value: 'aaaaaaaa-0000-0000-0000-000000000001',
    '_createdby_value@OData.Community.Display.V1.FormattedValue': 'eservice.stg01',
    '_createdby_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'systemuser',
    _ownerid_value: 'bbbbbbbb-0000-0000-0000-000000000002',
    '_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'team',
    industrycode: 3,
    'industrycode@OData.Community.Display.V1.FormattedValue': 'Consulting',
  };
  it('lookups return the GUID; their …name column returns the display name', () => {
    expect(columnValue({ logicalName: 'createdby', valueKind: 'lookup' }, rec)).toEqual({ raw: 'aaaaaaaa-0000-0000-0000-000000000001', formatted: 'eservice.stg01' });
    expect(columnValue({ logicalName: 'createdbyname', valueKind: 'readonly', attributeOf: 'createdby' }, rec)).toMatchObject({ raw: 'eservice.stg01', derived: 'createdby (display name)' });
    expect(columnValue({ logicalName: 'createdbyyominame', valueKind: 'readonly', attributeOf: 'createdby' }, rec).raw).toBe('eservice.stg01');
    expect(columnValue({ logicalName: 'owneridtype', valueKind: 'readonly', attributeOf: 'ownerid' }, rec)).toMatchObject({ raw: 'team', derived: 'ownerid (target table)' });
  });
  it('choices return the integer; their …name column returns the label', () => {
    expect(columnValue({ logicalName: 'industrycode', valueKind: 'choice' }, rec)).toEqual({ raw: 3, formatted: 'Consulting' });
    expect(columnValue({ logicalName: 'industrycodename', valueKind: 'readonly', attributeOf: 'industrycode' }, rec).raw).toBe('Consulting');
  });
  it('null stays null when no annotation exists', () => {
    expect(columnValue({ logicalName: 'parentaccountidname', valueKind: 'readonly', attributeOf: 'parentaccountid' }, { _parentaccountid_value: null }).raw).toBeNull();
  });
});

describe('Playground query encoding', () => {
  it('keeps OData syntax readable in nested $expand options', () => {
    expect(encodeQueryValue('a_rel($select=x,y;$filter=z eq 1)')).toBe('a_rel($select=x,y;$filter=z%20eq%201)');
    expect(encodeQueryValue("name eq 'A&B #1+2'")).toBe("name%20eq%20'A%26B%20%231%2B2'");
  });
});

describe('Popup shows every tool', () => {
  it('renders a tile for every registered feature (panel or console link)', async () => {
    (chrome.runtime.sendMessage as any).mockImplementation(async () => ({ ok: true, data: { tabId: -1, url: '', origin: '', isCrmPage: false, hasXrm: false } }));
    const env = makeEnv();
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('popup'); });
    render(<PopupApp />);
    const labels = screen.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter(Boolean) as string[];
    const alias: Record<string, string> = { 'copy-id': 'All IDs', 'logical-name-display': 'Logical Names (Toggle)', 'god-mode': 'GOD Mode', 'playground': 'Web API Quick Request', 'record-cloner': 'Record Clone', 'logical-names': 'Logical Names Explorer', 'diagnostics': 'Diagnostics', 'env-vars': 'Environment Variables', 'plugin-traces': 'Plugin Trace Logs', 'all-attributes': 'All Attributes' };
    for (const f of FEATURES) expect(labels, f.id).toContain(alias[f.id] ?? f.title);
    expect(labels).toEqual(expect.arrayContaining(['Form Inspector', 'GOD Mode', 'Translation Manager', 'Settings', 'JavaScript Manager']));
  });
});
