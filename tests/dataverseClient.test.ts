import { describe, expect, it, vi } from 'vitest';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';
import { DataverseError, ReadOnlyModeError, RequestAbortedError, RequestTimeoutError } from '../src/shared/dataverse/errors';

const env = makeEnv();

describe('DataverseClient (mocked transport)', () => {
  it('resolves relative paths against the Web API root and sends OData headers', async () => {
    const t = new MockTransport(() => json({ UserId: 'x' }));
    const c = makeClient(env, t);
    await c.get('WhoAmI');
    expect(t.last.url).toBe('https://contoso-dev.crm.dynamics.com/api/data/v9.2/WhoAmI');
    expect(header(t.last, 'OData-Version')).toBe('4.0');
    expect(header(t.last, 'OData-MaxVersion')).toBe('4.0');
    expect(header(t.last, 'Accept')).toBe('application/json');
    expect(header(t.last, 'Prefer')).toContain('odata.include-annotations');
  });

  it('honours the configured API version', async () => {
    const t = new MockTransport(() => json({}));
    await makeClient(makeEnv({ apiVersion: 'v9.1' }), t).get('accounts');
    expect(t.last.url).toContain('/api/data/v9.1/accounts');
  });

  it('refuses to send requests to another origin', async () => {
    const t = new MockTransport(() => json({}));
    await expect(makeClient(env, t).get('https://evil.example.com/api/data/v9.2/accounts')).rejects.toThrow(/origin/);
    expect(t.calls).toHaveLength(0);
  });

  it('serialises JSON bodies with a Content-Type', async () => {
    const t = new MockTransport(() => ({ status: 204, statusText: 'No Content' }));
    await makeClient(env, t).patch('accounts(00000000-0000-0000-0000-000000000001)', { name: 'A' });
    expect(t.last.method).toBe('PATCH');
    expect(t.last.bodyText).toBe('{"name":"A"}');
    expect(header(t.last, 'Content-Type')).toContain('application/json');
  });

  it('blocks writes in read-only mode before sending', async () => {
    const t = new MockTransport(() => json({}));
    const c = makeClient(env, t, { settings: { readOnlyMode: true } });
    await expect(c.post('accounts', { name: 'x' })).rejects.toBeInstanceOf(ReadOnlyModeError);
    await expect(makeClient(makeEnv({ readOnly: true }), t).delete('accounts(00000000-0000-0000-0000-000000000001)')).rejects.toBeInstanceOf(ReadOnlyModeError);
    expect(t.calls).toHaveLength(0);
    await c.get('accounts'); // reads still allowed
    expect(t.calls).toHaveLength(1);
  });

  it('retries 429 using Retry-After, then succeeds', async () => {
    const sleep = vi.fn(async () => undefined);
    const t = new MockTransport((_r, n) => (n === 1 ? { ...dvError(429, 'Too many requests'), headers: { 'retry-after': '2', 'content-type': 'application/json' } } : json({ value: [] })));
    const c = makeClient(env, t);
    (c as any).deps.sleep = sleep;
    const r = await c.request({ method: 'GET', path: 'accounts' });
    expect(r.attempts).toBe(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('retries transient 503 for GET but never for PATCH', async () => {
    const t1 = new MockTransport((_r, n) => (n < 3 ? dvError(503, 'busy') : json({})));
    await makeClient(env, t1).get('accounts');
    expect(t1.calls).toHaveLength(3);
    const t2 = new MockTransport(() => dvError(503, 'busy'));
    await expect(makeClient(env, t2).patch('accounts(00000000-0000-0000-0000-000000000001)', {})).rejects.toBeInstanceOf(DataverseError);
    expect(t2.calls).toHaveLength(1);
  });

  it('stops retrying after maxRetries', async () => {
    const t = new MockTransport(() => dvError(503, 'busy'));
    await expect(makeClient(env, t, { settings: { maxRetries: 2 } }).get('accounts')).rejects.toMatchObject({ status: 503 });
    expect(t.calls).toHaveLength(3);
  });

  it('normalises Dataverse errors with hints (401 / 403 / 412)', async () => {
    const t = new MockTransport(() => dvError(401, 'Unauthorized'));
    const err: any = await makeClient(env, t).get('accounts').catch((e) => e);
    expect(err).toBeInstanceOf(DataverseError);
    expect(err.status).toBe(401);
    expect(err.hint).toMatch(/session/i);
    const e412 = await makeClient(env, new MockTransport(() => dvError(412, 'Precondition failed'))).patch('accounts(00000000-0000-0000-0000-000000000001)', {}).catch((e) => e);
    expect(e412.hint).toMatch(/Concurrency conflict/);
  });

  it('reports timeouts and aborts', async () => {
    const t = new MockTransport(() => ({ status: 0, timedOut: true }));
    await expect(makeClient(env, t, { settings: { maxRetries: 0 } }).get('accounts')).rejects.toBeInstanceOf(RequestTimeoutError);
    const ctrl = new AbortController();
    const slow = new MockTransport(() => new Promise((r) => setTimeout(() => r(json({})), 50)));
    const p = makeClient(env, slow).request({ method: 'GET', path: 'accounts', signal: ctrl.signal });
    await new Promise((r) => setTimeout(r, 10)); // request is now in flight
    ctrl.abort();
    await expect(p).rejects.toBeInstanceOf(RequestAbortedError);
    expect(slow.aborted).toHaveLength(1); // cancellation forwarded to the transport
    const early = new AbortController();
    early.abort();
    await expect(makeClient(env, slow).request({ method: 'GET', path: 'accounts', signal: early.signal })).rejects.toBeInstanceOf(RequestAbortedError);
  });

  it('follows @odata.nextLink for pagination and sends maxpagesize', async () => {
    const t = new MockTransport((r) =>
      r.url.includes('page2') ? json({ value: [{ id: 3 }] }) : json({ value: [{ id: 1 }, { id: 2 }], '@odata.nextLink': 'https://contoso-dev.crm.dynamics.com/api/data/v9.2/accounts?page2' }),
    );
    const rows = await makeClient(env, t).getAll<{ id: number }>('accounts', { pageSize: 2 });
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(header(t.calls[0], 'Prefer')).toContain('odata.maxpagesize=2');
    expect(t.calls[1].url).toContain('page2');
  });

  it('respects maxRecords in getAll', async () => {
    const t = new MockTransport(() => json({ value: [{ id: 1 }, { id: 2 }], '@odata.nextLink': 'https://contoso-dev.crm.dynamics.com/api/data/v9.2/next' }));
    expect(await makeClient(env, t).getAll('accounts', { maxRecords: 3 })).toHaveLength(3);
  });

  it('create() returns the id from OData-EntityId', async () => {
    const t = new MockTransport(() => ({ status: 204, headers: { 'odata-entityid': 'https://contoso-dev.crm.dynamics.com/api/data/v9.2/accounts(11111111-2222-3333-4444-555555555555)' } }));
    expect(await makeClient(env, t).create('accounts', { name: 'x' })).toBe('11111111-2222-3333-4444-555555555555');
  });

  it('logs operations with redacted query values and no bodies', async () => {
    const log = vi.fn();
    const t = new MockTransport(() => json({}));
    await makeClient(env, t, { log }).request({ method: 'GET', path: "contacts?$filter=emailaddress1 eq 'secret@x.com'" });
    const entry = log.mock.calls[0][0];
    expect(entry.path).toBe('contacts?$filter=…');
    expect(JSON.stringify(entry)).not.toContain('secret@x.com');
    expect(entry.identity).toBe('authenticated');
  });
});
