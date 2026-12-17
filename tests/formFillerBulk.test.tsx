import { describe, expect, it } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { fileNameForColumn, uploadToFileColumns } from '../src/shared/services/BulkFileUploadService';
import { generateTxt } from '../src/shared/services/FileGeneratorService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { PopupApp } from '../src/apps/popup/PopupApp';
import FormDataFiller from '../src/ui/features/formFiller/FormDataFiller';
import { useAppStore } from '../src/ui/state/appStore';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';

const env = makeEnv();
const ID = '11111111-2222-3333-4444-555555555555';
const ENT = { value: [{ LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 }] };

describe('Bulk upload to multiple file columns (mocked Dataverse)', () => {
  it('uploads the file to every selected column, isolates failures and skips oversize columns', async () => {
    MetadataService.clearCache();
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json(ENT);
      if (r.url.endsWith('/new_broken')) return json({ error: { message: 'Column is read-only' } }, 400);
      return { status: 204 };
    });
    const file = generateTxt('x'.repeat(2000), 'evidence');
    const progress: string[] = [];
    const res = await uploadToFileColumns(makeClient(env, t), 'account', ID, [
      { logicalName: 'new_contract', maxSizeInKB: 100 },
      { logicalName: 'new_broken' },
      { logicalName: 'new_tiny', maxSizeInKB: 1 },
      { logicalName: 'new_photo_id' },
    ], file, { suffixColumn: true, onProgress: (d, n, c) => progress.push(`${d}/${n} ${c}`) });

    expect(res.map((r) => [r.column, r.ok, !!r.skipped])).toEqual([
      ['new_contract', true, false],
      ['new_broken', false, false],
      ['new_tiny', false, true],
      ['new_photo_id', true, false],
    ]);
    expect(res[1].error).toMatch(/read-only/);
    expect(res[2].error).toMatch(/at most 1 KB/);
    const uploads = t.calls.filter((c) => c.method === 'PATCH');
    expect(uploads.map((u) => u.url.split('/').pop())).toEqual(['new_contract', 'new_broken', 'new_photo_id']);
    expect(uploads[0].headers['x-ms-file-name']).toBe('evidence_new_contract.txt');
    expect(uploads[0].headers['Content-Type']).toBe('application/octet-stream');
    expect(uploads[0].bodyBase64).toBe(file.base64);
    expect(uploads[0].url).toContain(`accounts(${ID})/new_contract`);
    expect(progress.at(-1)).toBe('4/4 new_photo_id');
  });

  it('builds per-column file names', () => {
    const f = generateTxt('a', 'report');
    expect(fileNameForColumn(f, 'new_doc', false)).toBe('report.txt');
    expect(fileNameForColumn(f, 'new_doc', true)).toBe('report_new_doc.txt');
  });
});

describe('Form Data Filler in the popup', () => {
  async function setup() {
    (chrome.runtime.sendMessage as any).mockImplementation(async (msg: any) => {
      if (msg.type === 'page.context') return { ok: true, data: { tabId: 7, url: `${env.url}/main.aspx`, origin: env.url, isCrmPage: true, hasXrm: true, entityName: 'account', recordId: ID } };
      if (msg.type === 'page.exec' && msg.op === 'getFormFields') return { ok: true, data: { entityName: 'account', recordId: ID, formType: 2, fields: [{ name: 'name', label: 'Account Name', type: 'string', hasControl: true, visible: true, disabled: false, canUpdate: true, canCreate: true, value: null }] } };
      if (msg.type === 'page.exec') return { ok: true, data: { enabled: false } };
      if (msg.type === 'dv.fetch') return { ok: true, data: { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: '{"value":[]}', durationMs: 1, via: 'content-script' } };
      return { ok: true, data: true };
    });
    await StorageService.set(StorageKeys.environments, [env]);
    await StorageService.set(StorageKeys.activeEnvironmentId, env.id);
    await act(async () => { await useAppStore.getState().init('popup', { tabId: 7 }); });
  }

  it('has a popup tile that opens inline (not in the console)', async () => {
    await setup();
    render(<PopupApp />);
    const tile = screen.getAllByRole('button', { name: 'Form Data Filler' })[0];
    expect(tile.querySelector('[aria-label="opens in console"]')).toBeNull();
  });

  it('renders a compact layout without the console header', async () => {
    await setup();
    render(<FormDataFiller compact />);
    await waitFor(() => expect(screen.getByText('Account Name')).toBeInTheDocument());
    expect(screen.queryByText(/Populate the open form with realistic test data/)).toBeNull();
    expect(screen.getByRole('button', { name: /Fill form/ })).toBeInTheDocument();
  });
});
