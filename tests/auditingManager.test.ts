import { beforeEach, describe, expect, it } from 'vitest';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';
import { MetadataService } from '../src/shared/services/MetadataService';
import { AuditingManagerService, isAuditableAttribute, stripForPut, toAttributeRow, withAudit } from '../src/shared/services/AuditingManagerService';
import type { AttributeMetadata } from '../src/shared/types/dataverse';

const env = makeEnv();
beforeEach(() => MetadataService.clearCache());

const attr = (p: Partial<AttributeMetadata>): AttributeMetadata => ({ MetadataId: 'm', LogicalName: 'x', SchemaName: 'X', AttributeType: 'String', IsAuditEnabled: { Value: false, CanBeChanged: true }, ...p });

describe('AuditingManager — attribute eligibility (mocked)', () => {
  it('keeps lookup, customer, owner and multi-select choice columns', () => {
    expect(isAuditableAttribute(attr({ AttributeType: 'Lookup' }))).toBe(true);
    expect(isAuditableAttribute(attr({ AttributeType: 'Customer' }))).toBe(true);
    expect(isAuditableAttribute(attr({ AttributeType: 'Owner' }))).toBe(true);
    expect(isAuditableAttribute(attr({ AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } }))).toBe(true);
    expect(isAuditableAttribute(attr({ AttributeType: 'String', AttributeOf: 'parentaccountid' }))).toBe(false);
  });

  it('marks locked and non-customizable columns as not changeable', () => {
    expect(toAttributeRow(attr({ IsAuditEnabled: { Value: true, CanBeChanged: false } })).restriction).toMatch(/cannot be changed/);
    expect(toAttributeRow(attr({ IsCustomizable: { Value: false } })).canChange).toBe(false);
    const ms = toAttributeRow(attr({ AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } }));
    expect(ms.dataType).toBe('MultiSelectPicklist');
    expect(ms.canChange).toBe(true);
  });

  it('strips annotations but keeps @odata.type and managed property details', () => {
    const def = stripForPut({ '@odata.context': 'x', '@odata.type': '#T', 'Label@x': 1, LogicalName: 'a', IsAuditEnabled: { Value: false, CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyauditsettings' } });
    expect(def).not.toHaveProperty('@odata.context');
    expect(def).not.toHaveProperty('Label@x');
    expect(withAudit(def, true).IsAuditEnabled).toEqual({ Value: true, CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyauditsettings' });
  });
});

function attributeServer(type: string, opts: { canChange?: boolean; verifyValue?: boolean; putError?: boolean } = {}) {
  let current = false;
  return new MockTransport((r) => {
    if (r.method === 'PUT') {
      if (opts.putError) return dvError(400, 'The attribute is managed and cannot be customized.', '0x80048403');
      current = JSON.parse(r.bodyText!).IsAuditEnabled.Value;
      return { status: 204 };
    }
    if (r.url.includes('$select=IsAuditEnabled')) return json({ IsAuditEnabled: { Value: opts.verifyValue ?? current } });
    return json({ '@odata.context': 'ctx', '@odata.type': `#Microsoft.Dynamics.CRM.${type}`, MetadataId: 'm1', LogicalName: 'col', Targets: ['account'], DisplayName: { LocalizedLabels: [] }, IsAuditEnabled: { Value: current, CanBeChanged: opts.canChange ?? true, ManagedPropertyLogicalName: 'canmodifyauditsettings' } });
  });
}

describe('AuditingManager — column updates (mocked)', () => {
  it('enables auditing on a lookup column via typed GET + full PUT with merge labels, then verifies', async () => {
    const t = attributeServer('LookupAttributeMetadata');
    const r = await AuditingManagerService.setAttributeAudit(makeClient(env, t), 'contact', 'parentcustomerid', true, { solution: 'MySolution' });
    expect(r).toMatchObject({ ok: true, verifiedValue: true });
    expect(t.calls[1].url).toContain("Attributes(LogicalName='parentcustomerid')/Microsoft.Dynamics.CRM.LookupAttributeMetadata");
    const put = t.calls.find((c) => c.method === 'PUT')!;
    expect(header(put, 'MSCRM.MergeLabels')).toBe('true');
    expect(header(put, 'MSCRM.SolutionUniqueName')).toBe('MySolution');
    const body = JSON.parse(put.bodyText!);
    expect(body['@odata.type']).toBe('Microsoft.Dynamics.CRM.LookupAttributeMetadata');
    expect(body.Targets).toEqual(['account']);
    expect(body.IsAuditEnabled).toEqual({ Value: true, CanBeChanged: true, ManagedPropertyLogicalName: 'canmodifyauditsettings' });
    expect(body).not.toHaveProperty('@odata.context');
  });

  it('supports multi-select choice columns', async () => {
    const t = attributeServer('MultiSelectPicklistAttributeMetadata');
    const r = await AuditingManagerService.setAttributeAudit(makeClient(env, t), 'contact', 'new_tags', true);
    expect(r.ok).toBe(true);
    expect(JSON.parse(t.calls.find((c) => c.method === 'PUT')!.bodyText!)['@odata.type']).toBe('Microsoft.Dynamics.CRM.MultiSelectPicklistAttributeMetadata');
  });

  it('does not PUT locked columns and reports why', async () => {
    const t = attributeServer('StringAttributeMetadata', { canChange: false });
    const r = await AuditingManagerService.setAttributeAudit(makeClient(env, t), 'account', 'name', true);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/cannot be changed/);
    expect(t.calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('does not report success when verification disagrees', async () => {
    const t = attributeServer('StringAttributeMetadata', { verifyValue: false });
    const r = await AuditingManagerService.setAttributeAudit(makeClient(env, t), 'account', 'name', true);
    expect(r).toMatchObject({ ok: false, verifiedValue: false });
  });

  it('surfaces the Dataverse error message for managed metadata', async () => {
    const t = attributeServer('StringAttributeMetadata', { putError: true });
    const r = await AuditingManagerService.setAttributeAudit(makeClient(env, t), 'account', 'name', true);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/managed and cannot be customized/);
    expect(r.errorCode).toContain('0x80048403');
  });
});

describe('AuditingManager — tables and bulk apply (mocked)', () => {
  it('updates table auditing independently and skips unchanged tables', async () => {
    let audit = false;
    const t = new MockTransport((r) => {
      if (r.method === 'PUT') {
        audit = JSON.parse(r.bodyText!).IsAuditEnabled.Value;
        return { status: 204 };
      }
      return json({ MetadataId: 'e1', LogicalName: 'new_project', IsAuditEnabled: { Value: audit, CanBeChanged: true } });
    });
    const c = makeClient(env, t);
    expect(await AuditingManagerService.setTableAudit(c, 'new_project', true)).toMatchObject({ ok: true, verifiedValue: true });
    expect(t.calls.find((x) => x.method === 'PUT')!.url).toContain("EntityDefinitions(LogicalName='new_project')");
    const before = t.calls.length;
    expect(await AuditingManagerService.setTableAudit(c, 'new_project', true)).toMatchObject({ ok: true, unchanged: true });
    expect(t.calls.slice(before).some((x) => x.method === 'PUT')).toBe(false);
  });

  it('applies changes sequentially, continues after failures and publishes only changed tables', async () => {
    const state: Record<string, boolean> = { a: false, b: false };
    const t = new MockTransport((r) => {
      if (r.url.includes('PublishXml')) return { status: 204 };
      const m = r.url.match(/Attributes\(LogicalName='(\w+)'\)/);
      const name = m?.[1] ?? '';
      if (r.method === 'PUT') {
        if (name === 'b') return dvError(400, 'boom');
        state[name] = JSON.parse(r.bodyText!).IsAuditEnabled.Value;
        return { status: 204 };
      }
      if (r.url.includes('$select=IsAuditEnabled')) return json({ IsAuditEnabled: { Value: state[name] } });
      return json({ '@odata.type': '#Microsoft.Dynamics.CRM.StringAttributeMetadata', LogicalName: name, IsAuditEnabled: { Value: state[name], CanBeChanged: true } });
    });
    const progress: number[] = [];
    const out = await AuditingManagerService.apply(makeClient(env, t), [
      { target: { kind: 'attribute', table: 'account', attribute: 'a' }, enabled: true },
      { target: { kind: 'attribute', table: 'account', attribute: 'b' }, enabled: true },
    ], { onProgress: (d) => progress.push(d) });
    expect(out.results.map((r) => r.ok)).toEqual([true, false]);
    expect(out.results[1].error).toBe('boom');
    expect(progress).toEqual([1, 2]);
    expect(out.published).toBe(true);
    const pub = t.calls.find((c) => c.url.includes('PublishXml'))!;
    expect(JSON.parse(pub.bodyText!).ParameterXml).toContain('<entity>account</entity>');
  });

  it('blocks writes in read-only mode before sending', async () => {
    const t = attributeServer('StringAttributeMetadata');
    const c = makeClient(env, t, { settings: { readOnlyMode: true } });
    const r = await AuditingManagerService.setAttributeAudit(c, 'account', 'name', true);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/read-only/);
    expect(t.calls.some((x) => x.method === 'PUT')).toBe(false);
  });
});
