import { describe, expect, it } from 'vitest';
import { MockTransport, dvError, header, json, makeClient, makeContext, makeEnv } from './helpers';
import { BYPASS_HEADER, SUPPRESS_FLOW_HEADER, buildExecutionHeaders, defaultExecutionOptions, isSuppressionEnabled } from '../src/shared/dataverse/executionHeaders';
import { DataverseError } from '../src/shared/dataverse/errors';
import { DataverseUpdateExecutionService } from '../src/shared/services/recordEditor/DataverseUpdateExecutionService';
import type { InspectedRecord } from '../src/shared/services/recordEditor/RecordEditorService';

const env = makeEnv();
const ID = '11111111-2222-3333-4444-555555555555';
const ok204 = () => ({ status: 204, statusText: 'No Content', headers: { 'x-ms-service-request-id': 'req-1' } });

const combos: [boolean, boolean, boolean, string | undefined, string | undefined][] = [
  [false, false, false, undefined, undefined],
  [true, false, false, 'CustomSync', undefined],
  [false, true, false, 'CustomAsync', undefined],
  [true, true, false, 'CustomSync,CustomAsync', undefined],
  [false, false, true, undefined, 'true'],
  [true, false, true, 'CustomSync', 'true'],
  [false, true, true, 'CustomAsync', 'true'],
  [true, true, true, 'CustomSync,CustomAsync', 'true'],
];

describe('Business logic suppression headers (all 8 combinations, mocked PATCH)', () => {
  it.each(combos)('sync=%s async=%s flows=%s → bypass=%s suppress=%s', async (s, a, f, bypass, suppress) => {
    const t = new MockTransport(ok204);
    const c = makeClient(env, t);
    const r = await c.updateRecord('accounts', ID, { name: 'Updated Account', telephone1: '+97400000000' }, { bypassBusinessLogicExecution: { customSync: s, customAsync: a }, suppressCallbackRegistrationExpanderJob: f });
    expect(t.last.method).toBe('PATCH');
    expect(t.last.url).toBe(`${env.url}/api/data/v9.2/accounts(${ID})`);
    expect(header(t.last, BYPASS_HEADER)).toBe(bypass);
    expect(header(t.last, SUPPRESS_FLOW_HEADER)).toBe(suppress);
    expect(header(t.last, 'MSCRM.BypassCustomPluginExecution')).toBeUndefined();
    expect(header(t.last, 'Content-Type')).toContain('application/json');
    expect(header(t.last, 'If-Match')).toBe('*');
    expect(r.executionHeaders[BYPASS_HEADER]).toBe(bypass);
    expect(r.requestId).toBe('req-1');
  });

  it('omits headers entirely when disabled and defaults are all OFF', () => {
    const d = defaultExecutionOptions();
    expect(isSuppressionEnabled(d)).toBe(false);
    expect(buildExecutionHeaders('PATCH', d)).toEqual({});
    expect(buildExecutionHeaders('PATCH', undefined)).toEqual({});
  });

  it('never leaks suppression headers into subsequent requests', async () => {
    const t = new MockTransport(ok204);
    const c = makeClient(env, t);
    const opts = { bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: true };
    await c.updateRecord('accounts', ID, { name: 'a' }, opts);
    await c.updateRecord('accounts', ID, { name: 'b' });
    await c.get('accounts');
    await c.patch(`accounts(${ID})`, { name: 'c' });
    for (const req of t.calls.slice(1)) {
      expect(header(req, BYPASS_HEADER)).toBeUndefined();
      expect(header(req, SUPPRESS_FLOW_HEADER)).toBeUndefined();
    }
  });

  it('refuses suppression on GET and other non-modifying requests', async () => {
    const t = new MockTransport(() => json({}));
    const c = makeClient(env, t);
    await expect(c.request({ method: 'GET', path: 'accounts', execution: { bypassBusinessLogicExecution: { customSync: true, customAsync: false } } })).rejects.toThrow(/only supported on record create/);
    await expect(c.request({ method: 'PUT', path: 'accounts', body: {}, execution: { suppressCallbackRegistrationExpanderJob: true } })).rejects.toThrow(/only supported on record create/);
    expect(t.calls).toHaveLength(0);
  });

  it('is compatible with impersonation (both headers on the same request)', async () => {
    const t = new MockTransport(ok204);
    const c = makeClient(env, t, { impersonation: makeContext(env) });
    const r = await c.updateRecord('accounts', ID, { name: 'x' }, { bypassBusinessLogicExecution: { customSync: true, customAsync: false } });
    expect(header(t.last, 'CallerObjectId')).toBe('cccccccc-0000-0000-0000-000000000003');
    expect(header(t.last, BYPASS_HEADER)).toBe('CustomSync');
    expect(r.impersonation.applied).toBe(true);
  });

  it('privilege failure is surfaced with a prvBypassCustomBusinessLogic hint and is NOT retried', async () => {
    const t = new MockTransport(() => dvError(403, 'The user does not have the prvBypassCustomBusinessLogic privilege.'));
    const c = makeClient(env, t);
    const err = await c.updateRecord('accounts', ID, { name: 'x' }, { bypassBusinessLogicExecution: { customSync: true, customAsync: true } }).catch((e) => e);
    expect(err).toBeInstanceOf(DataverseError);
    expect(err.status).toBe(403);
    expect(err.hint).toMatch(/prvBypassCustomBusinessLogic/);
    expect(err.hint).toMatch(/NOT the Delegate/);
    expect(t.calls).toHaveLength(1);
  });

  it('throttling (429) is retried with the SAME execution headers only', async () => {
    const t = new MockTransport((_r, n) => (n === 1 ? { ...dvError(429, 'throttled'), headers: { 'retry-after': '1', 'content-type': 'application/json' } } : ok204()));
    await makeClient(env, t).updateRecord('accounts', ID, { name: 'x' }, { suppressCallbackRegistrationExpanderJob: true });
    expect(t.calls).toHaveLength(2);
    expect(t.calls.map((c) => header(c, SUPPRESS_FLOW_HEADER))).toEqual(['true', 'true']);
  });

  it('optimistic concurrency sends If-Match: <etag> and surfaces 412', async () => {
    const t = new MockTransport(() => dvError(412, 'The version of the existing record doesn’t match'));
    const err = await makeClient(env, t).updateRecord('accounts', ID, { name: 'x' }, { concurrencyBehavior: 'if-match', etag: 'W/"123"' }).catch((e) => e);
    expect(header(t.last, 'If-Match')).toBe('W/"123"');
    expect(err.status).toBe(412);
    expect(() => buildExecutionHeaders('PATCH', { concurrencyBehavior: 'if-match' })).toThrow(/ETag/);
  });

  it('concurrent updates each get their own header set', async () => {
    const t = new MockTransport(async () => { await new Promise((r) => setTimeout(r, 5)); return ok204(); });
    const c = makeClient(env, t);
    await Promise.all([
      c.updateRecord('accounts', ID, { a: 1 }, { bypassBusinessLogicExecution: { customSync: true, customAsync: false } }),
      c.updateRecord('accounts', ID, { b: 2 }),
      c.updateRecord('accounts', ID, { c: 3 }, { suppressCallbackRegistrationExpanderJob: true }),
    ]);
    const byBody = Object.fromEntries(t.calls.map((r) => [r.bodyText, r]));
    expect(header(byBody['{"a":1}'], BYPASS_HEADER)).toBe('CustomSync');
    expect(header(byBody['{"b":2}'], BYPASS_HEADER)).toBeUndefined();
    expect(header(byBody['{"b":2}'], SUPPRESS_FLOW_HEADER)).toBeUndefined();
    expect(header(byBody['{"c":3}'], SUPPRESS_FLOW_HEADER)).toBe('true');
    expect(header(byBody['{"c":3}'], BYPASS_HEADER)).toBeUndefined();
  });
});

describe('DataverseUpdateExecutionService', () => {
  const inspected: InspectedRecord = { entity: 'account', entitySet: 'accounts', id: ID, primaryName: 'A', etag: 'W/"1"', record: {}, attributes: [], entitySets: {} };

  it('marks suppression-related failures for an explicit retry and never retries itself', async () => {
    const t = new MockTransport(() => dvError(403, 'prvBypassCustomBusinessLogic missing'));
    const out = await DataverseUpdateExecutionService.execute(makeClient(env, t), inspected, { payload: { name: 'x' }, fileUploads: [], fileDeletes: [] }, { bypassBusinessLogicExecution: { customSync: true, customAsync: false } });
    expect(out.ok).toBe(false);
    expect(out.suppressionRelated).toBe(true);
    expect(out.error?.status).toBe(403);
    expect(t.calls).toHaveLength(1);
    const hist = await DataverseUpdateExecutionService.history();
    expect(hist[0]).toMatchObject({ ok: false, customSync: true, attributes: ['name'] });
    expect(JSON.stringify(hist[0])).not.toContain('"x"'); // values are not stored
  });

  it('reports success only on a real 2xx response', async () => {
    const t = new MockTransport(ok204);
    const out = await DataverseUpdateExecutionService.execute(makeClient(env, t), inspected, { payload: { name: 'x', 'parentaccountid@odata.bind': '/accounts(1)' }, fileUploads: [], fileDeletes: [] }, defaultExecutionOptions());
    expect(out.ok).toBe(true);
    expect(out.status).toBe(204);
    expect(out.attributes).toEqual(['name', 'parentaccountid']);
  });
});
