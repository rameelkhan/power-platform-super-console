import { afterEach, describe, expect, it } from 'vitest';
import * as page from '../src/injected/pageFunctions';
import { proxyFetch } from '../src/background/proxyFetch';

/**
 * The page functions are serialised by chrome.scripting, so they must be
 * self-contained. Each test re-creates the function from its source text
 * (exactly what Chrome does) and runs it against a MOCKED Xrm form.
 */
function isolated<T extends (...a: any[]) => any>(fn: T): T {
  return new Function(`return (${fn.toString()})`)() as T;
}

function mockXrm() {
  const labels: Record<string, string> = { name: 'Account Name', telephone1: 'Phone', header_ownerid: 'Owner' };
  const values: Record<string, any> = { name: 'Contoso', telephone1: null, ownerid: null };
  const mkControl = (n: string, attr: string) => ({
    getName: () => n,
    getLabel: () => labels[n],
    setLabel: (l: string) => { labels[n] = l; },
    getVisible: () => true,
    getDisabled: () => n === 'header_ownerid',
    getControlType: () => 'standard',
    getAttribute: () => ({ getName: () => attr }),
    getParent: () => ({ getName: () => 's1', getParent: () => ({ getName: () => 'general' }) }),
  });
  const controls = [mkControl('name', 'name'), mkControl('telephone1', 'telephone1'), mkControl('header_ownerid', 'ownerid')];
  const tabLabel = { general: 'General' } as Record<string, string>;
  const secLabel = { s1: 'Summary' } as Record<string, string>;
  const section = { getName: () => 's1', getLabel: () => secLabel.s1, setLabel: (l: string) => { secLabel.s1 = l; }, getVisible: () => true, controls: { forEach: (f: any) => controls.slice(0, 2).forEach(f) } };
  const tab = { getName: () => 'general', getLabel: () => tabLabel.general, setLabel: (l: string) => { tabLabel.general = l; }, getVisible: () => true, getDisplayState: () => 'expanded', sections: { forEach: (f: any) => f(section) } };
  const attr = (n: string, type: string) => ({
    getName: () => n,
    getAttributeType: () => type,
    getFormat: () => (n === 'telephone1' ? 'phone' : 'text'),
    getValue: () => values[n],
    setValue: (v: any) => { values[n] = v; },
    fireOnChange: () => {},
    getRequiredLevel: () => (n === 'name' ? 'required' : 'none'),
    getSubmitMode: () => 'dirty',
    getIsDirty: () => false,
    getUserPrivilege: () => ({ canRead: true, canUpdate: n !== 'ownerid', canCreate: n !== 'ownerid' }),
    getMaxLength: () => 160,
    controls: { forEach: (f: any) => controls.filter((c) => c.getAttribute().getName() === n).forEach(f), get: (i: number) => controls.filter((c) => c.getAttribute().getName() === n)[i] },
  });
  const attrs = [attr('name', 'string'), attr('telephone1', 'string'), attr('ownerid', 'lookup')];
  const Page = {
    data: {
      entity: { getEntityName: () => 'account', getId: () => '{AAAAAAAA-0000-0000-0000-000000000001}', getIsDirty: () => false, getPrimaryAttributeValue: () => 'Contoso', getEntityReference: () => ({}), attributes: { forEach: (f: any) => attrs.forEach(f) } },
      process: null,
    },
    getAttribute: (n: string) => attrs.find((a) => a.getName() === n) ?? null,
    ui: {
      controls: { forEach: (f: any) => controls.forEach(f) },
      tabs: { forEach: (f: any) => f(tab) },
      navigation: { items: { forEach: () => {} } },
      formSelector: { getCurrentItem: () => ({ getId: () => '{F0000000-0000-0000-0000-000000000000}', getLabel: () => 'Account' }) },
      getFormType: () => 2,
    },
  };
  const Xrm = {
    Page,
    Utility: { getGlobalContext: () => ({ organizationSettings: { organizationId: '{0RG}', uniqueName: 'contoso' }, userSettings: { userId: '{U5ER}', userName: 'John', languageId: 1033, roles: { forEach: (f: any) => f({ id: '{R}', name: 'System Administrator' }) } }, getVersion: () => '9.2' }) },
  };
  (window as any).Xrm = Xrm;
  return { labels, values, tabLabel, secLabel };
}

afterEach(() => {
  delete (window as any).Xrm;
  delete (window as any).__ppscLogicalNames;
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('Injected page functions (mocked Xrm, serialised like chrome.scripting)', () => {
  it('reads the CRM context', () => {
    mockXrm();
    const ctx = isolated(page.pageGetContext)();
    expect(ctx).toMatchObject({ hasXrm: true, entityName: 'account', recordId: 'aaaaaaaa-0000-0000-0000-000000000001', userName: 'John', organizationUniqueName: 'contoso', formName: 'Account' });
    expect(ctx.userRoles).toEqual([{ id: 'r', name: 'System Administrator' }]);
  });

  it('returns hasXrm=false outside model-driven pages', async () => {
    expect(isolated(page.pageGetContext)().hasXrm).toBe(false);
    expect((await isolated(page.pageGetFormSnapshot)()).error).toMatch(/No model-driven form/);
  });

  it('GOD Mode snapshot lists attributes, controls, tabs and required levels (read-only)', async () => {
    const m = mockXrm();
    const snap = await isolated(page.pageGetFormSnapshot)();
    expect(snap.attributes.map((a: any) => a.name)).toEqual(['name', 'telephone1', 'ownerid']);
    expect(snap.attributes[0]).toMatchObject({ requiredLevel: 'required', value: 'Contoso' });
    expect(snap.controls.find((c: any) => c.name === 'header_ownerid').disabled).toBe(true);
    expect(snap.tabs[0].sections[0].name).toBe('s1');
    expect(snap.form.formTypeLabel).toBe('Update');
    expect(m.values.name).toBe('Contoso'); // nothing modified
  });

  it('toggles logical names via setLabel and restores the original labels', async () => {
    const m = mockXrm();
    document.body.innerHTML = '<div role="columnheader" col-id="emailaddress1">Email</div>';
    const toggle = isolated(page.pageToggleLogicalNames);
    const on = await toggle(true);
    expect(on.counts).toMatchObject({ controls: 3, tabs: 1, sections: 1, gridColumns: 1 });
    expect(m.labels.name).toBe('Account Name ⟨name⟩');
    expect(m.labels.header_ownerid).toBe('Owner ⟨ownerid⟩');
    expect(m.tabLabel.general).toBe('General ⟨general⟩');
    expect(document.querySelector('.ppsc-ln-badge')?.textContent).toBe('emailaddress1');
    expect(isolated(page.pageGetLogicalNameState)().enabled).toBe(true);
    await toggle(false);
    expect(m.labels).toMatchObject({ name: 'Account Name', telephone1: 'Phone', header_ownerid: 'Owner' });
    expect(m.tabLabel.general).toBe('General');
    expect(m.secLabel.s1).toBe('Summary');
    expect(document.querySelector('.ppsc-ln-badge')).toBeNull();
    expect(isolated(page.pageGetLogicalNameState)().enabled).toBe(false);
  });

  it('form filler: detects fields, sets values, respects field privileges, clears', async () => {
    const m = mockXrm();
    const info = await isolated(page.pageGetFormFields)();
    expect(info.fields.find((f: any) => f.name === 'telephone1')).toMatchObject({ format: 'phone', hasControl: true, canUpdate: true });
    const r = await isolated(page.pageSetFieldValues)([{ name: 'telephone1', type: 'string', value: '+1-555' }, { name: 'ownerid', type: 'lookup', value: [] }, { name: 'missing', type: 'string', value: 'x' }]);
    expect(r.results).toEqual([{ name: 'telephone1', ok: true }, { name: 'ownerid', ok: false, error: 'Field-level security: no update privilege' }, { name: 'missing', ok: false, error: 'Attribute not on form' }]);
    expect(m.values.telephone1).toBe('+1-555');
    await isolated(page.pageClearFields)(['telephone1']);
    expect(m.values.telephone1).toBeNull();
  });

  it('form structure exposes tabs, sections, controls and header controls', async () => {
    mockXrm();
    const s = await isolated(page.pageGetFormStructure)();
    expect(s.items.map((i: any) => `${i.kind}:${i.name}`)).toEqual(['tab:general', 'section:s1', 'control:name', 'control:telephone1', 'header:header_ownerid']);
  });

  it('proxyFetch is self-contained and reports status/headers/body and timeouts', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (_u: string, init: any) => {
      expect(init.credentials).toBe('include');
      return new Response('{"ok":1}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
    const r = await isolated(proxyFetch)({ requestId: '1', url: 'https://c.crm.dynamics.com/api/data/v9.2/WhoAmI', method: 'GET', headers: {}, timeoutMs: 1000 });
    expect(r).toMatchObject({ status: 200, bodyText: '{"ok":1}', headers: { 'content-type': 'application/json' } });
    globalThis.fetch = ((_u: string, init: any) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))) as any;
    const t = await isolated(proxyFetch)({ requestId: '2', url: 'https://c.crm.dynamics.com/x', method: 'GET', headers: {}, timeoutMs: 10 });
    expect(t).toMatchObject({ status: 0, timedOut: true });
    globalThis.fetch = origFetch;
  });
});
