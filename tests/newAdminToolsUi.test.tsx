import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { FEATURE_MAP, FEATURES } from '../src/ui/features/registry';
import { makeEnv } from './helpers';

// Monaco cannot run in jsdom: stand in a plain textarea with the same props.
vi.mock('../src/ui/components/editors', () => {
  const Area = ({ value, onChange, readOnly, 'aria-label': al }: { value: string; onChange?: (v: string) => void; readOnly?: boolean; 'aria-label'?: string }) => (
    <textarea data-testid="code" aria-label={al ?? (readOnly ? 'output' : 'editor')} value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} />
  );
  return { CodeEditor: Area, JsonEditor: Area, DiffViewer: () => null };
});

import TableRolePermissions from '../src/ui/features/security/TableRolePermissions';
import RoleTables from '../src/ui/features/security/RoleTables';
import RoleAssignment from '../src/ui/features/security/RoleAssignment';
import FetchXmlODataConverter from '../src/ui/features/converter/FetchXmlODataConverter';
import JsonRecordWriter from '../src/ui/features/recordJson/JsonRecordWriter';
import PortalCodeEditor from '../src/ui/features/portal/PortalCodeEditor';

const env = makeEnv();
const ORG = env.url;

const ENTITIES = [
  { MetadataId: 'e1', LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1, IsCustomEntity: false, DisplayName: { UserLocalizedLabel: { Label: 'Account' } } },
  { MetadataId: 'e2', LogicalName: 'contact', EntitySetName: 'contacts', PrimaryIdAttribute: 'contactid', PrimaryNameAttribute: 'fullname', ObjectTypeCode: 2, IsCustomEntity: false, DisplayName: { UserLocalizedLabel: { Label: 'Contact' } } },
  { MetadataId: 'e3', LogicalName: 'mspp_webtemplate', EntitySetName: 'mspp_webtemplates', PrimaryIdAttribute: 'mspp_webtemplateid', PrimaryNameAttribute: 'mspp_name', ObjectTypeCode: 20001, IsCustomEntity: true, DisplayName: { UserLocalizedLabel: { Label: 'Web Template' } } },
  { MetadataId: 'e4', LogicalName: 'mspp_website', EntitySetName: 'mspp_websites', PrimaryIdAttribute: 'mspp_websiteid', PrimaryNameAttribute: 'mspp_name', ObjectTypeCode: 20002, IsCustomEntity: true, DisplayName: { UserLocalizedLabel: { Label: 'Website' } } },
  { MetadataId: 'e5', LogicalName: 'adx_webtemplate', EntitySetName: 'adx_webtemplates', PrimaryIdAttribute: 'adx_webtemplateid', PrimaryNameAttribute: 'adx_name', ObjectTypeCode: 20003, IsCustomEntity: true, DisplayName: { UserLocalizedLabel: { Label: 'Web Template (classic)' } } },
  { MetadataId: 'e6', LogicalName: 'adx_website', EntitySetName: 'adx_websites', PrimaryIdAttribute: 'adx_websiteid', PrimaryNameAttribute: 'adx_name', ObjectTypeCode: 20004, IsCustomEntity: true, DisplayName: { UserLocalizedLabel: { Label: 'Website (classic)' } } },
];
const attrs = (...names: string[]) => names.map((n, i) => ({ MetadataId: `a${i}`, LogicalName: n, AttributeType: 'String', DisplayName: { UserLocalizedLabel: { Label: n } } }));
const ATTRS: Record<string, unknown[]> = {
  mspp_webtemplate: attrs('mspp_webtemplateid', 'mspp_name', 'mspp_source', 'mspp_mimetype', 'mspp_websiteid'),
  adx_webtemplate: attrs('adx_webtemplateid', 'adx_name', 'adx_source', 'adx_mimetype', 'adx_websiteid'),
  account: [{ MetadataId: 'x1', LogicalName: 'name', AttributeType: 'String' }],
};

type Route = (url: string, msg: any) => unknown | undefined;
let routes: Route[] = [];
const sent: { method: string; url: string; body?: any; headers?: Record<string, string> }[] = [];

async function setup(extra: Route[] = []) {
  MetadataService.clearCache();
  routes = extra;
  sent.length = 0;
  await StorageService.set(StorageKeys.environments, [env]);
  await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
  (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
    if (msg.type === 'page.context') return { ok: true, data: { tabId: 1, url: ORG, origin: ORG, isCrmPage: true, hasXrm: true } };
    if (msg.type === 'dv.fetch') {
      const url: string = decodeURIComponent(msg.request.url);
      sent.push({ method: msg.request.method, url, body: msg.request.bodyText ? JSON.parse(msg.request.bodyText) : undefined, headers: msg.request.headers });
      let status = 200;
      let body: unknown;
      for (const r of routes) {
        const out = r(url, msg);
        if (out !== undefined) { body = out; break; }
      }
      if (body === undefined) {
        if (url.includes('WhoAmI')) body = { UserId: 'aaaaaaaa-0000-0000-0000-000000000001', BusinessUnitId: 'b', OrganizationId: 'o' };
        else if (/EntityDefinitions\?/.test(url)) body = { value: ENTITIES };
        else if (/EntityDefinitions\(LogicalName='(\w+)'\)\/Attributes\?/.test(url)) body = { value: ATTRS[/LogicalName='(\w+)'/.exec(url)![1]] ?? [] };
        else if (/EntityDefinitions\(.*\)\/(ManyToOne|OneToMany|ManyToMany)Relationships/.test(url) || /Attributes\/Microsoft/.test(url)) body = { value: [] };
        else if (msg.request.method === 'PATCH' || msg.request.method === 'POST') { status = 204; body = ''; }
        else body = { value: [] };
      }
      return { ok: true, data: { status, statusText: 'OK', headers: { 'content-type': 'application/json', 'odata-entityid': `${ORG}/api/data/v9.2/accounts(11111111-1111-1111-1111-111111111111)` }, bodyText: status === 204 ? '' : JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } };
    }
    return { ok: true, data: true };
  });
  await act(async () => { await useAppStore.getState().init('console'); });
}

beforeEach(() => { (chrome.runtime.sendMessage as any).mockReset(); });

describe('registration', () => {
  it('lists the new tools in the right sections and the sidebar stays alphabetical', () => {
    for (const [id, cat] of [['role-assignment', 'Administration'], ['table-role-permissions', 'Administration'], ['role-tables', 'Administration'], ['fetchxml-odata', 'Development'], ['json-record-writer', 'Data'], ['portal-editor', 'Power Pages'], ['portal-mover', 'Power Pages'], ['pp-table-permissions', 'Power Pages'], ['email-template-properties', 'Metadata'], ['user-security', 'Administration'], ['table-user-access', 'Administration']] as const) {
      expect(FEATURE_MAP.get(id)?.category, id).toBe(cat);
    }
    const titles = FEATURES.map((f) => f.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })));
  });
});

describe('Table Permissions by Role', () => {
  it('lists every role with a privilege on the table and its access level per verb', async () => {
    await setup([
      (u) => u.includes('privileges?') ? { value: [{ privilegeid: 'p1', name: 'prvReadaccount' }, { privilegeid: 'p2', name: 'prvWriteaccount' }] } : undefined,
      (u) => u.includes('roleprivilegescollection') ? { value: [{ roleid: 'r1', privilegeid: 'p1', privilegedepthmask: 8 }, { roleid: 'r1', privilegeid: 'p2', privilegedepthmask: 2 }, { roleid: 'r2', privilegeid: 'p1', privilegedepthmask: 1 }] } : undefined,
      (u) => /^.*\/roles\?\$select/.test(u) && u.includes('roleid eq') ? { value: [{ roleid: 'r1', name: 'Sales Manager', _businessunitid_value: 'bu1', '_businessunitid_value@OData.Community.Display.V1.FormattedValue': 'Contoso', ismanaged: false }, { roleid: 'r2', name: 'Salesperson', _businessunitid_value: 'bu1', '_businessunitid_value@OData.Community.Display.V1.FormattedValue': 'Contoso', ismanaged: true }] } : undefined,
    ]);
    render(<TableRolePermissions />);
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.click(screen.getByRole('button', { name: /Find roles/ }));
    const row = (await screen.findByText('Sales Manager')).closest('tr')!;
    expect(within(row).getByLabelText('Organization')).toBeInTheDocument(); // Read = Global
    expect(within(row).getByLabelText('Business Unit')).toBeInTheDocument(); // Write = Local
    const row2 = screen.getByText('Salesperson').closest('tr')!;
    expect(within(row2).getByLabelText('User')).toBeInTheDocument();
    expect(within(row2).getByText('managed')).toBeInTheDocument();
    expect(screen.getByText(/2 of 2 role/)).toBeInTheDocument();
    // privilege filter: at least Business Unit on Write keeps only the manager
    fireEvent.change(screen.getByLabelText('Privilege filter'), { target: { value: 'Write' } });
    fireEvent.change(screen.getByLabelText('Minimum access level'), { target: { value: 'Local' } });
    await waitFor(() => expect(screen.queryByText('Salesperson')).not.toBeInTheDocument());
    expect(screen.getByText('Sales Manager')).toBeInTheDocument();
  });
});

describe('Role Tables', () => {
  it('shows the tables of a role with access levels, and the non-table privileges separately', async () => {
    await setup([
      (u) => u.includes('roles(r1)') || u.includes('roles(00000000-0000-0000-0000-0000000000a1)') ? { roleid: '00000000-0000-0000-0000-0000000000a1', name: 'Sales Manager', _businessunitid_value: 'bu1', ismanaged: false } : undefined,
      (u) => u.includes('RetrieveRolePrivilegesRole') ? { RolePrivileges: [
        { PrivilegeId: 'p1', PrivilegeName: 'prvReadaccount', Depth: 'Global' },
        { PrivilegeId: 'p2', PrivilegeName: 'prvAppendToaccount', Depth: 'Deep' },
        { PrivilegeId: 'p3', PrivilegeName: 'prvCreatecontact', Depth: 'Basic' },
        { PrivilegeId: 'p4', PrivilegeName: 'prvBulkDelete', Depth: 'Global' },
      ] } : undefined,
    ]);
    render(<RoleTables params={{ roleId: '00000000-0000-0000-0000-0000000000a1' }} />);
    const acct = (await screen.findByText('Account')).closest('tr')!;
    expect(within(acct).getByLabelText('Organization')).toBeInTheDocument();
    expect(within(acct).getByLabelText('Parent: Child BU')).toBeInTheDocument();
    const contact = screen.getByText('Contact').closest('tr')!;
    expect(within(contact).getByLabelText('User')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Other privileges/ }));
    expect(await screen.findByText('prvBulkDelete')).toBeInTheDocument();
  });
});

describe('Security Role Assignment', () => {
  const SALES = { roleid: '00000000-0000-0000-0000-0000000000a1', name: 'Sales Manager', _businessunitid_value: 'bu-root', _parentrootroleid_value: '00000000-0000-0000-0000-0000000000a1', ismanaged: false };
  const USER = { systemuserid: '00000000-0000-0000-0000-0000000000b1', fullname: 'Sam Seller', internalemailaddress: 'sam@contoso.com', isdisabled: false, _businessunitid_value: 'bu-root' };

  it('previews and assigns a role to a user, skipping nothing it should not', async () => {
    await setup([
      (u) => u.includes('systemuserroles_association') && !u.includes('$ref') ? { value: [] } : undefined,
      (u) => u.includes('systemusers?') ? { value: [USER] } : undefined,
      (u) => /\/roles\?\$select/.test(u) && u.includes('contains(name') ? { value: [SALES] } : undefined,
    ]);
    render(<RoleAssignment />);
    // target user
    fireEvent.change(screen.getByLabelText('Search users by name, e-mail or GUID…'), { target: { value: 'Sam' } });
    fireEvent.click(await screen.findByRole('option', { name: /Sam Seller/ }, { timeout: 3000 }));
    // role
    fireEvent.change(screen.getByLabelText('Search security roles by name…'), { target: { value: 'Sales' } });
    fireEvent.click(await screen.findByRole('option', { name: /Sales Manager/ }, { timeout: 3000 }));
    fireEvent.click(screen.getByRole('button', { name: /Preview changes/ }));
    expect(await screen.findByText(/1 assign/)).toBeInTheDocument();
    expect(sent.some((c) => c.method === 'POST' && c.url.includes('$ref'))).toBe(false); // nothing written yet
    fireEvent.click(screen.getByRole('button', { name: /Apply 1 change/ }));
    await waitFor(() => expect(sent.some((c) => c.method === 'POST' && c.url.includes(`systemusers(${USER.systemuserid})/systemuserroles_association/$ref`))).toBe(true));
    const post = sent.find((c) => c.method === 'POST' && c.url.includes('$ref'))!;
    expect(post.body['@odata.id']).toBe(`${ORG}/api/data/v9.2/roles(${SALES.roleid})`);
    expect(await screen.findByText(/✓ done/)).toBeInTheDocument();
  });
});

describe('Query Converter UI', () => {
  it('converts the sample FetchXML to OData and back to FetchXML', async () => {
    await setup([
      (u) => u.includes("LogicalName='account')/Attributes?") ? { value: [{ MetadataId: 'a1', LogicalName: 'name', AttributeType: 'String' }, { MetadataId: 'a2', LogicalName: 'primarycontactid', AttributeType: 'Lookup' }, { MetadataId: 'a3', LogicalName: 'statecode', AttributeType: 'State' }] } : undefined,
    ]);
    render(<FetchXmlODataConverter />);
    fireEvent.click(screen.getByRole('button', { name: /^Convert/ }));
    const out = await screen.findByLabelText('output');
    await waitFor(() => expect((out as HTMLTextAreaElement).value).toContain('accounts?$select=name,_primarycontactid_value'));
    expect((out as HTMLTextAreaElement).value).toContain("contains(name,'Contoso')");
    expect((out as HTMLTextAreaElement).value).toContain('$orderby=name asc&$top=10');
    // switch direction: the OData result becomes the input
    fireEvent.click(screen.getByRole('button', { name: 'Swap formats' }));
    expect((screen.getByLabelText('editor') as HTMLTextAreaElement).value).toContain('accounts?$select=name');
    fireEvent.click(screen.getByRole('button', { name: /^Convert/ }));
    await waitFor(() => expect((screen.getByLabelText('output') as HTMLTextAreaElement).value).toContain('<entity name="account">'));
    expect((screen.getByLabelText('output') as HTMLTextAreaElement).value).toContain('operator="like"');
  });
});

describe('Create / Update from JSON', () => {
  const ID = 'aaaaaaaa-0000-0000-0000-000000000001';
  it('upserts with a chosen id via PATCH and says whether the record was created or updated', async () => {
    await setup([(u) => (u.includes(`accounts(${ID})?$select=accountid`) ? undefined : undefined)]);
    // existence probe → 404 means "created"
    const base = (chrome.runtime.sendMessage as any).getMockImplementation();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'dv.fetch' && msg.request.method === 'GET' && decodeURIComponent(msg.request.url).includes(`accounts(${ID})?$select=accountid`)) {
        sent.push({ method: 'GET', url: decodeURIComponent(msg.request.url) });
        return { ok: true, data: { status: 404, statusText: 'Not Found', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify({ error: { code: '0x80040217', message: 'Does Not Exist' } }), durationMs: 1, via: 'tab-proxy' } };
      }
      return base(msg);
    });
    render(<JsonRecordWriter />);
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.change(screen.getByLabelText('Record id'), { target: { value: ID } });
    fireEvent.change(screen.getByLabelText('editor'), { target: { value: '{"name":"Contoso","@odata.etag":"x"}' } });
    fireEvent.click(screen.getByRole('button', { name: /Preview request/ }));
    expect(await screen.findByText(`accounts(${ID})`)).toBeInTheDocument();
    expect(sent.filter((c) => c.method === 'PATCH')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(sent.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = sent.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toContain(`/accounts(${ID})`);
    expect(patch.body).toEqual({ name: 'Contoso' });
    expect(await screen.findByText('created')).toBeInTheDocument();
  });

  it('without an id it POSTs; with create-only the id goes into the body', async () => {
    await setup();
    render(<JsonRecordWriter />);
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.change(screen.getByLabelText('editor'), { target: { value: '{"name":"New"}' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(sent.some((c) => c.method === 'POST')).toBe(true));
    expect(sent.find((c) => c.method === 'POST')!.body).toEqual({ name: 'New' });
    expect(await screen.findByText('created')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Record id'), { target: { value: ID } });
    fireEvent.change(screen.getByLabelText('Write mode'), { target: { value: 'create' } });
    sent.length = 0;
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(sent.some((c) => c.method === 'POST')).toBe(true));
    expect(sent.find((c) => c.method === 'POST')!.body).toEqual({ name: 'New', accountid: ID });
  });

  it('shows JSON and GUID problems instead of sending', async () => {
    await setup();
    render(<JsonRecordWriter />);
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.change(screen.getByLabelText('editor'), { target: { value: '{bad' } });
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    expect(await screen.findByText(/Invalid JSON/)).toBeInTheDocument();
    expect(sent.some((c) => c.method === 'POST' || c.method === 'PATCH')).toBe(false);
  });
});

describe('Power Pages Code Studio', () => {
  const WEB = { mspp_websiteid: '00000000-0000-0000-0000-0000000000c1', mspp_name: 'Contoso Portal' };
  const TPL = { mspp_webtemplateid: '00000000-0000-0000-0000-0000000000d1', mspp_name: 'Header', modifiedon: '2026-01-01T00:00:00Z', mspp_mimetype: 'text/html' };
  it('detects both data models, lists templates of the website and saves with If-Match', async () => {
    await setup([
      (u) => u.includes('mspp_websites?') ? { value: [WEB] } : u.includes('adx_websites?') ? { value: [{ adx_websiteid: '00000000-0000-0000-0000-0000000000c2', adx_name: 'Old Portal' }] } : undefined,
      (u) => u.includes('powerpagesites') ? { value: [{ powerpagesiteid: 'p1', name: 'Contoso Portal', websiteurl: 'https://contoso.powerappsportals.com' }] } : undefined,
      (u) => u.includes('mspp_webtemplates?') ? { value: [TPL] } : undefined,
      (u) => u.includes(`mspp_webtemplates(${TPL.mspp_webtemplateid})`) && !u.includes('PATCH') ? { ...TPL, mspp_source: '<h1>Hello</h1>', '@odata.etag': 'W/"42"' } : undefined,
    ]);
    render(<PortalCodeEditor />);
    const site = await screen.findByLabelText('Website');
    await waitFor(() => expect(within(site).getAllByRole('option')).toHaveLength(2));
    expect(within(site).getByText('Old Portal')).toBeInTheDocument();
    expect(within(site).getByText('Contoso Portal')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('detected-model')).toHaveTextContent('standard model (mspp_)'));
    fireEvent.click(await screen.findByText('Header'));
    const editor = (await screen.findByLabelText('editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toBe('<h1>Hello</h1>'));
    expect(screen.queryByLabelText('Portal URL')).not.toBeInTheDocument(); // cache purge is hidden
    expect(sent.some((c) => c.url.includes('mspp_webtemplates') && c.url.includes('modifiedon'))).toBe(false); // table has no modifiedon
    fireEvent.change(editor, { target: { value: '<h1>Hello world</h1>' } });
    expect(screen.getByText('unsaved')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(sent.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = sent.find((c) => c.method === 'PATCH')!;
    expect(patch.url).toContain(`/mspp_webtemplates(${TPL.mspp_webtemplateid})`);
    expect(patch.body).toEqual({ mspp_source: '<h1>Hello world</h1>' });
    expect(Object.entries(patch.headers ?? {}).find(([k]) => k.toLowerCase() === 'if-match')?.[1]).toBe('W/"42"');
  });

  it('renders a css web file stored as an attachment (standard model) and lists but does not render an image', async () => {
    const WF = '00000000-0000-0000-0000-0000000000f1';
    const ents = [...ENTITIES.filter((e) => e.LogicalName.startsWith('mspp_')), { MetadataId: 'e9', LogicalName: 'mspp_webfile', EntitySetName: 'mspp_webfiles', PrimaryIdAttribute: 'mspp_webfileid', PrimaryNameAttribute: 'mspp_name', ObjectTypeCode: 20009, IsCustomEntity: true, DisplayName: { UserLocalizedLabel: { Label: 'Web File' } } }];
    ATTRS.mspp_webfile = attrs('mspp_webfileid', 'mspp_name', 'mspp_partialurl', 'mspp_websiteid');
    await setup([
      (u) => (/EntityDefinitions\?/.test(u) ? { value: ents } : undefined),
      (u) => (u.includes('mspp_websites?') ? { value: [WEB] } : undefined),
      (u) => (u.includes('mspp_webfiles?') ? { value: [{ mspp_webfileid: WF, mspp_name: 'site.css', mspp_partialurl: 'site.css' }] } : undefined),
      (u) => (u.includes('annotations?') ? { value: [{ annotationid: '00000000-0000-0000-0000-0000000000a1', filename: 'logo.png', mimetype: 'image/png', filesize: 10 }, { annotationid: '00000000-0000-0000-0000-0000000000a2', filename: 'site.css', mimetype: 'text/css', filesize: 20 }] } : undefined),
      (u) => (u.includes('annotations(00000000-0000-0000-0000-0000000000a2)') ? { documentbody: btoa('body{color:red}'), '@odata.etag': 'W/"1"' } : undefined),
    ]);
    render(<PortalCodeEditor />);
    await screen.findByLabelText('Website');
    fireEvent.change(await screen.findByLabelText('Component type'), { target: { value: 'webfile' } });
    fireEvent.click(await screen.findByText('site.css', { selector: '.truncate' }));
    const editor = (await screen.findByLabelText('editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toBe('body{color:red}'));
    expect(screen.getByRole('button', { name: /Replace file/ })).toBeInTheDocument();
    // A file dropped on the editor replaces the stored one only after a yes.
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const drop = { dataTransfer: { types: ['Files'], files: [new File(['b{}'], 'new.css')] } };
    fireEvent.dragOver(editor, drop);
    expect(screen.getByText('Drop the file to replace site.css')).toBeInTheDocument();
    fireEvent.drop(editor, drop);
    expect(ask).toHaveBeenCalledWith('Replace “site.css” with “new.css”? The stored file is overwritten.');
    expect(screen.queryByText('Uploaded “new.css”')).toBeNull();
    expect(editor.value).toBe('body{color:red}');
    ask.mockRestore();
  });

  it('lists web files from both the enhanced and the standard tables of one site and opens a standard one without error', async () => {
    const WF = '00000000-0000-0000-0000-0000000000f2';
    const AN = '00000000-0000-0000-0000-0000000000a3';
    const ents = [
      ...ENTITIES.filter((e) => e.LogicalName.startsWith('mspp_')),
      { MetadataId: 'e9', LogicalName: 'mspp_webfile', EntitySetName: 'mspp_webfiles', PrimaryIdAttribute: 'mspp_webfileid', PrimaryNameAttribute: 'mspp_name', ObjectTypeCode: 20009, IsCustomEntity: true },
      { MetadataId: 'ea', LogicalName: 'powerpagecomponent', EntitySetName: 'powerpagecomponents', PrimaryIdAttribute: 'powerpagecomponentid', PrimaryNameAttribute: 'name', ObjectTypeCode: 20010, IsCustomEntity: false },
      { MetadataId: 'eb', LogicalName: 'powerpagesite', EntitySetName: 'powerpagesites', PrimaryIdAttribute: 'powerpagesiteid', PrimaryNameAttribute: 'name', ObjectTypeCode: 20011, IsCustomEntity: false },
    ];
    ATTRS.mspp_webfile = attrs('mspp_webfileid', 'mspp_name', 'mspp_partialurl', 'mspp_websiteid');
    await setup([
      (u) => (/EntityDefinitions\?/.test(u) ? { value: ents } : undefined),
      (u) => (u.includes('mspp_websites?') ? { value: [WEB] } : undefined),
      (u) => (/powerpagesites\?\$select=powerpagesiteid,name/.test(u) ? { value: [{ powerpagesiteid: 'p1', name: 'Contoso Portal' }] } : undefined),
      (u) => (u.includes('powerpagecomponents?') ? { value: [{ powerpagecomponentid: '00000000-0000-0000-0000-0000000000e1', name: 'enhanced.css', content: '{"partialurl":"enhanced.css"}', filecontent_name: 'enhanced.css' }] } : undefined),
      (u) => (u.includes('mspp_webfiles?') ? { value: [{ mspp_webfileid: WF, mspp_name: 'legacy.css', mspp_partialurl: 'legacy.css' }, { mspp_webfileid: '00000000-0000-0000-0000-0000000000f9', mspp_name: 'Enhanced.CSS', mspp_partialurl: 'enhanced.css' }] } : undefined),
      (u) => (u.includes('annotations?') ? { value: [{ annotationid: AN, filename: 'legacy.css', mimetype: 'text/css', filesize: 5 }] } : undefined),
      (u) => (u.includes(`annotations(${AN})`) ? { documentbody: btoa('a{}'), '@odata.etag': 'W/"1"' } : undefined),
    ]);
    render(<PortalCodeEditor />);
    await screen.findByLabelText('Website');
    await waitFor(() => expect(within(screen.getByLabelText('Website')).getAllByRole('option')).toHaveLength(1)); // one unified site
    fireEvent.change(await screen.findByLabelText('Component type'), { target: { value: 'webfile' } });
    expect(await screen.findByText('enhanced.css', { selector: '.truncate' })).toBeInTheDocument();
    expect(screen.getAllByText(/^enhanced\.css$/i, { selector: '.truncate' })).toHaveLength(1); // mirrored in both models: listed once
    fireEvent.click(await screen.findByText('legacy.css', { selector: '.truncate' }));
    const editor = (await screen.findByLabelText('editor')) as HTMLTextAreaElement;
    await waitFor(() => expect(editor.value).toBe('a{}'));
    expect(screen.queryByText(/was not found in this environment/)).not.toBeInTheDocument();
    expect(sent.some((c) => c.url.includes('mspp_powerpagecomponent'))).toBe(false);
  });

  it.each(['adx', 'mspp'])('%s: lists a snippet once per language, labels it and filters while typing', async (m) => {
    const id = (n: number) => `00000000-0000-0000-0000-0000000000${n}`;
    const ent = (t: string) => ({ MetadataId: t, LogicalName: `${m}_${t}`, EntitySetName: `${m}_${t}s`, PrimaryIdAttribute: `${m}_${t}id`, PrimaryNameAttribute: `${m}_name`, ObjectTypeCode: 20100, IsCustomEntity: true });
    const cols = (t: string, ...c: string[]) => { ATTRS[`${m}_${t}`] = attrs(...[`${t}id`, 'name', ...c].map((x) => `${m}_${x}`)); };
    cols('contentsnippet', 'value', 'type', 'websiteid', 'contentsnippetlanguageid');
    // Classic: the code is on the portal language. mspp_: it is on the website language, and there is no portal language.
    if (m === 'adx') { cols('websitelanguage', 'websiteid', 'portallanguageid'); cols('portallanguage', 'lcid', 'languagecode'); } else cols('websitelanguage', 'websiteid', 'lcid', 'languagecode');
    const lang = (n: number, name: string, code: string) => ({ [`${m}_websitelanguageid`]: id(n), [`${m}_name`]: name, ...(m === 'adx' ? { _adx_portallanguageid_value: id(n + 10) } : { mspp_languagecode: code, mspp_lcid: 1 }) });
    const snippet = (n: number, name: string, l?: number) => ({ [`${m}_contentsnippetid`]: id(n), [`${m}_name`]: name, [`_${m}_contentsnippetlanguageid_value`]: l ? id(l) : null });
    await setup([
      (u) => (/EntityDefinitions\?/.test(u) ? { value: ['website', 'contentsnippet', 'websitelanguage', ...(m === 'adx' ? ['portallanguage'] : [])].map(ent) } : undefined),
      (u) => (u.includes(`${m}_websites?`) ? { value: [{ [`${m}_websiteid`]: id(10), [`${m}_name`]: 'Portal' }] } : undefined),
      (u) => (u.includes(`${m}_websitelanguages?`) ? { value: [lang(21, 'English', 'en-US'), lang(22, 'Arabic', 'ar-SA')] } : undefined),
      (u) => (u.includes('adx_portallanguages?') ? { value: [{ adx_portallanguageid: id(31), adx_name: 'English', adx_languagecode: 'en-US' }, { adx_portallanguageid: id(32), adx_name: 'Arabic', adx_languagecode: 'ar-SA' }] } : undefined),
      (u) => (u.includes(`${m}_contentsnippets?`) ? { value: [snippet(41, 'Footer/Text', 21), snippet(42, 'Footer/Text', 22), snippet(43, 'Footer/Text'), snippet(44, 'Browser Title', 21)] } : undefined),
    ]);
    render(<PortalCodeEditor />);
    expect(await screen.findAllByText('Footer/Text')).toHaveLength(3);
    expect(screen.getAllByText('English (en-US)')).toHaveLength(2);
    expect(screen.getByText('Arabic (ar-SA)')).toBeInTheDocument();
    expect(screen.getByText('No language')).toBeInTheDocument();
    expect(screen.getByText('Arabic (ar-SA)').style.getPropertyValue('--lang-hue')).toBe('212'); // blue
    expect(screen.getAllByText('English (en-US)')[0].style.getPropertyValue('--lang-hue')).toBe('142'); // green
    expect(screen.queryByRole('button', { name: 'Go' })).toBeNull();
    const before = sent.length;
    const box = screen.getByPlaceholderText('Search content snippets');
    fireEvent.change(box, { target: { value: 'TITLE' } });
    expect(screen.queryByText('Footer/Text')).toBeNull();
    expect(screen.getByText('Browser Title')).toBeInTheDocument();
    expect(screen.getByTestId('components-title')).toHaveTextContent('(1 of 4)');
    fireEvent.change(box, { target: { value: 'arab' } });
    expect(screen.getAllByText('Footer/Text')).toHaveLength(1);
    fireEvent.change(box, { target: { value: 'zzz' } });
    expect(screen.getByText('Nothing found.')).toBeInTheDocument();
    expect(sent).toHaveLength(before); // typing asks Dataverse nothing
  });

  it('works against the classic adx_ tables when only they exist', async () => {
    await setup([
      (u) => (/EntityDefinitions\?/.test(u) ? { value: ENTITIES.filter((e) => e.LogicalName.startsWith('adx_')) } : undefined),
      (u) => u.includes('adx_websites?') ? { value: [{ adx_websiteid: '00000000-0000-0000-0000-0000000000c2', adx_name: 'Old Portal' }] } : undefined,
      (u) => u.includes('adx_webtemplates?') ? { value: [{ adx_webtemplateid: '00000000-0000-0000-0000-0000000000d2', adx_name: 'Footer' }] } : undefined,
    ]);
    render(<PortalCodeEditor />);
    expect(await screen.findByText('Footer')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('detected-model')).toHaveTextContent('classic (adx_)'));
    expect(sent.some((c) => c.url.includes('adx_webtemplates?') && c.url.includes('_adx_websiteid_value eq 00000000-0000-0000-0000-0000000000c2'))).toBe(true);
  });
});
