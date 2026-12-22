import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MetadataService } from '../src/shared/services/MetadataService';
import { ENHANCED_TYPE, PortalFormService, contentFromValues, roleIdsOfContent, valuesFromContent } from '../src/shared/services/portal/PortalFormService';
import { isRootPageContent } from '../src/shared/services/portal/PortalAuthoring';
import { FORM_COMPONENTS, PortalService } from '../src/shared/services/portal/PortalService';
import { mergeComponents } from '../src/shared/services/portal/PortalSites';

const SITE = '66acea89-014a-4278-b7f8-2c88bb07ebe8';
const ROLE_A = '621a556f-3fc2-49a3-8256-22618619cf70';
const ROLE_B = '430e487a-18ec-f111-84e9-6045bddeff48';
const PERM = 'fb3d2b5e-1ed9-f111-a05b-70a8a52ed4ab';

interface Call { method: string; path: string; body?: any }

/** A fake Dataverse client that records writes and answers reads from a small in-memory table. */
function fake(rows: Record<string, any[]> = {}) {
  const calls: Call[] = [];
  const client: any = {
    env: { id: 'https://t.crm.dynamics.com' }, apiRoot: 'https://t.crm.dynamics.com/api/data/v9.2/',
    get: async (path: string) => {
      calls.push({ method: 'GET', path });
      const m = /^powerpagecomponents\(([0-9a-f-]+)\)/.exec(path);
      if (m) return (rows.powerpagecomponents ?? []).find((r) => r.powerpagecomponentid === m[1]) ?? {};
      return {};
    },
    getAll: async (path: string) => { calls.push({ method: 'GET', path }); return rows[path.split('?')[0]] ?? []; },
    request: async (r: any) => { calls.push({ method: r.method, path: r.path, body: r.body }); return { status: 204, headers: {}, data: {} }; },
    create: async (set: string, body: any) => { calls.push({ method: 'POST', path: set, body }); return 'aaaaaaaa-0000-0000-0000-000000000001'; },
    post: async (path: string, body: any) => { calls.push({ method: 'POST', path, body }); return { status: 204 }; },
    delete: async (path: string) => { calls.push({ method: 'DELETE', path }); return { status: 204 }; },
  };
  return { client, calls };
}

beforeEach(() => {
  vi.spyOn(MetadataService, 'entitySetName').mockImplementation(async (_c, t) => `${t}s`);
  vi.spyOn(MetadataService, 'getManyToOne').mockResolvedValue([
    { ReferencingAttribute: 'mspp_websiteid', ReferencedEntity: 'mspp_website', ReferencingEntityNavigationPropertyName: 'mspp_websiteid' },
    { ReferencingAttribute: 'mspp_parententitypermission', ReferencedEntity: 'mspp_entitypermission', ReferencingEntityNavigationPropertyName: 'mspp_parententitypermission' },
    { ReferencingAttribute: 'mspp_pageid', ReferencedEntity: 'mspp_webpage', ReferencingEntityNavigationPropertyName: 'mspp_pageid' },
    { ReferencingAttribute: 'powerpagesiteid', ReferencedEntity: 'powerpagesite', ReferencingEntityNavigationPropertyName: 'powerpagesiteid' },
  ] as any);
  const all = ['entityname', 'entitylogicalname', 'scope', 'create', 'read', 'write', 'delete', 'append', 'appendto', 'contactrelationship', 'accountrelationship', 'parentrelationship', 'parententitypermission', 'websiteid', 'name', 'pageid', 'description', 'authenticatedusersrole', 'anonymoususersrole', 'isroot'];
  vi.spyOn(MetadataService, 'getAttributes').mockResolvedValue([...all.map((a) => ({ LogicalName: `mspp_${a}` })), { LogicalName: 'modifiedon' }] as any);
});
afterEach(() => vi.restoreAllMocks());

describe('parent page lists only root pages', () => {
  it('uses isroot, then the master page link', () => {
    expect(isRootPageContent({ isroot: true })).toBe(true);
    expect(isRootPageContent({ isroot: false, masterwebpageid: 'x' })).toBe(false);
    expect(isRootPageContent({ masterwebpageid: 'x' })).toBe(false);
    expect(isRootPageContent({})).toBe(true);
    expect(isRootPageContent({ mspp_isroot: 'false' })).toBe(false);
  });
  it('enhanced: page options skip localized copies', async () => {
    const { client } = fake({ powerpagecomponents: [
      { powerpagecomponentid: 'p1', name: 'Home', content: JSON.stringify({ isroot: true }) },
      { powerpagecomponentid: 'p2', name: 'Home (ar)', content: JSON.stringify({ isroot: false, masterwebpageid: 'p1' }) },
    ] });
    vi.spyOn(MetadataService, 'getAttributes');
    expect((await PortalFormService.options(client, 'enhanced', 'webpage', SITE)).map((o) => o.name)).toEqual(['Home']);
  });
  it('tables: the page lookup filters isroot eq true', async () => {
    const { client, calls } = fake({ mspp_webpages: [{ mspp_webpageid: 'p1', mspp_name: 'Home' }] });
    expect((await PortalFormService.options(client, 'mspp', 'webpage', SITE)).map((o) => o.name)).toEqual(['Home']);
    expect(decodeURIComponent(calls[0].path)).toContain('mspp_isroot eq true');
  });
});

describe('Code Studio lists the new components', () => {
  it('offers them for the enhanced model, after the code components', () => {
    const defs = FORM_COMPONENTS.map((d) => ({ ...d }));
    const out = mergeComponents([{ member: { model: 'mspp', id: 's' }, comps: [{ key: 'webtemplate', label: 'Web templates', table: 'webtemplate', hasWebsite: true, fields: [], description: '' }, ...defs] }]);
    expect(out.map((e) => e.def.key)).toEqual(['webtemplate', 'sitemarker', 'entitypermission', 'webrole']);
    expect(out.slice(1).every((e) => !!e.def.form)).toBe(true);
    expect(PortalService.availableComponents).toBeTypeOf('function');
  });
});

describe('enhanced model: content mapping', () => {
  it('reads and writes a table permission, keeping settings the form does not know', () => {
    const existing = { scope: 756150000, entitylogicalname: 'account', entityname: 'Old', read: true, write: false, custom: 'keep', adx_entitypermission_webrole: [ROLE_A] };
    expect(valuesFromContent('entitypermission', 'Old', existing)).toMatchObject({ entityname: 'Old', entitylogicalname: 'account', scope: '756150000', read: 'true', write: 'false', create: 'false' });
    const next = contentFromValues('entitypermission', { entityname: 'New', entitylogicalname: 'contact', scope: '756150004', read: 'true', write: 'true', create: 'false', delete: 'false', append: 'true', appendto: 'true', contactrelationship: '', parententitypermission: '' }, { roles: [ROLE_B] }, existing);
    expect(next).toMatchObject({ scope: 756150004, entitylogicalname: 'contact', entityname: 'New', write: true, append: true, custom: 'keep', adx_entitypermission_webrole: [ROLE_B] });
    expect('contactrelationship' in next).toBe(false);
    expect(roleIdsOfContent({ mspp_entitypermission_webrole: [`{${ROLE_A.toUpperCase()}}`] })).toEqual([ROLE_A]);
  });
});

describe('enhanced model: create and update', () => {
  it('creates a table permission as a component with the roles inside its content', async () => {
    const { client, calls } = fake({ powerpagecomponents: [] });
    const id = await PortalFormService.save(client, 'enhanced', 'entitypermission', SITE, { values: { entityname: 'Contact - Read - Self', entitylogicalname: 'contact', scope: '756150004', read: 'true' }, links: { roles: [ROLE_A] } });
    expect(id).toBe('aaaaaaaa-0000-0000-0000-000000000001');
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('powerpagecomponents');
    expect(post.body).toMatchObject({ name: 'Contact - Read - Self', powerpagecomponenttype: 18, 'powerpagesiteid@odata.bind': `/powerpagesites(${SITE})` });
    expect(JSON.parse(post.body.content)).toMatchObject({ scope: 756150004, entitylogicalname: 'contact', read: true, write: false, adx_entitypermission_webrole: [ROLE_A] });
  });

  it('updates a permission and keeps the unknown settings', async () => {
    const { client, calls } = fake();
    await PortalFormService.save(client, 'enhanced', 'entitypermission', SITE,
      { id: PERM, values: { entityname: 'Renamed', entitylogicalname: 'contact', scope: '756150000' }, links: { roles: [] } },
      { values: {}, links: { roles: [ROLE_A] }, content: { scope: 756150004, keepme: 1, adx_entitypermission_webrole: [ROLE_A] } });
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toBe(`powerpagecomponents(${PERM})`);
    expect(JSON.parse(patch.body.content)).toMatchObject({ scope: 756150000, keepme: 1, adx_entitypermission_webrole: [] });
    expect(patch.body.name).toBe('Renamed');
  });

  it('assigning permissions to a role writes the role into those permissions', async () => {
    const { client, calls } = fake({ powerpagecomponents: [{ powerpagecomponentid: PERM, content: JSON.stringify({ scope: 756150000, adx_entitypermission_webrole: [ROLE_A] }) }] });
    await PortalFormService.save(client, 'enhanced', 'webrole', SITE, { id: ROLE_B, values: { name: 'Staff', authenticatedusersrole: 'false', anonymoususersrole: 'false' }, links: { permissions: [PERM] } }, { values: {}, links: { permissions: [] }, content: {} });
    const patches = calls.filter((c) => c.method === 'PATCH' && c.path === `powerpagecomponents(${PERM})`);
    expect(patches).toHaveLength(1);
    expect(JSON.parse(patches[0].body.content).adx_entitypermission_webrole).toEqual([ROLE_A, ROLE_B]);
  });

  it('requires a name and the required fields', async () => {
    const { client } = fake();
    await expect(PortalFormService.save(client, 'enhanced', 'sitemarker', SITE, { values: { name: '' }, links: {} })).rejects.toThrow(/Name is required/);
    await expect(PortalFormService.save(client, 'enhanced', 'sitemarker', SITE, { values: { name: 'Home' }, links: {} })).rejects.toThrow(/Page is required/);
  });

  it('lists permissions with table and scope', async () => {
    const { client } = fake({ powerpagecomponents: [{ powerpagecomponentid: PERM, name: 'Contact - Self', content: JSON.stringify({ entitylogicalname: 'contact', scope: 756150004 }), modifiedon: '2026-01-01' }] });
    const rows = await PortalFormService.list(client, 'enhanced', 'entitypermission', SITE, '');
    expect(rows[0].extra).toEqual([{ label: 'table', value: 'contact' }, { label: 'scope', value: 'Self' }]);
  });
});

describe('standard / classic tables: create and update', () => {
  it('creates a site marker with its page and website bound', async () => {
    const { client, calls } = fake();
    await PortalFormService.save(client, 'mspp', 'sitemarker', SITE, { values: { name: 'Home', pageid: 'cccccccc-0000-0000-0000-000000000009' }, links: {} });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('mspp_sitemarkers');
    expect(post.body).toMatchObject({ mspp_name: 'Home', 'mspp_pageid@odata.bind': '/mspp_webpages(cccccccc-0000-0000-0000-000000000009)', 'mspp_websiteid@odata.bind': `/mspp_websites(${SITE})` });
  });

  it('saves a permission and links / unlinks its web roles through the N:N relationship', async () => {
    const { client, calls } = fake();
    await PortalFormService.save(client, 'mspp', 'entitypermission', SITE,
      { id: PERM, values: { entityname: 'P', entitylogicalname: 'contact', scope: '756150003', parententitypermission: '', read: 'true' }, links: { roles: [ROLE_B] } },
      { values: {}, links: { roles: [ROLE_A] } });
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toBe(`mspp_entitypermissions(${PERM})`);
    expect(patch.body).toMatchObject({ mspp_entityname: 'P', mspp_scope: 756150003, mspp_read: true, mspp_write: false });
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `mspp_entitypermissions(${PERM})/mspp_parententitypermission/$ref`)).toBe(true); // cleared parent
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/mspp_entitypermission_webrole/$ref'))!.body['@odata.id']).toBe(`https://t.crm.dynamics.com/api/data/v9.2/mspp_webroles(${ROLE_B})`);
    expect(calls.find((c) => c.method === 'DELETE' && c.path.includes('/mspp_entitypermission_webrole/$ref?$id='))!.path).toContain(encodeURIComponent(`mspp_webroles(${ROLE_A})`));
  });

  it('classic uses the adx_ names', async () => {
    const { client, calls } = fake();
    vi.spyOn(MetadataService, 'getAttributes').mockResolvedValue([{ LogicalName: 'adx_name' }, { LogicalName: 'adx_authenticatedusersrole' }, { LogicalName: 'adx_anonymoususersrole' }, { LogicalName: 'adx_description' }, { LogicalName: 'adx_websiteid' }] as any);
    vi.spyOn(MetadataService, 'getManyToOne').mockResolvedValue([{ ReferencingAttribute: 'adx_websiteid', ReferencedEntity: 'adx_website', ReferencingEntityNavigationPropertyName: 'adx_websiteid' }] as any);
    await PortalFormService.save(client, 'adx', 'webrole', SITE, { values: { name: 'Members', authenticatedusersrole: 'true', anonymoususersrole: 'false', description: '' }, links: { permissions: [] } });
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ adx_name: 'Members', adx_authenticatedusersrole: true, adx_anonymoususersrole: false });
    expect('remove' in PortalFormService).toBe(false); // records are never deleted from the Code Studio
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});

describe('component type values (checked on a real site)', () => {
  it('uses the real numbers if the metadata is unavailable', () => {
    expect(ENHANCED_TYPE).toEqual({ sitemarker: ['Site Marker', 13], webrole: ['Web Role', 11], entitypermission: ['Table Permission', 18] });
  });
  it('creates a site marker with its page in the content', async () => {
    const { client, calls } = fake();
    await PortalFormService.save(client, 'enhanced', 'sitemarker', SITE, { values: { name: 'Home', pageid: 'cccccccc-0000-0000-0000-000000000009' }, links: {} });
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.body.powerpagecomponenttype).toBe(13);
    expect(JSON.parse(post.body.content)).toEqual({ pageid: 'cccccccc-0000-0000-0000-000000000009' });
  });
});

