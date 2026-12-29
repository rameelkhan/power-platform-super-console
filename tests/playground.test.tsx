import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CollectionService, emptyCollection, emptyRequest } from '../src/shared/services/CollectionService';
import { exportPostmanCollection, importPostmanCollection } from '../src/shared/services/PostmanService';
import { WebApiPlaygroundService, fullRequestUrl, normalizeRequest, parseRequestUrl, resolveRequestUrl, variablesMap } from '../src/shared/services/WebApiPlaygroundService';
import { useAppStore } from '../src/ui/state/appStore';
import Playground from '../src/ui/features/playground/Playground';
import { MockTransport, header, makeClient, makeEnv } from './helpers';

const env = makeEnv();
const kv = (key: string, value: string, enabled = true) => ({ id: key, key, value, enabled });
const importUrl = (url: unknown) => importPostmanCollection({ info: { name: 'c' }, item: [{ name: 'r', request: { method: 'GET', url } }] }).collection.requests[0];

describe('request URLs', () => {
  it('shows the query of an imported GET request in the URL', () => {
    expect(fullRequestUrl(importUrl({ raw: '{{webapiurl}}accounts?$select=name', query: [{ key: '$select', value: 'name' }, { key: '$top', value: '5', disabled: true }] }))).toBe('{{webapiurl}}accounts?$select=name');
  });
  it('builds the URL when Postman gives only its parts, or an empty parameter list', () => {
    expect(fullRequestUrl(importUrl({ protocol: 'https', host: ['org', 'crm', 'dynamics', 'com'], path: ['api', 'data', 'v9.2', 'accounts'], query: [{ key: '$top', value: '1' }] }))).toBe('https://org.crm.dynamics.com/api/data/v9.2/accounts?$top=1');
    expect(fullRequestUrl(importUrl({ raw: '{{webapiurl}}accounts?$top=1', query: [] }))).toBe('{{webapiurl}}accounts?$top=1');
  });
  it('does not encode twice and survives export and import', () => {
    const r = importUrl({ raw: 'contacts?$filter=a%20eq%201', query: [{ key: '$filter', value: 'a%20eq%201' }] });
    expect(resolveRequestUrl(r, env, {})).toMatch(/contacts\?\$filter=a%20eq%201$/);
    const c = emptyCollection(); c.requests = [emptyRequest({ url: 'x', query: [kv('$filter', "d ge 2020-01-01T00:00:00+03:00 and n eq 'a&b 50%'")] })];
    expect(importPostmanCollection(exportPostmanCollection(c)).collection.requests[0].query[0].value).toBe(c.requests[0].query[0].value);
  });
  it('splits a typed URL, keeps switched-off parameters and variables that hold query text', () => {
    const p = parseRequestUrl("accounts?$select=name&$filter=n eq 'x'", [kv('$top', '5', false)]);
    expect([p.url, p.query.map((q) => `${q.key}=${q.value}`)]).toEqual(['accounts', ['$select=name', "$filter=n eq 'x'", '$top=5']]);
    expect(parseRequestUrl('accounts?{{opts}}', []).url).toBe('accounts?{{opts}}');
    expect(resolveRequestUrl(normalizeRequest(emptyRequest({ url: "F(a=@p1)?@p1='x'" })), env, {})).toMatch(/F\(a=@p1\)\?@p1='x'$/);
  });
  it('resolves variables inside variables; an empty one does not hide the built-in', () => {
    const vars = variablesMap(env, [kv('url', ''), kv('webapiurl', '{{url}}/api/data/v{{version}}/')]);
    expect(resolveRequestUrl(emptyRequest({ url: '{{webapiurl}}accounts' }), env, vars)).toBe(`${env.url}/api/data/v9.2/accounts`);
  });
});

describe('document upload', () => {
  const URL_ = 'accounts(11111111-1111-1111-1111-111111111111)/new_document';
  const upload = (t: MockTransport, file: File | null, patch = {}) => WebApiPlaygroundService.send(makeClient(env, t), emptyRequest({ method: 'PATCH', url: URL_, bodyMode: 'file', ...patch }), {}, undefined, { file });

  it('sends a small file in one PATCH with its bytes and name', async () => {
    const t = new MockTransport(() => ({ status: 204 }));
    await upload(t, new File([new Uint8Array([0, 255, 7])], 'a b.pdf'));
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toMatchObject({ method: 'PATCH', bodyBase64: btoa(String.fromCharCode(0, 255, 7)) });
    expect([header(t.calls[0], 'Content-Type'), header(t.calls[0], 'x-ms-file-name')]).toEqual(['application/octet-stream', 'a b.pdf']);
  });
  it('sends an Arabic file name through the URL of an upload in parts', async () => {
    const t = new MockTransport((r) => (header(r, 'x-ms-transfer-mode') ? { status: 200, headers: { Location: `${env.url}/api/data/v9.2/${URL_}?sessiontoken=abc`, 'x-ms-chunk-size': '4' } } : { status: 206 }));
    await upload(t, new File(['1234567890'], 'تقرير.pdf'));
    expect(t.calls.map((c) => header(c, 'Content-Range'))).toEqual([undefined, 'bytes 0-3/10', 'bytes 4-7/10', 'bytes 8-9/10']);
    expect(t.calls.map((c) => c.bodyBase64 && atob(c.bodyBase64))).toEqual([undefined, '1234', '5678', '90']);
    expect(t.calls.every((c) => c.url.includes(`x-ms-file-name=${encodeURIComponent('تقرير.pdf')}`))).toBe(true);
    expect(t.calls[1].url).toContain('sessiontoken=abc');
    expect(t.calls.some((c) => header(c, 'x-ms-file-name'))).toBe(false);
  });
  it('asks for a file, and keeps only its name in a collection', async () => {
    const t = new MockTransport(() => ({ status: 204 }));
    await expect(upload(t, null)).rejects.toThrow(/Choose the file/);
    expect(t.calls).toHaveLength(0);
    const c = emptyCollection(); c.requests = [emptyRequest({ method: 'PATCH', url: URL_, bodyMode: 'file', fileName: 'a.pdf' })];
    expect(importPostmanCollection(exportPostmanCollection(c)).collection.requests[0]).toMatchObject({ bodyMode: 'file', fileName: 'a.pdf' });
  });
});

describe('Playground collections', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  const open = async () => {
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<Playground />);
    return screen.findByLabelText('Request URL');
  };

  it('saves a request into a new collection, then a copy into a folder', async () => {
    fireEvent.change(await open(), { target: { value: 'accounts?$top=5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save to collection' }));
    fireEvent.change(screen.getByLabelText('New collection name'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save request' }));
    await waitFor(async () => expect((await CollectionService.list())[0]?.requests[0]).toMatchObject({ name: 'GET accounts', url: 'accounts' }));
    expect(await screen.findByText('accounts?$top=5')).toBeInTheDocument(); // shown in the collection tree
    const c = (await CollectionService.list())[0];
    await CollectionService.addFolder(c.id, c.id, 'Reads');
    fireEvent.click(await screen.findByRole('button', { name: 'Save as' }));
    await screen.findByRole('option', { name: 'Reads' });
    fireEvent.change(screen.getByLabelText('Folder'), { target: { value: (await CollectionService.list())[0].folders[0].id } });
    fireEvent.click(screen.getByRole('button', { name: 'Save request' }));
    await waitFor(async () => expect((await CollectionService.list())[0].folders[0].requests[0]?.name).toBe('GET accounts (copy)'));
    expect((await CollectionService.list())[0].requests).toHaveLength(1);
  });

  it('switches a GET request to PATCH when a file is to be uploaded', async () => {
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Body' }));
    fireEvent.change(screen.getByLabelText('Body type'), { target: { value: 'file' } });
    expect(screen.getByLabelText('HTTP method')).toHaveValue('PATCH');
    fireEvent.change(screen.getByLabelText('File to upload'), { target: { files: [new File(['x'], 'case.pdf')] } });
    expect(await screen.findByText(/case\.pdf ·/)).toBeInTheDocument();
  });

  it('keeps the typed text and the parameters in step', async () => {
    const box = await open();
    fireEvent.change(box, { target: { value: 'accounts?$select=name&' } });
    expect(box).toHaveValue('accounts?$select=name&');
    fireEvent.change(screen.getByDisplayValue('name'), { target: { value: 'name,revenue' } });
    expect(box).toHaveValue('accounts?$select=name,revenue');
  });
});
