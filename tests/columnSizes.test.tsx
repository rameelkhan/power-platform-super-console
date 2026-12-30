import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ColumnSizeService, formatKB, mbToKB, sizeProblem } from '../src/shared/services/ColumnSizeService';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import ColumnSizeManager from '../src/ui/features/columnSizes/ColumnSizeManager';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';

const label = (l: string) => ({ UserLocalizedLabel: { Label: l, LanguageCode: 1033 }, LocalizedLabels: [{ Label: l, LanguageCode: 1033 }, { Label: 'عربي', LanguageCode: 1025 }] });

function world(opts: { ignore?: string; failPublish?: boolean } = {}) {
  const file = (name: string, more = {}) => ({ '@odata.type': '#Microsoft.Dynamics.CRM.FileAttributeMetadata', LogicalName: name, DisplayName: label(name), MaxSizeInKB: 32768, IsManaged: false, IsCustomizable: { Value: true }, RequiredLevel: { Value: 'None' }, ...more });
  const defs: Record<string, any> = {
    'new_request.new_document': file('new_document'),
    'new_request.new_photo': { ...file('new_photo'), '@odata.type': '#Microsoft.Dynamics.CRM.ImageAttributeMetadata', MaxSizeInKB: 10240, CanStoreFullImage: false },
    'ven_table.ven_file': file('ven_file', { IsManaged: true, IsCustomizable: { Value: false } }),
  };
  const published: string[] = [];
  const t = new MockTransport((r) => {
    const url = decodeURIComponent(r.url); const p = url.split('/api/data/v9.2/')[1]; const body = r.bodyText ? JSON.parse(r.bodyText) : undefined;
    const m = p.match(/^EntityDefinitions\(LogicalName='(\w+)'\)\/Attributes\(LogicalName='(\w+)'\)/);
    if (m) {
      const key = `${m[1]}.${m[2]}`;
      if (r.method === 'PUT') { if (key !== opts.ignore) defs[key] = body; return { status: 204 }; }
      return json({ '@odata.context': 'x', ...defs[key] });
    }
    if (p.startsWith('RetrieveMetadataChanges')) {
      const wanted = p.includes('"ImageType"') ? 'Image' : 'File';
      return json({ EntityMetadata: ['new_request', 'ven_table'].map((table) => ({ LogicalName: table, DisplayName: label(table), Attributes: Object.entries(defs).filter(([k, d]) => k.startsWith(`${table}.`) && d['@odata.type'].includes(wanted)).map(([, d]) => d) })) });
    }
    if (p.startsWith('solutions?')) return json({ value: [{ uniquename: 'core', friendlyname: 'Core', publisherid: { customizationprefix: 'new' } }] });
    if (p === 'PublishXml') { if (opts.failPublish) return dvError(400, 'locked'); published.push(body.ParameterXml); return { status: 204 }; }
    return json({ value: [] });
  });
  return { t, defs, published, client: makeClient(makeEnv(), t) };
}

describe('sizes', () => {
  it('converts MB and shows sizes', () => {
    expect(['128', ' 0.5 ', '0', '', '-1', '1e3', 'abc'].map(mbToKB)).toEqual([131072, 512, undefined, undefined, undefined, undefined, undefined]);
    expect([512, 32768, 10485760].map(formatKB)).toEqual(['512 KB', '32 MB', '10 GB']);
  });
  it('knows the limit of each type', () => {
    expect(sizeProblem(10485760, [{ type: 'File' }])).toBeUndefined();
    expect(sizeProblem(10485761, [{ type: 'File' }])).toMatch(/10 GB/);
    expect(sizeProblem(30720, [{ type: 'Image' }])).toBeUndefined();
    expect(sizeProblem(30721, [{ type: 'File' }, { type: 'Image' }])).toMatch(/30 MB/);
  });
});

describe('changing the size', () => {
  it('lists file and image columns of all tables', async () => {
    const list = await ColumnSizeService.columns(world().client);
    expect(list.map((c) => [c.key, c.type, c.sizeKB, !!c.locked])).toEqual([['new_request.new_document', 'File', 32768, false], ['new_request.new_photo', 'Image', 10240, false], ['ven_table.ven_file', 'File', 32768, true]]);
  });
  it('sends the full definition with only the size changed, and publishes each table once', async () => {
    const w = world(); const before = w.defs['new_request.new_document']; const list = await ColumnSizeService.columns(w.client);
    const r = await ColumnSizeService.setSize(w.client, list, 30720, { solution: 'core' });
    expect(r.results.map((x) => x.ok)).toEqual([true, true, false]);
    expect(w.defs['new_request.new_document']).toEqual({ ...before, '@odata.type': 'Microsoft.Dynamics.CRM.FileAttributeMetadata', MaxSizeInKB: 30720 });
    expect(w.defs['new_request.new_photo']).toMatchObject({ '@odata.type': 'Microsoft.Dynamics.CRM.ImageAttributeMetadata', MaxSizeInKB: 30720, CanStoreFullImage: false });
    const put = w.t.calls.find((c) => c.method === 'PUT')!;
    expect([header(put, 'MSCRM.MergeLabels'), header(put, 'MSCRM.SolutionUniqueName')]).toEqual(['true', 'core']);
    expect(put.url).toMatch(/Attributes\(LogicalName='new_document'\)$/);
    expect(w.published).toHaveLength(1);
    expect(w.published[0].match(/<entity>/g)).toHaveLength(1);
  });
  it('stores full images only when asked', async () => {
    const w = world(); const list = (await ColumnSizeService.columns(w.client)).filter((c) => !c.locked);
    await ColumnSizeService.setSize(w.client, list, 20480, { storeFullImage: true });
    expect(w.defs['new_request.new_photo'].CanStoreFullImage).toBe(true);
    expect(w.defs['new_request.new_document']).not.toHaveProperty('CanStoreFullImage');
  });
  it('refuses a size above the limit before any request', async () => {
    const w = world(); const list = await ColumnSizeService.columns(w.client); const calls = w.t.calls.length;
    await expect(ColumnSizeService.setSize(w.client, list, 40000)).rejects.toThrow(/30 MB/);
    expect(w.t.calls).toHaveLength(calls);
  });
  it('reports a size that did not stick, a failed publish, and a cancel', async () => {
    const w = world({ ignore: 'new_request.new_document', failPublish: true }); const list = (await ColumnSizeService.columns(w.client)).filter((c) => !c.locked);
    const r = await ColumnSizeService.setSize(w.client, list, 20480);
    expect(r).toMatchObject({ results: [{ ok: false, message: expect.stringMatching(/still reports 32 MB/) }, { ok: true }], publishError: 'locked' });
    const stop = new AbortController(); stop.abort(); const calls = w.t.calls.length;
    expect((await ColumnSizeService.setSize(w.client, list, 20480, { signal: stop.signal })).results.every((x) => /Cancelled/.test(x.message!))).toBe(true);
    expect(w.t.calls).toHaveLength(calls);
  });
});

describe('File & Image Size Manager screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  it('filters by the picked table and starts a new selection for another table', async () => {
    const env = makeEnv(); const w = world(); setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<ColumnSizeManager />);
    await screen.findAllByText('new_document');
    fireEvent.click(screen.getByLabelText('Hide locked columns'));
    expect(screen.getAllByText('ven_file').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByLabelText('Table'));
    expect(screen.getAllByRole('option').map((o) => o.id && o.querySelector('.font-mono')?.textContent).filter(Boolean)).toEqual(['new_request', 'ven_table']);
    fireEvent.keyDown(screen.getByLabelText('Table'), { key: 'Escape' });
    const pick = (v: string) => fireEvent.change(screen.getByLabelText('Table'), { target: { value: v } });
    pick('new_request');
    expect(screen.queryByText('ven_file')).toBeNull();
    fireEvent.click(screen.getAllByText('new_document')[0].closest('tr')!.querySelector('input')!);
    expect(screen.getByRole('button', { name: 'Set size (1)' })).toBeInTheDocument();
    pick('ven_table');
    expect(screen.queryByText('new_document')).toBeNull();
    expect(screen.getByRole('button', { name: 'Set size (0)' })).toBeDisabled();
    pick('');
    expect(screen.getAllByText('new_document').length).toBeGreaterThan(0);
  });
  it('checks the size against the selected types, then changes after a confirmation', async () => {
    const env = makeEnv(); const w = world(); setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<ColumnSizeManager />);
    const tick = (name: string) => fireEvent.click(screen.getAllByText(name)[0].closest('tr')!.querySelector('input')!);
    await screen.findAllByText('new_document');
    expect(screen.queryByText('ven_file')).toBeNull();
    tick('new_document'); tick('new_photo');
    fireEvent.change(screen.getByLabelText('New maximum in MB'), { target: { value: '128' } });
    expect(screen.getByRole('alert')).toHaveTextContent('at most 30 MB');
    expect(screen.getByRole('button', { name: 'Set size (2)' })).toBeDisabled();
    tick('new_photo');
    fireEvent.click(screen.getByRole('button', { name: 'Set size (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Change and publish' }));
    expect(await screen.findByText(/1 column\(s\) set and published/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('128 MB')).toBeInTheDocument());
    expect(w.defs['new_request.new_document'].MaxSizeInKB).toBe(131072);
    expect(w.defs['new_request.new_photo'].MaxSizeInKB).toBe(10240);
  });
});
