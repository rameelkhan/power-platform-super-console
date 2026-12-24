import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { ConsoleShell } from '../src/ui/layout/ConsoleShell';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { CATEGORIES, FEATURES } from '../src/ui/features/registry';
import { placeholderForAttribute, placeholdersForTable, placeholdersToText } from '../src/shared/services/emailTemplate/EmailTemplateService';
import { PortalSecurityService, describeLogic, mapPermission, parseScope, permissionsForRoles, permissionsForTable, parseContent, type PagesSecurity } from '../src/shared/services/portal/PortalSecurityService';
import { buildUserRoleIndex, grantsOfUser, mergeMatrices, usersForTable } from '../src/shared/services/security/UserSecurityService';
import type { RoleInfo, RoleMatrix, TableRoleRow } from '../src/shared/services/security/SecurityRoleService';
import { readIntersect } from '../src/shared/services/security/UserSecurityService';
import { DataverseError } from '../src/shared/dataverse/errors';
import { pickSite } from '../src/ui/features/portalSecurity/shared';
import { tableStats } from '../src/ui/features/portalSecurity/PagesTablePermissions';
import { makeEnv } from './helpers';

const attr = (o: Record<string, unknown>) => ({ MetadataId: 'x', SchemaName: 'x', ...o }) as any;

describe('Email template placeholders', () => {
  it('uses /@name for lookups and choices, /@date and /@time for dates, plain for text', () => {
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'parentcustomerid', AttributeType: 'Customer' }))!.placeholder).toBe('{!contact:parentcustomerid/@name;}');
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'gendercode', AttributeType: 'Picklist' }))!.placeholder).toBe('{!contact:gendercode/@name;}');
    const d = placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'birthdate', AttributeType: 'DateTime' }))!;
    expect(d.variants.map((v) => v.text)).toEqual(['{!contact:birthdate/@date;}', '{!contact:birthdate/@time;}']);
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'firstname', AttributeType: 'String', DisplayName: { UserLocalizedLabel: { Label: 'First Name' } } }))).toMatchObject({ placeholder: '{!contact:firstname;}', displayName: 'First Name', type: 'Text' });
    expect(placeholderForAttribute('x', 'X', attr({ LogicalName: 'tags', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } }))!.placeholder).toBe('{!x:tags/@name;}');
  });
  it('skips ids, files, companion name columns and unreadable columns', () => {
    const rows = placeholdersForTable('contact', 'Contact', [
      attr({ LogicalName: 'contactid', AttributeType: 'Uniqueidentifier' }), attr({ LogicalName: 'entityimage', AttributeType: 'Image' }),
      attr({ LogicalName: 'owneridname', AttributeType: 'String', AttributeOf: 'ownerid' }), attr({ LogicalName: 'secret', AttributeType: 'String', IsValidForRead: false }),
      attr({ LogicalName: 'lastname', AttributeType: 'String' }),
    ]);
    expect(rows.map((r) => r.column)).toEqual(['lastname']);
    expect(placeholdersToText(rows)).toContain('# Contact (contact)');
  });
});

describe('Power Pages permissions', () => {
  const sec: PagesSecurity = {
    model: 'mspp', siteId: 's', roles: [{ id: 'r1', name: 'Admin', authenticated: false, anonymous: false }, { id: 'r2', name: 'Authenticated Users', authenticated: true, anonymous: false }],
    permissions: [
      { ...mapPermission('p1', 'Cases global', { mspp_entitylogicalname: 'Incident', mspp_scope: 756150000, mspp_read: true, mspp_write: true }), roleIds: ['r1', 'r2'] },
      { ...mapPermission('p2', 'Case notes', { mspp_entitylogicalname: 'annotation', mspp_scope: 756150003, mspp_read: true, _mspp_parententitypermission_value: 'P1', mspp_parentrelationship: 'incident_notes' }), roleIds: ['r1'] },
    ],
  };
  it('reads scope numbers and labels', () => {
    expect(parseScope(756150001)).toBe('Contact'); expect(parseScope('756150004')).toBe('Self'); expect(parseScope('Account access')).toBe('Account'); expect(parseScope(5)).toBe('Unknown');
  });
  it('maps classic and enhanced shapes and describes the logic', () => {
    const byId = new Map(sec.permissions.map((p) => [p.id, p]));
    expect(sec.permissions[0]).toMatchObject({ table: 'incident', scope: 'Global', verbs: { read: true, write: true, create: false } });
    expect(describeLogic(sec.permissions[1], byId)).toBe('Parent · child of “Cases global” · relationship incident_notes');
    const enh = mapPermission('e1', 'X', parseContent('{"entitylogicalname":"contact","scope":756150004,"read":true,"appendto":true}'));
    expect(enh).toMatchObject({ table: 'contact', scope: 'Self', verbs: { read: true, appendTo: true } });
  });
  it('finds permissions by table and by role', () => {
    expect(permissionsForTable(sec, 'INCIDENT')[0].roles.map((r) => r.name)).toEqual(['Admin', 'Authenticated Users']);
    expect(permissionsForRoles(sec, ['r2']).map((x) => x.permission.id)).toEqual(['p1']);
    expect(permissionsForRoles(sec, ['r1']).map((x) => x.permission.table)).toEqual(['annotation', 'incident']);
  });
});

describe('Dataverse user security', () => {
  const role = (id: string, name: string): RoleInfo => ({ roleid: id, name, businessUnitId: 'b', rootId: id, managed: false });
  const matrix = (r: RoleInfo, perms: Record<string, Record<string, any>>): RoleMatrix => ({ role: r, others: [], totalPrivileges: 0, tables: Object.entries(perms).map(([t, p]) => ({ table: t, displayName: t, custom: false, perms: p })) });
  const idx = buildUserRoleIndex({
    users: [{ id: 'u1', name: 'Ann', disabled: false }, { id: 'u2', name: 'Bob', disabled: false }, { id: 'u3', name: 'Cy', disabled: false }],
    roles: [role('r1', 'Sales'), role('r2', 'Support')], teams: [{ id: 't1', name: 'Helpdesk' }],
    userRoles: [{ systemuserid: 'u1', roleid: 'r1' }], memberships: [{ systemuserid: 'u2', teamid: 't1' }], teamRoles: [{ teamid: 't1', roleid: 'r2' }],
  });
  it('knows direct roles and roles through teams', () => {
    expect(grantsOfUser(idx, 'u1').map((g) => [g.role.name, g.via])).toEqual([['Sales', 'direct']]);
    expect(grantsOfUser(idx, 'u2').map((g) => g.role.name)).toEqual(['Support']);
    expect(grantsOfUser(idx, 'u3')).toEqual([]);
  });
  it('merges roles with the highest level winning', () => {
    const m = mergeMatrices([matrix(role('r1', 'Sales'), { account: { Read: 'Local', Write: 'Basic' } }), matrix(role('r2', 'Support'), { account: { Read: 'Global' }, contact: { Read: 'Basic' } })]);
    expect(m.find((r) => r.table === 'account')).toMatchObject({ perms: { Read: 'Global', Write: 'Basic' }, grantedBy: { Read: ['Support'], Write: ['Sales'] } });
    expect(m.map((r) => r.table)).toEqual(['account', 'contact']);
  });
  it('lists users with access to a table, directly or through a team', () => {
    const rows: TableRoleRow[] = [{ role: role('r1', 'Sales'), perms: { Read: 'Local' } }, { role: role('r2', 'Support'), perms: { Read: 'Global', Delete: 'Basic' } }];
    const users = usersForTable(rows, idx);
    expect(users.map((u) => u.user.name)).toEqual(['Ann', 'Bob']);
    expect(users[1]).toMatchObject({ perms: { Read: 'Global', Delete: 'Basic' }, sources: ['Support (team Helpdesk)'] });
  });
});

describe('Tool grouping and collapsible sections', () => {
  beforeEach(async () => {
    localStorage.clear();
    const env = makeEnv();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => (msg.type === 'page.context' ? { ok: true, data: { tabId: 1, url: env.url, origin: env.url, isCrmPage: false, hasXrm: false } } : { ok: true, data: { status: 200, statusText: 'OK', headers: {}, bodyText: '{"value":[]}', durationMs: 1, via: 'tab-proxy' } }));
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('console'); });
  });
  it('has a Power Pages section with all Power Pages tools', () => {
    expect(CATEGORIES).toContain('Power Pages');
    const ids = FEATURES.filter((f) => f.category === 'Power Pages').map((f) => f.id).sort((a, b) => a.localeCompare(b));
    expect(ids).toEqual(['portal-editor', 'portal-mover', 'pp-access-checker', 'pp-contact-access', 'pp-role-permissions', 'pp-table-permissions']);
  });
  it('collapses and expands one section, all sections, and remembers the choice', () => {
    const { unmount } = render(<ConsoleShell />);
    const nav = screen.getByRole('navigation', { name: 'Tools' });
    const toggle = (name: string) => Array.from(nav.querySelectorAll('button[aria-expanded]')).find((b) => b.textContent?.startsWith(name)) as HTMLElement;
    expect(toggle('Power Pages').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle('Power Pages'));
    expect(toggle('Power Pages').getAttribute('aria-expanded')).toBe('false');
    expect(toggle('Metadata').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getAllByRole('button', { name: 'Collapse all sections' })[0]);
    expect(Array.from(nav.querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    unmount();
    render(<ConsoleShell />); // state survives a reload
    expect(Array.from(screen.getByRole('navigation', { name: 'Tools' }).querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'false')).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Expand all sections' })[0]);
    expect(Array.from(screen.getByRole('navigation', { name: 'Tools' }).querySelectorAll('button[aria-expanded]')).every((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true);
  });
});

describe('Round 2 fixes', () => {
  it('email placeholders carry a placeholder type and a sample result', () => {
    const d = placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'birthdate', AttributeType: 'DateTime' }))!;
    expect(d.variants.map((v) => [v.label, v.sample])).toEqual([['Date', '12/22/2026'], ['Time', '2:30 PM']]);
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'emailaddress1', AttributeType: 'String' }))!.variants[0]).toMatchObject({ label: 'Text value', sample: 'jane.doe@contoso.com' });
    expect(placeholderForAttribute('contact', 'Contact', attr({ LogicalName: 'parentcustomerid', AttributeType: 'Customer' }))!.variants[0]).toMatchObject({ label: 'Name of the related record', sample: 'Contoso Ltd' });
    expect(placeholderForAttribute('x', 'X', attr({ LogicalName: 'revenue', AttributeType: 'Money' }))!.variants[0].sample).toBe('$1,250.00');
    expect(placeholdersToText(placeholdersForTable('contact', 'Contact', [attr({ LogicalName: 'lastname', AttributeType: 'String' })]))).toContain('{!contact:lastname;}  →  Doe');
  });
  it('falls back to the next entity-set name when one answers 404', async () => {
    const asked: string[] = [];
    const client: any = {
      env: { id: 'e-fallback' },
      get: async () => { throw new Error('no metadata'); },
      request: async ({ path }: { path: string }) => {
        asked.push(path.split('?')[0]);
        if (!path.startsWith('teammemberships?')) throw new DataverseError('Resource not found for the segment', { status: 404 });
        return { data: { value: [{ systemuserid: 'u1', teamid: 't1' }] } };
      },
    };
    const rows = await readIntersect<any>(client, 'teammembership', 'systemuserid,teamid', 100);
    expect(rows).toEqual([{ systemuserid: 'u1', teamid: 't1' }]);
    expect(asked).toEqual(['teammemberships']);
    asked.length = 0;
    await readIntersect(client, 'teammembership', 'systemuserid,teamid', 100); // remembered
    expect(asked).toEqual(['teammemberships']);
    const gone: any = { env: { id: 'e-gone' }, get: async () => { throw new Error('x'); }, request: async () => { throw new DataverseError('nope', { status: 404 }); } };
    await expect(readIntersect(gone, 'teamroles', 'teamid,roleid', 10)).rejects.toBeInstanceOf(DataverseError);
  });
  it('summarises tables that have permissions', () => {
    const sec: PagesSecurity = { model: 'mspp', siteId: 's', roles: [], permissions: [
      { ...mapPermission('a', 'A', { mspp_entitylogicalname: 'account', mspp_scope: 756150000, mspp_read: true }), roleIds: ['r1', 'r2'] },
      { ...mapPermission('b', 'B', { mspp_entitylogicalname: 'account', mspp_scope: 756150002, mspp_read: true }), roleIds: ['r1'] },
      { ...mapPermission('c', 'C', { mspp_entitylogicalname: 'contact', mspp_scope: 756150004, mspp_read: true }), roleIds: [] },
    ] };
    expect(tableStats(sec, new Map([['account', 'Account']]))).toEqual([
      { table: 'account', display: 'Account', permissions: 2, roles: 2, scopes: ['Global', 'Account'] },
      { table: 'contact', display: 'contact', permissions: 1, roles: 0, scopes: ['Self'] },
    ]);
  });
  it('sidebar search filters tools and hides empty sections', () => {
    const env = makeEnv();
    void env;
    localStorage.clear();
    render(<ConsoleShell />);
    const nav = screen.getByRole('navigation', { name: 'Tools' });
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a tool' }), { target: { value: 'web role' } });
    const headers = Array.from(nav.querySelectorAll('button[aria-expanded]')).map((b) => b.textContent);
    expect(headers).toEqual(['Power Pages']);
    expect(nav.textContent).toContain('Web Role Permissions');
    expect(nav.textContent).not.toContain('Environment Variables');
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a tool' }), { target: { value: 'zzzz' } });
    expect(nav.textContent).toContain('No tool matches');
  });
});

describe('Power Pages security: one mspp_ model', () => {
  const fake = (calls: string[]) => ({
    request: async ({ path }: { path: string }) => {
      calls.push(path);
      if (path.startsWith('mspp_webroles?')) return { data: { value: [
        { mspp_webroleid: 'R1', mspp_name: 'Authenticated Users', mspp_authenticatedusersrole: true, mspp_anonymoususersrole: false },
        { mspp_webroleid: 'R2', mspp_name: 'Anonymous Users', mspp_authenticatedusersrole: false, mspp_anonymoususersrole: true },
      ] } };
      if (path.startsWith('mspp_entitypermissions?')) return { data: { value: [{ mspp_entitypermissionid: 'P1', mspp_entityname: 'Case', mspp_entitylogicalname: 'incident', mspp_read: true, mspp_scope: 756150000, statecode: 0 }] } };
      if (path.includes('/mspp_entitypermission_webrole')) return { data: { value: path.startsWith('mspp_webroles(R1)') || path.startsWith('mspp_webroles(r1)') ? [{ mspp_entitypermissionid: 'P1' }] : [] } };
      return { data: { value: [] } };
    },
  }) as any;
  it('reads the flags from mspp_authenticatedusersrole / mspp_anonymoususersrole, for the enhanced model too', async () => {
    for (const model of ['mspp', 'enhanced'] as const) {
      const calls: string[] = [];
      const sec = await PortalSecurityService.load(fake(calls), model, '11111111-1111-1111-1111-111111111111');
      expect(sec.source).toBe('tables');
      expect(sec.roles.find((r) => r.name === 'Authenticated Users')).toMatchObject({ authenticated: true, anonymous: false });
      expect(sec.roles.find((r) => r.name === 'Anonymous Users')).toMatchObject({ authenticated: false, anonymous: true });
      expect(calls.some((c) => c.includes('powerpagecomponent'))).toBe(false);
    }
  });

  it('works when the mspp_ virtual tables cannot be navigated: links and contacts come through powerpagecomponent', async () => {
    const client = {
      env: { id: 'https://t2.crm.dynamics.com' },
      get: async (path: string) => (path.startsWith('contacts(') ? { _parentcustomerid_value: null } : { value: [] }),
      request: async ({ path }: { path: string }) => {
        if (path.startsWith('mspp_webroles?')) return { data: { value: [{ mspp_webroleid: 'r1', mspp_name: 'Members', mspp_authenticatedusersrole: true, mspp_anonymoususersrole: false }] } };
        if (path.startsWith('mspp_entitypermissions?')) return { data: { value: [{ mspp_entitypermissionid: 'p1', mspp_entityname: 'Cases', mspp_entitylogicalname: 'incident', mspp_read: true, mspp_scope: 756150005, statecode: 0 }] } };
        if (path.startsWith('mspp_webroles(')) throw new DataverseError('no nav', { status: 404 });
        if (path.startsWith('powerpagecomponents(r1)/powerpagecomponent_powerpagecomponent')) return { data: { value: [{ powerpagecomponentid: 'p1' }] } };
        if (path.startsWith('contacts(cccccccc-0000-0000-0000-000000000001)/mspp_webrole_contact')) throw new DataverseError('no nav', { status: 404 });
        if (path.startsWith('contacts(cccccccc-0000-0000-0000-000000000001)/powerpagecomponent_mspp_webrole_contact')) return { data: { value: [{ powerpagecomponentid: 'r1' }] } };
        return { data: { value: [] } };
      },
    } as any;
    const sec = await PortalSecurityService.load(client, 'mspp', '11111111-1111-1111-1111-111111111111');
    expect(sec.permissions[0]).toMatchObject({ scope: 'Custom', roleIds: ['r1'] });
    expect(sec.roles[0]).toMatchObject({ authenticated: true });
    const r = await PortalSecurityService.contactRoles(client, sec, 'cccccccc-0000-0000-0000-000000000001');
    expect(r.direct.map((x) => x.name)).toEqual(['Members']);
  });

  it('takes the permission -> role links from the permission content and skips inactive roles (real site shape)', async () => {
    const calls: string[] = [];
    const client = {
      env: { id: 'https://t.crm.dynamics.com' }, get: async () => ({}),
      request: async ({ path }: { path: string }) => {
        calls.push(path);
        if (path.startsWith('mspp_webroles?')) { expect(decodeURIComponent(path)).toContain('statecode eq 0'); return { data: { value: [{ mspp_webroleid: '621a556f-3fc2-49a3-8256-22618619cf70', mspp_name: 'Authenticated Users', mspp_authenticatedusersrole: true, mspp_anonymoususersrole: false }] } }; }
        if (path.startsWith('mspp_entitypermissions?')) return { data: { value: [{ mspp_entitypermissionid: 'fb3d2b5e-1ed9-f111-a05b-70a8a52ed4ab', mspp_entityname: 'Contact - Read-Update - Self', mspp_entitylogicalname: 'contact', mspp_read: true, mspp_scope: 756150004, statecode: 0 }] } };
        if (path.startsWith('powerpagecomponents?')) return { data: { value: [{ powerpagecomponentid: 'fb3d2b5e-1ed9-f111-a05b-70a8a52ed4ab', content: JSON.stringify({ scope: 756150004, adx_entitypermission_webrole: ['621a556f-3fc2-49a3-8256-22618619cf70', 'ef375f93-0324-4024-9c5f-7e30ce07aeb1'] }) }] } };
        return { data: { value: [] } };
      },
    } as any;
    const sec = await PortalSecurityService.load(client, 'mspp', '66acea89-014a-4278-b7f8-2c88bb07ebe8');
    expect(sec.permissions[0].roleIds).toEqual(['621a556f-3fc2-49a3-8256-22618619cf70']); // the inactive role id is dropped
    expect(calls.some((c) => c.includes('mspp_entitypermission_webrole'))).toBe(false); // no per-role relationship reads needed
  });

  it('classic adx_ site: same logic, adx_ columns and relationships', async () => {
    const calls: string[] = [];
    const R1 = '888882ed-cb02-ee11-8f6e-000d3abebce2', P1 = '8d811441-35e1-f111-84ea-000d3a237a88', P0 = '0b39ee2e-3fe2-f111-84ea-000d3a237347', C1 = 'a36e6040-52da-f011-8544-7ced8d13a2e6';
    const client = {
      env: { id: 'https://adx.crm.dynamics.com' }, get: async (path: string) => (path.startsWith('contacts(') ? { _parentcustomerid_value: null } : {}),
      request: async ({ path }: { path: string }) => {
        calls.push(path);
        if (path.startsWith('adx_webroles?')) { expect(decodeURIComponent(path)).toContain('statecode eq 0'); return { data: { value: [
          { adx_webroleid: R1, adx_name: 'Authenticated Users', adx_authenticatedusersrole: true, adx_anonymoususersrole: false },
          { adx_webroleid: '4ac4fdea-cb02-ee11-8f6e-000d3abcf12e', adx_name: 'Anonymous Users', adx_authenticatedusersrole: false, adx_anonymoususersrole: true }] } }; }
        if (path.startsWith('adx_entitypermissions?')) return { data: { value: [
          { adx_entitypermissionid: P0, adx_entityname: 'RT Dispute Cases - Global', adx_entitylogicalname: 'mot_disputecase', adx_scope: 756150000, adx_read: true, adx_delete: true, statecode: 0 },
          { adx_entitypermissionid: P1, adx_entityname: 'Rating - Contact', adx_entitylogicalname: 'mot_operatormonthlyrating', adx_scope: 756150003, adx_read: true, _adx_parententitypermission_value: P0, adx_parentrelationship: 'mot_rating_OperatorId_mot_register', statecode: 0 }] } };
        if (path.startsWith(`adx_webroles(${R1})/adx_entitypermission_webrole`)) return { data: { value: [{ adx_entitypermissionid: P0 }, { adx_entitypermissionid: P1 }] } };
        if (path.startsWith(`contacts(${C1})/adx_webrole_contact`)) return { data: { value: [{ adx_webroleid: R1 }] } };
        return { data: { value: [] } };
      },
    } as any;
    const sec = await PortalSecurityService.load(client, 'adx', '59c4fdea-cb02-ee11-8f6e-000d3abcf12e');
    expect(sec.roles.map((r) => [r.name, r.authenticated, r.anonymous])).toEqual([['Anonymous Users', false, true], ['Authenticated Users', true, false]]);
    expect(sec.permissions.find((p) => p.id === P1)).toMatchObject({ scope: 'Parent', table: 'mot_operatormonthlyrating', parentPermissionId: P0, roleIds: [R1] });
    expect(sec.permissions.find((p) => p.id === P0)!.verbs).toMatchObject({ read: true, delete: true, write: false });
    expect(calls.some((c) => c.includes('powerpagecomponent'))).toBe(false); // classic never touches the component table
    expect((await PortalSecurityService.contactRoles(client, sec, C1)).direct.map((r) => r.name)).toEqual(['Authenticated Users']);
  });

  it('opens a linked Power Pages tool on the same site, not the first one', () => {
    const sites = [{ id: 'aaa', model: 'adx' }, { id: 'bbb', model: 'mspp' }];
    expect(pickSite(sites, 'mspp|bbb')).toBe(sites[1]);
    expect(pickSite(sites, 'bbb')).toBe(sites[1]);
    expect(pickSite(sites, 'unknown')).toBe(sites[0]);
    expect(pickSite(sites, undefined)).toBe(sites[0]);
  });
});
