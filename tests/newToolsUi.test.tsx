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
