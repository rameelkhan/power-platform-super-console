import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MockTransport, header, json, makeClient, makeEnv } from './helpers';
import { AccessCheckerService, evaluateAppAccess, parseAccessRights, type RoleRef } from '../src/shared/services/AccessCheckerService';
import { validateOrigins } from '../src/shared/services/SiteDataService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PopupApp, reorder } from '../src/apps/popup/PopupApp';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { SettingsService, mergeSettings } from '../src/shared/services/SettingsService';
import { DEFAULT_SETTINGS } from '../src/shared/types/settings';

const env = makeEnv();
const U = 'bbbbbbbb-0000-0000-0000-000000000002';
const R = '11111111-2222-3333-4444-555555555555';
const APP = 'a0000000-0000-0000-0000-00000000aaaa';

describe('Access Checker (mocked Dataverse)', () => {
  it('parses RetrievePrincipalAccess rights', () => {
    expect(Array.from(parseAccessRights('ReadAccess, WriteAccess, ShareAccess, CreateAccess'))).toEqual(['ReadAccess', 'WriteAccess', 'ShareAccess']);
    expect(parseAccessRights('None').size).toBe(0);
    expect(parseAccessRights(null).size).toBe(0);
  });

  it('evaluates model-driven app access via root roles, teams and System Administrator', () => {
    const app = { appmoduleid: APP.toUpperCase(), name: 'Sales Hub', appmoduleroles_association: [{ roleid: 'root-sales', name: 'Salesperson' }] };
    const direct: RoleRef = { roleid: 'bu-copy', name: 'Salesperson', rootId: 'root-sales', via: 'direct' };
    const team: RoleRef = { roleid: 'bu-copy2', name: 'Salesperson', rootId: 'root-sales', via: 'team', teamName: 'Sales Team' };
    const other: RoleRef = { roleid: 'x', name: 'Basic User', rootId: 'root-basic', via: 'direct' };
    expect(evaluateAppAccess(app, [direct]).hasAccess).toBe(true);
    expect(evaluateAppAccess(app, [team]).reason).toMatch(/via team Sales Team/);
    const no = evaluateAppAccess(app, [other]);
    expect(no.hasAccess).toBe(false);
    expect(no.reason).toMatch(/Salesperson/);
    expect(evaluateAppAccess({ ...app, appmoduleroles_association: [] }, [{ ...other, name: 'System Administrator' }]).hasAccess).toBe(true);
    expect(evaluateAppAccess({ ...app, appmoduleroles_association: [] }, [other]).reason).toMatch(/No security roles/);
  });

  it('runs RetrievePrincipalAccess, RetrieveAccessOrigin, roles and app checks as the authenticated user', async () => {
    MetadataService.clearCache();
    const t = new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      if (u.includes('EntityDefinitions')) return json({ value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 }] });
      if (u.includes('RetrievePrincipalAccess')) return json({ AccessRights: 'ReadAccess, WriteAccess, AppendToAccess' });
      if (u.includes('RetrieveAccessOrigin')) return json({ Response: 'PrincipalId is object owner (user).' });
      if (u.includes('systemuserroles_association')) return json({ value: [{ roleid: 'BU-COPY', name: 'Salesperson', _parentrootroleid_value: 'ROOT-SALES' }] });
      if (u.includes('teammembership_association')) return json({ value: [{ teamid: 't1', name: 'Sales Team', teamroles_association: [{ roleid: 'r2', name: 'Marketing', _parentrootroleid_value: 'root-mkt' }] }] });
      if (u.includes('appmodules(')) return json({ appmoduleid: APP, name: 'Sales Hub', appmoduleroles_association: [{ roleid: 'root-sales', name: 'Salesperson' }] });
      return json({ value: [] });
    });
    const c = makeClient(env, t, { impersonation: null });
    const res = await AccessCheckerService.check(c, { userId: U, entity: 'account', recordId: R, appId: APP });
    const pa = t.calls.find((x) => x.url.includes('RetrievePrincipalAccess'))!;
    expect(decodeURIComponent(pa.url)).toContain(`systemusers(${U})/Microsoft.Dynamics.CRM.RetrievePrincipalAccess(Target=@tid)?@tid={"@odata.id":"accounts(${R})"}`);
    expect(decodeURIComponent(t.calls.find((x) => x.url.includes('RetrieveAccessOrigin'))!.url)).toContain(`@o=${R}&@l='account'&@p=${U}`);
    expect(Array.from(res.rights)).toEqual(['ReadAccess', 'WriteAccess', 'AppendToAccess']);
    expect(res.origin).toMatch(/owner/);
    expect(res.roles.map((r) => `${r.name}:${r.via}`)).toEqual(['Salesperson:direct', 'Marketing:team']);
    expect(res.app).toMatchObject({ hasAccess: true, appName: 'Sales Hub' });
    expect(t.calls.every((x) => !header(x, 'CallerObjectId'))).toBe(true);
  });

  it('reports a missing access-origin API without failing the check', async () => {
    MetadataService.clearCache();
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json({ value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 }] });
      if (r.url.includes('RetrieveAccessOrigin')) return json({ error: { message: 'Resource not found for the segment' } }, 404);
      if (r.url.includes('RetrievePrincipalAccess')) return json({ AccessRights: 'None' });
      return json({ value: [] });
    });
    const res = await AccessCheckerService.check(makeClient(env, t), { userId: U, entity: 'account', recordId: R });
    expect(res.rights.size).toBe(0);
    expect(res.originError).toMatch(/not found/);
    expect(res.app).toBeUndefined();
  });
});

describe('Access Checker: many / all apps', () => {
  const rolesHandler = (u: string) => {
    if (u.includes('systemuserroles_association')) return json({ value: [{ roleid: 'BU1', name: 'Salesperson', _parentrootroleid_value: 'ROOT-SALES' }] });
    if (u.includes('teammembership_association')) return json({ value: [] });
    return undefined;
  };
  it('checks all apps in one request, with no record needed', async () => {
    const t = new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      const x = rolesHandler(u); if (x) return x;
      if (u.includes('appmodules?')) return json({ value: [{ appmoduleid: 'A1', name: 'Sales Hub', appmoduleroles_association: [{ roleid: 'root-sales', name: 'Salesperson' }] }, { appmoduleid: 'A2', name: 'Service Hub', appmoduleroles_association: [{ roleid: 'root-svc', name: 'Agent' }] }] });
      return json({ value: [] });
    });
    const res = await AccessCheckerService.check(makeClient(env, t, { impersonation: null }), { userId: U, appIds: 'all' });
    expect(res.hasRecord).toBe(false);
    expect(res.apps.map((a) => [a.appName, a.hasAccess])).toEqual([['Sales Hub', true], ['Service Hub', false]]);
    expect(t.calls.some((x) => x.url.includes('RetrievePrincipalAccess'))).toBe(false);
  });
  it('checks a chosen set of apps and reports a failing app without losing the others', async () => {
    const t = new MockTransport((r) => {
      const u = decodeURIComponent(r.url);
      const x = rolesHandler(u); if (x) return x;
      if (u.includes('appmodules(aaaaaaaa-0000-0000-0000-00000000000a)')) return json({ appmoduleid: 'aaaaaaaa-0000-0000-0000-00000000000a', name: 'Ok app', appmoduleroles_association: [{ roleid: 'root-sales', name: 'Salesperson' }] });
      if (u.includes('appmodules(')) return json({ error: { message: 'gone' } }, 404);
      return json({ value: [] });
    });
    const res = await AccessCheckerService.check(makeClient(env, t, { impersonation: null }), { userId: U, appIds: ['aaaaaaaa-0000-0000-0000-00000000000a', 'bbbbbbbb-0000-0000-0000-00000000000b'] });
    expect(res.apps).toHaveLength(1);
    expect(res.appErrors).toHaveLength(1);
  });
});

describe('Clear cookies & cache', () => {
  it('only accepts Dataverse environment origins', () => {
    expect(validateOrigins(['https://contoso.crm.dynamics.com/main.aspx', 'contoso.crm.dynamics.com'])).toEqual(['https://contoso.crm.dynamics.com']);
    expect(() => validateOrigins(['https://www.google.com'])).toThrow(/Not a Dataverse/);
    expect(() => validateOrigins([])).toThrow(/at least one/);
  });
});

describe('Popup favourites', () => {
  it('reorders favourites', () => {
    expect(reorder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(reorder(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c']);
    expect(reorder(['a', 'b'], 'x', null)).toEqual(['a', 'b', 'x']);
  });

  it('persists favourites in settings with defaults', async () => {
    expect(DEFAULT_SETTINGS.popupFavorites).toEqual(['action-tester', 'audit-history', 'record-editor', 'fetchxml-builder', 'form-filler', 'god-mode', 'javascript', 'toggle-ln', 'option-sets', 'plugin-traces', 'portal-editor', 'record-cloner', 'table-automation', 'translations', 'user-settings']);
    await SettingsService.update({ popupFavorites: ['playground', 'copy-id'] });
    expect((await SettingsService.get()).popupFavorites).toEqual(['playground', 'copy-id']);
    expect(mergeSettings({ popupFavorites: 'nope' }).popupFavorites).toEqual(DEFAULT_SETTINGS.popupFavorites);
  });

  it('starts with the built-in favourites (alphabetical), then lets the user choose them (always alphabetical)', async () => {
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'page.context') return { ok: true, data: { tabId: 3, url: 'https://example.com', origin: 'https://example.com', isCrmPage: false, hasXrm: false } };
      if (msg.type === 'dv.fetch') return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: '{"UserId":"u","BusinessUnitId":"b","OrganizationId":"o"}', durationMs: 1, via: 'content-script' } };
      return { ok: true, data: { enabled: false } };
    });
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    // an older version stored a different, never-customised list: the built-in set still wins
    await SettingsService.update({ popupFavorites: ['playground', 'copy-id'] });
    await act(async () => { await useAppStore.getState().init('popup'); });
    render(<PopupApp />);
    const names = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((l): l is string => !!l && !/^(Add|Remove|Move) /.test(l));
    const all = names();
    const favs = ['Audit History', 'Create / Update Record', 'Custom Action & Custom API Tester', 'FetchXML Builder', 'Form Data Filler', 'GOD Mode', 'JavaScript Manager', 'Logical Names (Toggle)', 'Option Set Explorer', 'Plugin Trace Logs', 'Power Pages Code Studio', 'Record Clone', 'Table Automation Explorer', 'Translation Manager', 'User Settings'];
    const start = all.indexOf('Audit History');
    expect(all.slice(start, start + favs.length)).toEqual(favs);
    // "All tools (including Favourites)" lists every tool, favourites included, alphabetically
    const allTools = all.slice(start + favs.length).filter((l) => !/^(Customize|Open full console|Refresh|Connection|Pop out|Toggle|Help)/.test(l));
    expect(allTools).toEqual([...allTools].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
    for (const f of favs) expect(allTools).toContain(f);
    expect(screen.getByText('All tools (including Favourites)')).toBeInTheDocument();
    // tiles are clickable even without a record and explain what is missing
    const copyBtn = screen.getByRole('button', { name: 'Copy Record ID' });
    expect(copyBtn).toBeEnabled();
    await act(async () => { fireEvent.click(copyBtn); });
    await waitFor(() => expect(useAppStore.getState().notifications.some((n) => /Open a record/.test(n.message ?? ''))).toBe(true));
    // customise: add Access Checker; the first change saves the order the user was looking at and marks it customised
    fireEvent.click(screen.getByRole('button', { name: /Customize/ }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add Access Checker to favourites' })); });
    await waitFor(async () => expect((await SettingsService.get()).popupFavorites).toEqual(['audit-history', 'record-editor', 'action-tester', 'fetchxml-builder', 'form-filler', 'god-mode', 'javascript', 'toggle-ln', 'option-sets', 'plugin-traces', 'portal-editor', 'record-cloner', 'table-automation', 'translations', 'user-settings', 'access-checker']));
    expect((await SettingsService.get()).popupFavoritesCustomized).toBe(true);
    // favourites stay alphabetical whatever order they were saved in: Access Checker now leads the list
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Done/ })); });
    const after = names();
    expect(after.slice(after.indexOf('Access Checker'), after.indexOf('Access Checker') + 3)).toEqual(['Access Checker', 'Audit History', 'Create / Update Record']);
  });
});

describe('Custom Action & Custom API Tester as a default favourite', () => {
  it('is in the built-in favourites', () => {
    expect(DEFAULT_SETTINGS.popupFavorites).toContain('action-tester');
  });

  it('is added once for people who already customised their favourites, and stays removed if they remove it', async () => {
    const merged = mergeSettings({ popupFavorites: ['playground', 'copy-id'], popupFavoritesCustomized: true });
    expect(merged.popupFavorites).toEqual(['playground', 'copy-id', 'action-tester']);
    expect(merged.popupFavoritesSeen).toEqual(['action-tester']);
    // the user removes it: the saved list and the "already offered" record travel together
    await SettingsService.update({ popupFavorites: ['playground', 'copy-id'], popupFavoritesCustomized: true, popupFavoritesSeen: ['action-tester'] });
    expect((await SettingsService.get()).popupFavorites).toEqual(['playground', 'copy-id']);
    // people who never customised simply get the built-in list
    expect(mergeSettings({}).popupFavorites).toContain('action-tester');
  });
});
