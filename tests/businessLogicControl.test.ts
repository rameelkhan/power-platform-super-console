import { describe, expect, it } from 'vitest';
import { MockTransport, dvError, header, makeClient, makeEnv } from './helpers';
import { BYPASS_HEADER, SUPPRESS_FLOW_HEADER, defaultExecutionOptions } from '../src/shared/dataverse/executionHeaders';
import { BusinessLogicControlService as B, optionsForPreset, presetOf } from '../src/shared/services/BusinessLogicControlService';
import { DataverseError } from '../src/shared/dataverse/errors';

const env = makeEnv();
const ID = '11111111-2222-3333-4444-555555555555';
const created = () => ({ status: 204, statusText: 'No Content', headers: { 'OData-EntityId': `${env.url}/api/data/v9.2/accounts(${ID})` } });

describe('BusinessLogicControlService', () => {
  it('maps presets to headers and back', () => {
    expect(B.summarize(optionsForPreset('normal')).headers).toEqual({});
    expect(B.summarize(optionsForPreset('custom-sync')).headers[BYPASS_HEADER]).toBe('CustomSync');
    expect(B.summarize(optionsForPreset('custom-async')).headers[BYPASS_HEADER]).toBe('CustomAsync');
    expect(B.summarize(optionsForPreset('custom-workflows')).headers[BYPASS_HEADER]).toBe('CustomSync,CustomAsync');
    expect(B.summarize(optionsForPreset('power-automate')).headers).toEqual({ [SUPPRESS_FLOW_HEADER]: 'true' });
    for (const p of ['normal', 'custom-sync', 'custom-async', 'custom-workflows', 'power-automate'] as const) expect(presetOf(optionsForPreset(p))).toBe(p);
  });

  it('never claims bypass headers stop Power Automate, and never claims system logic is skipped', () => {
    const s = B.summarize(optionsForPreset('custom-workflows'));
    const flow = s.coverage.find((c) => c.target.startsWith('Power Automate'))!;
    expect(flow.coverage).toBe('runs');
    expect(flow.note).toMatch(/do not stop cloud flows/i);
    expect(s.coverage.filter((c) => c.coverage === 'not-controllable').length).toBeGreaterThanOrEqual(2);
    expect(s.privileges[0]).toMatch(/prvBypassCustomBusinessLogic/);
    expect(B.summarize(optionsForPreset('power-automate')).coverage.find((c) => c.target.startsWith('Power Automate'))!.coverage).toBe('bypassed');
  });

  it('sends the headers on create (POST) and only for that request', async () => {
    const t = new MockTransport(created);
    const c = makeClient(env, t);
    const r = await B.create(c, 'accounts', { name: 'x' }, optionsForPreset('custom-sync'));
    expect(r.id).toBe(ID);
    expect(t.last.method).toBe('POST');
    expect(header(t.last, BYPASS_HEADER)).toBe('CustomSync');
    await B.create(c, 'accounts', { name: 'y' });
    expect(header(t.last, BYPASS_HEADER)).toBeUndefined();
  });

  it('upsert modes set the right preconditions and report create vs update', async () => {
    const t = new MockTransport(() => ({ status: 201, statusText: 'Created', headers: {} }));
    const c = makeClient(env, t);
    const up = await B.upsert(c, 'accounts', ID, { name: 'a' }, optionsForPreset('custom-async'));
    expect(up.created).toBe(true);
    expect(header(t.last, 'If-Match')).toBeUndefined();
    expect(header(t.last, BYPASS_HEADER)).toBe('CustomAsync');
    await B.upsert(c, 'accounts', ID, {}, defaultExecutionOptions(), 'update-only');
    expect(header(t.last, 'If-Match')).toBe('*');
    await B.upsert(c, 'accounts', ID, {}, defaultExecutionOptions(), 'create-only');
    expect(header(t.last, 'If-None-Match')).toBe('*');
  });

  it('never sends the legacy BypassCustomPluginExecution header', async () => {
    const t = new MockTransport(created);
    const c = makeClient(env, t);
    await B.create(c, 'accounts', {}, { ...defaultExecutionOptions(), bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: true, ...({ bypassCustomPluginExecution: true } as object) });
    expect(header(t.last, 'MSCRM.BypassCustomPluginExecution')).toBeUndefined();
    expect(header(t.last, BYPASS_HEADER)).toBe('CustomSync,CustomAsync');
    expect(header(t.last, SUPPRESS_FLOW_HEADER)).toBe('true');
  });

  it('explains privilege failures but does not retry', async () => {
    const t = new MockTransport(() => dvError(403, 'Principal user is missing prvBypassCustomBusinessLogic privilege'));
    const c = makeClient(env, t);
    const o = optionsForPreset('custom-sync');
    let err: unknown;
    try { await B.create(c, 'accounts', {}, o); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(DataverseError);
    expect(B.explainFailure(err, o)).toMatch(/prvBypassCustomBusinessLogic/);
    expect(B.explainFailure(err, defaultExecutionOptions())).toBeNull();
    expect(t.calls).toHaveLength(1);
  });
});
