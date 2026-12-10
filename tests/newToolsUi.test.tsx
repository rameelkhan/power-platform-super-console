import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { MetadataService } from '../src/shared/services/MetadataService';
import AuditingManager from '../src/ui/features/auditing/AuditingManager';
import DataMigrator from '../src/ui/features/migrator/DataMigrator';
import { FEATURE_MAP } from '../src/ui/features/registry';
import { makeEnv } from './helpers';

/** Smoke tests: Auditing Manager and Data Migrator render against MOCKED Dataverse. */
const env = makeEnv();

const ENTITIES = [
  { MetadataId: 'e1', LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1, IsCustomEntity: false, IsAuditEnabled: { Value: true, CanBeChanged: true }, DisplayName: { UserLocalizedLabel: { Label: 'Account' } } },
  { MetadataId: 'e2', LogicalName: 'new_project', EntitySetName: 'new_projects', PrimaryIdAttribute: 'new_projectid', PrimaryNameAttribute: 'new_name', ObjectTypeCode: 10001, IsCustomEntity: true, IsAuditEnabled: { Value: false, CanBeChanged: true }, DisplayName: { UserLocalizedLabel: { Label: 'Project' } } },
];
const ATTRS = [
  { MetadataId: 'a1', LogicalName: 'accountid', AttributeType: 'Uniqueidentifier', IsPrimaryId: true, IsAuditEnabled: { Value: true, CanBeChanged: false }, DisplayName: { UserLocalizedLabel: { Label: 'Account' } } },
  { MetadataId: 'a2', LogicalName: 'name', AttributeType: 'String', IsPrimaryName: true, IsAuditEnabled: { Value: true, CanBeChanged: true }, DisplayName: { UserLocalizedLabel: { Label: 'Account Name' } } },
  { MetadataId: 'a3', LogicalName: 'primarycontactid', AttributeType: 'Lookup', IsAuditEnabled: { Value: false, CanBeChanged: true }, DisplayName: { UserLocalizedLabel: { Label: 'Primary Contact' } } },
  { MetadataId: 'a4', LogicalName: 'new_tags', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' }, IsAuditEnabled: { Value: false, CanBeChanged: true }, DisplayName: { UserLocalizedLabel: { Label: 'Tags' } } },
  { MetadataId: 'a5', LogicalName: 'primarycontactidname', AttributeType: 'String', AttributeOf: 'primarycontactid', IsAuditEnabled: { Value: false, CanBeChanged: false } },
];

async function setup() {
  MetadataService.clearCache();
  (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
    if (msg.type === 'page.context') return { ok: true, data: { tabId: 1, url: env.url, origin: env.url, isCrmPage: true, hasXrm: true } };
    if (msg.type === 'dv.fetch') {
      const url: string = decodeURIComponent(msg.request.url);
      let body: unknown = { value: [] };
      if (url.includes('WhoAmI')) body = { UserId: 'aaaaaaaa-0000-0000-0000-000000000001', BusinessUnitId: 'b', OrganizationId: 'o' };
      else if (url.includes('organizations')) body = { value: [{ organizationid: 'o', name: 'Contoso DEV', isauditenabled: true, auditretentionperiodv2: -1 }] };
      else if (/EntityDefinitions\?/.test(url)) body = { value: ENTITIES };
      else if (/Attributes\?\$select/.test(url)) body = { value: ATTRS };
      else if (url.includes('systemusers(')) body = { fullname: 'John Administrator' };
      return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } };
    }
    return { ok: true, data: true };
  });
  await StorageService.set(StorageKeys.environments, [env]);
  await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
  await act(async () => { await useAppStore.getState().init('console'); });
}

describe('New tools (jsdom, mocked)', () => {
  it('are registered in the tool registry', () => {
    expect(FEATURE_MAP.get('auditing-manager')?.category).toBe('Administration');
    expect(FEATURE_MAP.get('data-migrator')?.category).toBe('Data');
  });

  it('Auditing Manager lists tables with status, filters custom tables and shows lookup + multi-select columns', async () => {
    await setup();
    render(<AuditingManager />);
    await waitFor(() => expect(screen.getByText('new_project')).toBeInTheDocument());
    expect(screen.getByText(/Organization auditing/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Table filter'), { target: { value: 'custom' } });
    expect(screen.queryByRole('option', { name: /Account account/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Table filter'), { target: { value: 'all' } });
    await act(async () => { fireEvent.click(screen.getByText('account')); });
    await waitFor(() => expect(screen.getByText('primarycontactid')).toBeInTheDocument());
    expect(screen.getByText('new_tags')).toBeInTheDocument();
    expect(screen.getAllByText('MultiSelectPicklist').length).toBeGreaterThan(1);
    expect(screen.queryByText('primarycontactidname')).toBeNull();
    expect(screen.getByRole('button', { name: /Disable table auditing/ })).toBeEnabled();
  });

  it('Data Migrator renders the wizard, connects the source and navigates steps', async () => {
    await setup();
    render(<DataMigrator />);
    for (const step of ['Source & target', 'Migration mode', 'Lookup mapping', 'GUID strategy', 'Preview & validation', 'Results & reports']) {
      expect(screen.getAllByText(step).length).toBeGreaterThan(0);
    }
    await waitFor(() => expect(screen.getByText('Connected')).toBeInTheDocument());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Migration mode/ })); });
    expect(screen.getByText('Export to JSON')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /3\s*Tables/ })); });
    await waitFor(() => expect(screen.getByText('Available tables')).toBeInTheDocument());
  });
});

import ConstantGenerator from '../src/ui/features/constants/ConstantGenerator';

describe('Dataverse Constant Generator UI (mocked)', () => {
  it('is registered, and generates previewable code for a chosen table', async () => {
    expect(FEATURE_MAP.get('constant-generator')?.category).toBe('Development');
    await setup();
    render(<ConstantGenerator />);
    const input = screen.getByLabelText('Table');
    fireEvent.change(input, { target: { value: 'account' } });
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }));
    fireEvent.click(screen.getByRole('button', { name: /Generate for 1 table/ }));
    await waitFor(() => expect(screen.getByTestId('code-preview')).toBeInTheDocument(), { timeout: 4000 });
    const code = screen.getByTestId('code-preview').textContent ?? '';
    expect(code).toContain('const Account = {');
    expect(code).toContain('EntityName: "account"');
    expect(screen.getByRole('button', { name: /Download ZIP/ })).toBeInTheDocument();
  });
});

import FetchXmlBuilder from '../src/ui/features/fetchxml/FetchXmlBuilder';

describe('FetchXML Builder UI (mocked)', () => {
  it('is registered, validates, executes and shows results with paging info', async () => {
    expect(FEATURE_MAP.get('fetchxml-builder')?.category).toBe('Development');
    await setup();
    const base = (chrome.runtime.sendMessage as any).getMockImplementation();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'dv.fetch' && decodeURIComponent(msg.request.url).includes('fetchXml=')) {
        const body = { value: [{ accountid: 'a1', name: 'Contoso', '_primarycontactid_value': 'c1', '_primarycontactid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact', '_primarycontactid_value@OData.Community.Display.V1.FormattedValue': 'Jo' }], '@Microsoft.Dynamics.CRM.morerecords': true, '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': '<cookie pagenumber="2" pagingcookie="%253ccookie%253e" />' };
        return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } };
      }
      return base(msg);
    });
    render(<FetchXmlBuilder />);
    fireEvent.click(screen.getByRole('button', { name: /Execute/ }));
    await waitFor(() => expect(screen.getByTestId('fx-grid')).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByText('Contoso')).toBeInTheDocument();
    expect(screen.getByText('contact')).toBeInTheDocument(); // referenced table type of the lookup
    expect(screen.getByTestId('fx-info').textContent).toMatch(/1 record\(s\) on page 1/);
    expect(screen.getByRole('button', { name: /Next/ })).not.toBeDisabled();
  });
});

import TableAutomationExplorer from '../src/ui/features/automation/TableAutomationExplorer';

describe('Table Automation Explorer UI (mocked)', () => {
  it('is registered, explores a table and shows sections with counts, and per-source errors', async () => {
    expect(FEATURE_MAP.get('table-automation')?.category).toBe('Metadata');
    await setup();
    const base = (chrome.runtime.sendMessage as any).getMockImplementation();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'dv.fetch') {
        const url = decodeURIComponent(msg.request.url);
        const reply = (status: number, body: unknown) => ({ ok: true, data: { status, statusText: '', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } });
        if (url.includes('sdkmessageprocessingsteps?')) return reply(200, { value: [{ sdkmessageprocessingstepid: 'S1', name: 'Account: Update', stage: 20, mode: 0, rank: 1, statecode: 0, supporteddeployment: 0, sdkmessageid: { name: 'Update' }, sdkmessagefilterid: { primaryobjecttypecode: 'account' } }] });
        if (url.includes('category eq 5')) return reply(403, { error: { code: '0x80040220', message: 'Principal user is missing prvReadWorkflow privilege' } });
        if (url.includes('RetrieveDependentComponents')) return reply(200, { value: [] });
      }
      return base(msg);
    });
    render(<TableAutomationExplorer />);
    fireEvent.change(screen.getByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.click(screen.getByRole('button', { name: /Explore/ }));
    // nothing but table metadata is read until a tab is opened
    const reads = () => (chrome.runtime.sendMessage as any).mock.calls.map((c: any[]) => decodeURIComponent(c[0]?.request?.url ?? '')).filter(Boolean);
    await screen.findByRole('button', { name: /Plug-in steps\s*·/ }, { timeout: 4000 });
    expect(reads().some((u: string) => u.includes('sdkmessageprocessingsteps'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /^Plug-in steps\s*·/ }));
    await waitFor(() => expect(screen.getByText('Account: Update')).toBeInTheDocument(), { timeout: 4000 });
    expect(screen.getByRole('button', { name: /Plug-in steps\s*1/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Power Automate flows/ }));
    await waitFor(() => expect(screen.getByText(/could not be read/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Dependencies/ }));
    await waitFor(() => expect(screen.getByTestId('dep-tree')).toBeInTheDocument());
    expect(screen.getByTestId('dep-tree').textContent).toContain('Account: Update');
    expect(screen.getByTestId('dep-tree').textContent).toContain('confirmed');
    // graph, all-components JSON/table views and field dependencies are reachable
    fireEvent.click(screen.getByRole('button', { name: /^Graph/ }));
    expect(await screen.findByTestId('source-bar')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('dep-graph')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: /Plug-in step Account: Update/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /All components/ }));
    fireEvent.click((await screen.findAllByRole('button', { name: /JSON$/ }))[0]);
    await waitFor(() => expect(screen.getByTestId('json-view').textContent).toContain('Account: Update'));
    fireEvent.click(screen.getByRole('button', { name: /Field dependencies/ }));
    expect(await screen.findByLabelText('Column')).toBeInTheDocument();
  });
});

import RecordInspector from '../src/ui/features/recordInspector/RecordInspector';

describe('Record Workbench (mocked)', () => {
  const RID = 'bbbbbbbb-0000-0000-0000-000000000001';
  const FORM = '<form><tabs><tab id="{t1}" name="general"><labels><label description="General" languagecode="1033"/></labels><columns><column><sections><section id="{s1}" name="s"><labels><label description="Summary" languagecode="1033"/></labels><rows>' +
    '<row><cell id="{c1}"><labels><label description="Account Name" languagecode="1033"/></labels><control id="name" datafieldname="name"/></cell></row>' +
    '<row><cell id="{c2}" visible="false"><labels><label description="Primary Contact" languagecode="1033"/></labels><control id="primarycontactid" datafieldname="primarycontactid"/></cell></row>' +
    '<row><cell id="{c3}"><labels><label description="Contacts" languagecode="1033"/></labels><control id="contacts" classid="{E7A81278-8635-4d9e-8D4D-59480B391C5B}"/></cell></row></rows></section></sections></column></columns></tab></tabs></form>';

  async function mockWorkbench() {
    await setup();
    const base = (chrome.runtime.sendMessage as any).getMockImplementation();
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'dv.fetch') {
        const url = decodeURIComponent(msg.request.url);
        const reply = (body: unknown) => ({ ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body), durationMs: 1, via: 'tab-proxy' } });
        if (url.includes(`accounts(${RID})`)) return reply({ accountid: RID, name: 'Contoso', '@odata.etag': 'W/"1"' });
        if (url.includes('systemforms?')) return reply({ value: [{ formid: 'f1', name: 'Account main', type: 2, isdefault: true }] });
        if (url.includes('systemforms(')) return reply({ formxml: FORM, name: 'Account main' });
        if (url.includes('RetrieveProvisionedLanguages')) return reply({ RetrieveProvisionedLanguages: [1033] });
      }
      return base(msg);
    });
  }

  it('is the single registered entry; the old Form Data Filler id still resolves but is not listed', async () => {
    const { FEATURES, FEATURE_MAP: FM } = await import('../src/ui/features/registry');
    expect(FM.get('all-attributes')?.title).toBe('Record Workbench – Inspector & Editor');
    expect(FM.get('form-filler')).toBeTruthy();
    expect(FEATURES.some((f) => f.id === 'form-filler')).toBe(false);
  });

  it('shows hidden fields and controls without a column in Form view, and keeps unsaved edits when switching views', async () => {
    await mockWorkbench();
    render(<RecordInspector params={{ entity: 'account', id: RID, view: 'form' }} />);
    await waitFor(() => expect(screen.getByText('Primary Contact')).toBeInTheDocument(), { timeout: 5000 });
    expect(screen.getByText(/hidden on form \(cell\)/)).toBeInTheDocument();
    expect(screen.getByText(/no column · Subgrid/)).toBeInTheDocument();
    const input = (await screen.findAllByDisplayValue('Contoso'))[0];
    fireEvent.change(input, { target: { value: 'Contoso Ltd' } });
    await waitFor(() => expect(screen.getByText(/1/, { selector: 'b' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: 'All attributes' }));
    await waitFor(() => expect(screen.getByText(/pending change\(s\)/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: 'Form view' }));
    expect(await screen.findByDisplayValue('Contoso Ltd')).toBeInTheDocument();
  });
});

import GodMode from '../src/ui/features/godMode/GodMode';

describe('God Mode hub (mocked)', () => {
  it('runs a read-only operation immediately, and asks for confirmation before a write operation', async () => {
    await setup();
    render(<GodMode />);
    fireEvent.click(await screen.findByRole('tab', { name: /One click/ }));
    fireEvent.change(await screen.findByLabelText('Table'), { target: { value: 'account' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^Run$/ })[0]);
    await waitFor(() => expect(screen.getAllByText(/entity set accounts/).length).toBeGreaterThan(0), { timeout: 4000 });
    fireEvent.click(screen.getByRole('tab', { name: /Quick actions/ }));
    fireEvent.click((await screen.findAllByRole('button', { name: /^Run$/ }))[0]); // Enable auditing (write)
    expect(await screen.findByText(/Changes data/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText(/Changes data/)).toBeNull();
  });
});
