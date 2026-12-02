import { describe, expect, it } from 'vitest';
import { isGuid, normalizeGuid, sameGuid } from '../src/shared/utils/guid';
import { parseCsv, parseCsvObjects, toCsv } from '../src/shared/utils/csv';
import { base64ToUtf8, utf8ToBase64 } from '../src/shared/utils/encoding';
import { guessEnvironmentType, isDataverseUrl, isWebApiUrlFor, listUrl, normalizeOrigin, parseCrmUrl, recordUrl, redactPath } from '../src/shared/utils/url';
import { builtInVariables, buildQueryString, odataToQuery, resolveRequestUrl, substitute, WebApiPlaygroundService } from '../src/shared/services/WebApiPlaygroundService';
import { emptyRequest } from '../src/shared/services/CollectionService';
import { MockTransport, header, json, makeClient, makeContext, makeEnv } from './helpers';

describe('GUID helpers', () => {
  it('validates and normalises', () => {
    expect(isGuid('{3F2504E0-4F89-11D3-9A0C-0305E82C3301}')).toBe(true);
    expect(isGuid('3f2504e0-4f89-11d3-9a0c')).toBe(false);
    expect(normalizeGuid(' {3F2504E0-4F89-11D3-9A0C-0305E82C3301} ')).toBe('3f2504e0-4f89-11d3-9a0c-0305e82c3301');
    expect(sameGuid('{A0000000-0000-0000-0000-000000000000}', 'a0000000-0000-0000-0000-000000000000')).toBe(true);
  });
});

describe('CSV', () => {
  it('escapes and parses quotes, commas and newlines', () => {
    const csv = toCsv([{ a: 'x,y', b: 'he said "hi"', c: 'line1\nline2' }, { a: 1, b: null, c: { k: 1 } }]);
    const rows = parseCsv(csv);
    expect(rows[1]).toEqual(['x,y', 'he said "hi"', 'line1\nline2']);
    expect(rows[2]).toEqual(['1', '', '{"k":1}']);
    expect(parseCsvObjects('﻿Id,1033\r\nx,Hello').rows[0]).toEqual({ Id: 'x', '1033': 'Hello' });
    expect(() => parseCsv('"unterminated')).toThrow();
  });
});

describe('Encoding', () => {
  it('round-trips UTF-8 through base64 (web resource content)', () => {
    const s = 'const s = "مرحبا – ü – 😀";';
    expect(base64ToUtf8(utf8ToBase64(s))).toBe(s);
  });
});

describe('Environment detection from URLs', () => {
  it('recognises Dataverse org hosts only', () => {
    expect(isDataverseUrl('https://contoso.crm.dynamics.com/main.aspx')).toBe(true);
    expect(isDataverseUrl('https://contoso.crm4.dynamics.com/')).toBe(true);
    expect(isDataverseUrl('https://contoso.crm.microsoftdynamics.us/')).toBe(true);
    expect(isDataverseUrl('https://make.powerapps.com/')).toBe(false);
    expect(isDataverseUrl('https://contoso.api.crm.dynamics.com/')).toBe(false);
    expect(isDataverseUrl('https://globaldisco.crm.dynamics.com/')).toBe(false);
    expect(isDataverseUrl('http://contoso.crm.dynamics.com/')).toBe(false);
  });
  it('parses the UCI URL (app, entity, record, view)', () => {
    const p = parseCrmUrl('https://Contoso.crm.dynamics.com/main.aspx?appid=AAAAAAAA-0000-0000-0000-000000000001&pagetype=entityrecord&etn=account&id=%7BBBBBBBBB-0000-0000-0000-000000000002%7D');
    expect(p).toMatchObject({ origin: 'https://contoso.crm.dynamics.com', appId: 'aaaaaaaa-0000-0000-0000-000000000001', pageType: 'entityrecord', entityName: 'account', recordId: 'bbbbbbbb-0000-0000-0000-000000000002' });
  });
  it('guesses environment types and builds navigation URLs', () => {
    expect(guessEnvironmentType('https://contoso-dev.crm.dynamics.com')).toBe('DEV');
    expect(guessEnvironmentType('https://contoso-uat.crm.dynamics.com')).toBe('UAT');
    expect(guessEnvironmentType('https://contosotest.crm.dynamics.com')).toBe('OTHER');
    expect(guessEnvironmentType('https://contoso-test.crm.dynamics.com')).toBe('TEST');
    expect(guessEnvironmentType('https://contoso-prod.crm.dynamics.com')).toBe('PROD');
    expect(normalizeOrigin('contoso.crm.dynamics.com/main.aspx')).toBe('https://contoso.crm.dynamics.com');
    expect(recordUrl('https://c.crm.dynamics.com', 'account', '{A0000000-0000-0000-0000-000000000000}', 'app1')).toBe('https://c.crm.dynamics.com/main.aspx?appid=app1&pagetype=entityrecord&etn=account&id=a0000000-0000-0000-0000-000000000000');
    expect(listUrl('https://c.crm.dynamics.com', 'contact', undefined, 'v1')).toContain('pagetype=entitylist&etn=contact&viewid=v1&viewType=1039');
    expect(isWebApiUrlFor('https://c.crm.dynamics.com/api/data/v9.2/accounts', 'https://c.crm.dynamics.com')).toBe(true);
    expect(isWebApiUrlFor('https://c.crm.dynamics.com/api/data/x', 'https://c.crm.dynamics.com')).toBe(false);
    expect(redactPath('accounts?$filter=name eq \'x\'&$top=1')).toBe('accounts?$filter=…&$top=…');
  });
});

describe('Web API Playground request generation', () => {
  const env = makeEnv();
  it('substitutes built-in and collection variables', () => {
    const vars = { ...builtInVariables(env), id: '123' };
    expect(substitute('{{webapiurl}}accounts({{ id }})', vars)).toBe('https://contoso-dev.crm.dynamics.com/api/data/v9.2/accounts(123)');
    const missing = new Set<string>();
    substitute('{{nope}}', vars, missing);
    expect(Array.from(missing)).toEqual(['nope']);
  });
  it('builds OData query strings', () => {
    const q = odataToQuery({ select: 'name,accountid', filter: "name eq 'A&B'", top: '5', count: true });
    expect(buildQueryString(q, {})).toBe("$select=name,accountid&$filter=name%20eq%20'A%26B'&$top=5&$count=true");
    const r = emptyRequest({ url: 'accounts', query: q });
    expect(resolveRequestUrl(r, env, {})).toMatch(/^https:\/\/contoso-dev\.crm\.dynamics\.com\/api\/data\/v9\.2\/accounts\?\$select=/);
    expect(resolveRequestUrl(emptyRequest({ url: '/api/data/v9.1/WhoAmI' }), env, {})).toBe(`${env.url}/api/data/v9.1/WhoAmI`);
  });
  it('sends through the central client (impersonation, raw body, explicit authenticated identity)', async () => {
    const t = new MockTransport(() => json({ ok: true }));
    const c = makeClient(env, t, { impersonation: makeContext(env) });
    await WebApiPlaygroundService.send(c, emptyRequest({ method: 'POST', url: 'accounts', body: '{"name":"{{n}}"}', bodyMode: 'json', headers: [{ id: '1', key: 'X-Test', value: 'yes', enabled: true }] }), { n: 'Zed' });
    expect(t.last.bodyText).toBe('{"name":"Zed"}');
    expect(header(t.last, 'X-Test')).toBe('yes');
    expect(header(t.last, 'CallerObjectId')).toBeDefined();
    await WebApiPlaygroundService.send(c, emptyRequest({ url: 'WhoAmI', identity: 'authenticated' }), {});
    expect(header(t.last, 'CallerObjectId')).toBeUndefined();
    await expect(WebApiPlaygroundService.send(c, emptyRequest({ url: '{{missing}}' }), {})).rejects.toThrow(/Unresolved variables/);
  });
  it('never retries non-GET playground requests', async () => {
    const t = new MockTransport(() => ({ ...json({ error: { message: 'busy' } }, 503) }));
    await expect(WebApiPlaygroundService.send(makeClient(env, t), emptyRequest({ method: 'DELETE', url: 'accounts(1)' }), {})).rejects.toBeDefined();
    expect(t.calls).toHaveLength(1);
  });
});
