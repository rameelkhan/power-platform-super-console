import { describe, expect, it } from 'vitest';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { ConfirmationRequiredError, DEFAULT_GOD_CONFIG, GOD_OPERATIONS, GodModeConfigService, GodModeService, OPERATION_MAP } from '../src/shared/services/godMode/GodModeService';
import { MetadataService } from '../src/shared/services/MetadataService';

const ENT = { MetadataId: 'e1', LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 };
const RID = 'bbbbbbbb-0000-0000-0000-000000000001';

describe('God Mode operations', () => {
  it('has unique stable ids and classifies every operation as read or write', () => {
    expect(new Set(GOD_OPERATIONS.map((o) => o.id)).size).toBe(GOD_OPERATIONS.length);
    expect(GOD_OPERATIONS.filter((o) => o.access === 'write').map((o) => o.id).sort()).toEqual(['audit.disable', 'audit.enable', 'form.unlock', 'record.delete']);
    expect(OPERATION_MAP.get('record.delete')!.destructive).toBe(true);
    expect(DEFAULT_GOD_CONFIG.oneClick.every((id) => OPERATION_MAP.get(id)!.access === 'read')).toBe(true);
  });

  it('refuses to run a write/destructive operation without confirmation and sends nothing', async () => {
    const t = new MockTransport(() => json({ value: [ENT] }));
    const c = makeClient(makeEnv(), t);
    await expect(GodModeService.execute(OPERATION_MAP.get('record.delete')!, { client: c, table: 'account', recordId: RID })).rejects.toBeInstanceOf(ConfirmationRequiredError);
    expect(t.calls).toHaveLength(0);
  });

  it('previews what a delete will remove, then deletes only when confirmed, and logs it', async () => {
    MetadataService.clearCache();
    const t = new MockTransport((r) => {
      if (r.method === 'DELETE') return { status: 204 };
      if (r.url.includes('EntityDefinitions')) return json({ value: [ENT] });
      return json({ name: 'Contoso' });
    });
    const c = makeClient(makeEnv(), t);
    const op = OPERATION_MAP.get('record.delete')!;
    const lines = await op.preview!({ client: c, table: 'account', recordId: RID });
    expect(lines[0]).toContain('“Contoso”');
    expect(t.calls.some((r) => r.method === 'DELETE')).toBe(false);
    const res = await GodModeService.execute(op, { client: c, table: 'account', recordId: RID }, { confirmed: true });
    expect(res).toMatchObject({ ok: true, affected: [`account ${RID}`] });
    expect(t.calls.filter((r) => r.method === 'DELETE')).toHaveLength(1);
    const log = await GodModeService.log();
    expect(log[0]).toMatchObject({ opId: 'record.delete', ok: true, access: 'write' });
  });

  it('reports failures meaningfully instead of throwing, and validates required inputs', async () => {
    MetadataService.clearCache();
    const t = new MockTransport(() => json({ value: [ENT] }));
    const c = makeClient(makeEnv(), t);
    const r = await GodModeService.execute(OPERATION_MAP.get('metadata.table')!, { client: c });
    expect(r).toMatchObject({ ok: false });
    expect(r.summary).toMatch(/Table is required/);
    const ok = await GodModeService.execute(OPERATION_MAP.get('metadata.table')!, { client: c, table: 'account' });
    expect(ok.ok).toBe(true);
    expect(ok.download!.name).toBe('account-table.json');
  });

  it('renames labels without touching ids, resets to default, and prunes unknown references', async () => {
    let c = GodModeConfigService.rename(DEFAULT_GOD_CONFIG, 'metadata.table', 'My table info');
    expect(GodModeConfigService.label(c, 'metadata.table')).toBe('My table info');
    expect(OPERATION_MAP.get('metadata.table')!.label).toBe('Table metadata');
    c = GodModeConfigService.rename(c, 'metadata.table', '   ');
    expect(GodModeConfigService.label(c, 'metadata.table')).toBe('Table metadata');
    expect(GodModeConfigService.rename(c, 'nope', 'x')).toBe(c);
    expect(GodModeConfigService.toggleFavourite(c, 'record.fetch').favourites).toContain('record.fetch');
    await GodModeConfigService.save({ ...c, favourites: ['gone.op', 'audit.enable'] });
    expect((await GodModeConfigService.load()).favourites).toEqual(['audit.enable']);
  });
});
