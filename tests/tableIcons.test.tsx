import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SiteAccessError, TableIconService, cleanSvg, fetchSvg, iconResourceName, randomSuffix, validResourceName, validSuffix } from '../src/shared/services/TableIconService';
import { base64ToUtf8 } from '../src/shared/utils/encoding';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import TableIconManager from '../src/ui/features/tableIcons/TableIconManager';
import { MockTransport, dvError, header, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24"><path d="M0 0h24"/></svg>';
const label = (l: string) => ({ UserLocalizedLabel: { Label: l, LanguageCode: 1033 }, LocalizedLabels: [{ Label: l, LanguageCode: 1033 }, { Label: 'عربي', LanguageCode: 1025 }] });

function world(opts: { ignore?: string; failPublish?: boolean } = {}) {
  const defs: Record<string, any> = {
    new_case: { '@odata.context': 'x', LogicalName: 'new_case', DisplayName: label('Case'), IsCustomEntity: true, IsCustomizable: { Value: true }, IconVectorName: null, OwnershipType: 'UserOwned' },
    new_task: { LogicalName: 'new_task', DisplayName: label('Task'), IsCustomEntity: true, IsCustomizable: { Value: true }, IconVectorName: 'new_/icons/old.svg' },
    ven_locked: { LogicalName: 'ven_locked', DisplayName: label('Locked'), IsCustomEntity: true, IsManaged: true, IsCustomizable: { Value: false }, IconVectorName: null },
    account: { LogicalName: 'account', DisplayName: label('Account'), IsCustomEntity: false, IsCustomizable: { Value: true }, IconVectorName: null },
  };
  const resources: any[] = []; const published: string[] = [];
  const t = new MockTransport((r) => {
    const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1]; const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    const name = p.match(/^EntityDefinitions\(LogicalName='(\w+)'\)/)?.[1];
    if (name && r.method === 'PUT') { if (name !== opts.ignore) defs[name] = body; return { status: 204 }; }
    if (name) return json(defs[name]);
    if (p.startsWith('EntityDefinitions?')) return json({ value: Object.values(defs) });
    if (p === 'webresourceset' && resources.some((x) => x.name === body.name)) return dvError(400, 'A web resource with the same name already exists.');
    if (p === 'webresourceset') { resources.push({ webresourceid: guid(40 + resources.length), ...body }); return { status: 204, headers: { 'OData-EntityId': `x/webresourceset(${resources.at(-1).webresourceid})` } }; }
    if (p.startsWith('webresourceset?')) return json({ value: resources.filter((w) => !p.includes("name eq '") || p.includes(`name eq '${w.name}'`)) });
    if (p.startsWith('solutions?')) return json({ value: [{ uniquename: 'core', friendlyname: 'Core', publisherid: { customizationprefix: 'abc' } }] });
    if (p === 'PublishXml') { if (opts.failPublish) return dvError(400, 'locked'); published.push(body.ParameterXml); return { status: 204 }; }
    return json({ value: [] });
  });
  return { t, defs, resources, published, client: makeClient(makeEnv(), t) };
}
const icon = { id: guid(40), name: 'new_/icons/a.svg', displayName: '' };

describe('SVG check', () => {
  it('accepts a plain icon and gives it a size it can scale from', () => {
    expect(cleanSvg(SVG)).toContain('viewBox="0 0 24 24"');
    expect(cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"/>')).toContain('viewBox="0 0 20 10"');
    expect(cleanSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5"/>')).toContain('width="16"');
  });
  it.each([['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><script/></svg>', /script/], ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1" onload="x()"/>', /onload/], ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><image href="https://e.com/a.png"/></svg>', /another file/], ['<svg xmlns="http://www.w3.org/2000/svg"/>', /viewBox/], ['<html/>', /not a valid SVG/], ['nope', /not a valid SVG/]])('refuses %s', (svg, message) => {
    expect(() => cleanSvg(svg)).toThrow(message);
  });
  it('checks web resource names', () => {
    expect(['new_/icons/a.svg', 'abc_a'].every(validResourceName)).toBe(true);
    expect(['icons/a.svg', 'new_/a b.svg', 'new_//a.svg', 'new_/../a.svg'].some(validResourceName)).toBe(false);
  });
});

describe('assigning icons', () => {
  it('changes one property of the full definition, keeps labels, and publishes icon and tables together', async () => {
    const w = world(); const tables = await TableIconService.tables(w.client);
    const r = await TableIconService.assign(w.client, tables.filter((t) => t.custom && !t.locked), icon, { solution: 'core' });
    expect(r.results.every((x) => x.ok)).toBe(true);
    expect(w.defs.new_case).toEqual({ LogicalName: 'new_case', DisplayName: label('Case'), IsCustomEntity: true, IsCustomizable: { Value: true }, IconVectorName: icon.name, OwnershipType: 'UserOwned' });
    const put = w.t.calls.find((c) => c.method === 'PUT')!;
    expect([header(put, 'MSCRM.MergeLabels'), header(put, 'MSCRM.SolutionUniqueName')]).toEqual(['true', 'core']);
    expect(w.published).toHaveLength(1);
    expect(w.published[0]).toContain('<entity>new_case</entity>');
    expect(w.published[0]).toContain(guid(40));
  });
  it('reports locked tables and changes that did not stick, and publishes only the rest', async () => {
    const w = world({ ignore: 'new_case' }); const tables = await TableIconService.tables(w.client);
    const r = await TableIconService.assign(w.client, tables, null);
    expect(Object.fromEntries(r.results.map((x) => [x.table.logicalName, x.ok]))).toEqual({ account: false, new_case: true, new_task: true, ven_locked: false });
    expect(w.defs.new_task.IconVectorName).toBe('');
    const again = await TableIconService.assign(w.client, tables.filter((t) => t.logicalName === 'new_case'), icon);
    expect(again.results[0]).toMatchObject({ ok: false, message: expect.stringMatching(/still reports no icon/) });
    expect(w.published).toHaveLength(1);
  });
  it('says when publishing failed after the change', async () => {
    const w = world({ failPublish: true }); const [t] = (await TableIconService.tables(w.client)).filter((x) => x.logicalName === 'new_case');
    expect(await TableIconService.assign(w.client, [t], icon)).toMatchObject({ results: [{ ok: true }], publishError: 'locked' });
  });
  it('reuses an identical web resource and never overwrites another', async () => {
    const w = world(); const input = { name: icon.name, displayName: 'A', svg: SVG };
    const first = await TableIconService.createResource(w.client, input);
    expect(await TableIconService.createResource(w.client, input)).toMatchObject({ id: first.id });
    await expect(TableIconService.createResource(w.client, { ...input, svg: SVG.replace('24"/', '9"/').replace('h24', 'h9') })).rejects.toThrow(/already exists/);
    expect(w.resources).toHaveLength(1);
  });
});

describe('fixed icon names', () => {
  it('uses the solution prefix, /images/entity/ and the table without its own prefix', () => {
    expect(iconResourceName('moj', 'moj_expertresponsecomplaintrequest')).toBe('moj_/images/entity/expertresponsecomplaintrequest.svg');
    expect(iconResourceName('abc', 'new_case_type')).toBe('abc_/images/entity/case_type.svg');
    expect(validResourceName(iconResourceName('abc', 'new_case_type'))).toBe(true);
  });
  it('adds an optional suffix, typed or random', () => {
    expect(iconResourceName('abc', 'new_case', 'v2')).toBe('abc_/images/entity/case-v2.svg');
    expect(iconResourceName('abc', 'new_case', randomSuffix())).toMatch(/^abc_\/images\/entity\/case-[A-Z0-9]{6}\.svg$/);
    expect(['', 'v2', 'A7P992', 'a/b', 'a b', 'a.b'].map(validSuffix)).toEqual([true, true, true, false, false, false]);
  });
  it('creates without looking names up first, and asks for a suffix when a name is taken', async () => {
    const w = world(); const tables = (await TableIconService.tables(w.client)).filter((t) => t.custom && !t.locked);
    const run = (svg: string, suffix = '') => TableIconService.assign(w.client, tables, (t) => TableIconService.createResource(w.client, { name: iconResourceName('abc', t.logicalName, suffix), displayName: '', svg }));
    await run(SVG);
    expect([w.defs.new_case.IconVectorName, w.defs.new_task.IconVectorName]).toEqual(['abc_/images/entity/case.svg', 'abc_/images/entity/task.svg']);
    expect(w.t.calls.some((c) => c.url.includes('webresourceset?'))).toBe(false);
    const other = SVG.replace('M0 0h24', 'M0 0h9'); const before = w.resources[0].content;
    expect((await run(other)).results.every((r) => !r.ok && /add a suffix/.test(r.message!))).toBe(true);
    expect(w.resources).toHaveLength(2);
    expect((await run(other, 'v2')).results.every((r) => r.ok)).toBe(true);
    expect(w.defs.new_case.IconVectorName).toBe('abc_/images/entity/case-v2.svg');
    expect(w.resources[0].content).toBe(before);
  });
});

describe('Table Icon Manager screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  it('assigns a gallery icon to a table in a solution', async () => {
    const env = makeEnv(); const w = world(); setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<TableIconManager />);
    fireEvent.click((await screen.findByText('new_case')).closest('tr')!.querySelector('input')!);
    expect(screen.queryByText('account')).toBeNull();
    fireEvent.click(screen.getByText('ven_locked').closest('tr')!.querySelector('input')!);
    await screen.findByRole('option', { name: 'Core (abc_)' });
    fireEvent.change(screen.getByLabelText('Solution'), { target: { value: 'core' } });
    fireEvent.click(screen.getByRole('button', { name: 'Choose icon (1)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'briefcase' }));
    expect(screen.getByTestId('icon-names')).toHaveTextContent('abc_/images/entity/case.svg');
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Assign and publish' }));
    expect(await screen.findByText(/1 table\(s\) changed and published/)).toBeInTheDocument();
    await waitFor(() => expect(w.defs.new_case.IconVectorName).toBe('abc_/images/entity/case.svg'));
    expect(base64ToUtf8(w.resources[0].content)).toMatch(/^<svg [^>]*stroke="currentColor"/);
    expect(w.defs.ven_locked.IconVectorName).toBeNull();
  });
});

describe('icon from an address', () => {
  afterEach(() => { vi.unstubAllGlobals(); useAppStore.setState({ environments: [], activeEnvId: null }); });
  const answer = (body: string, init?: ResponseInit) => vi.fn(async (..._: unknown[]) => new Response(body, init));

  it('reads a public file without cookies or referrer', async () => {
    const f = answer(SVG); vi.stubGlobal('fetch', f);
    expect(await fetchSvg(' https://cdn.example.com/a/my%20case.svg?v=2 ')).toEqual({ text: SVG, name: 'my-case' });
    expect(f.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  });
  it('refuses other addresses, web pages, errors and large files', async () => {
    for (const a of ['case.svg', 'http://e.com/a.svg', 'file:///c:/a.svg', 'https://u:p@e.com/a.svg']) await expect(fetchSvg(a)).rejects.toThrow(/https/);
    vi.stubGlobal('fetch', answer('<!DOCTYPE html><html></html>')); await expect(fetchSvg('https://e.com/a.svg')).rejects.toThrow(/web page/);
    vi.stubGlobal('fetch', answer('', { status: 403 })); await expect(fetchSvg('https://e.com/a.svg')).rejects.toThrow(/not public/);
    vi.stubGlobal('fetch', answer('x'.repeat(1024 * 1024 + 1))); await expect(fetchSvg('https://e.com/a.svg')).rejects.toThrow(/1 MB/);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); })); await expect(fetchSvg('https://e.com/a.svg')).rejects.toBeInstanceOf(SiteAccessError);
  });
  it('asks for access to the one site, gives it back, and needs a solution for the prefix', async () => {
    let allowed = false;
    const permissions = { request: vi.fn(async () => (allowed = true)), remove: vi.fn(async () => true) };
    (chrome as any).permissions = permissions;
    vi.stubGlobal('fetch', vi.fn(async () => { if (!allowed) throw new TypeError('Failed to fetch'); return new Response(SVG); }));
    const env = makeEnv(); const w = world(); setTransport(w.t);
    useAppStore.setState({ environments: [env], activeEnvId: env.id });
    render(<TableIconManager />);
    fireEvent.click((await screen.findByText('new_case')).closest('tr')!.querySelector('input')!);
    fireEvent.click(screen.getByRole('button', { name: 'Choose icon (1)' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'From URL' }));
    fireEvent.change(screen.getByLabelText('SVG address'), { target: { value: 'https://e.com/case.svg' } });
    fireEvent.click(screen.getByRole('button', { name: 'Get icon' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Allow and get icon' }));
    await screen.findByTestId('icon-names');
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://e.com/*'] });
    expect(permissions.remove).toHaveBeenCalledWith({ origins: ['https://e.com/*'] });
    expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Solution for the icon'), { target: { value: 'core' } });
    fireEvent.click(screen.getByRole('button', { name: 'Random' }));
    expect(screen.getByTestId('icon-names').textContent).toMatch(/case-[A-Z0-9]{6}\.svg$/);
    fireEvent.change(screen.getByLabelText('Name suffix'), { target: { value: 'a/b' } });
    expect(screen.getByRole('button', { name: 'Assign' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name suffix'), { target: { value: '-v2' } });
    expect(screen.getByTestId('icon-names')).toHaveTextContent('abc_/images/entity/case-v2.svg');
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Assign and publish' }));
    await waitFor(() => expect(w.defs.new_case.IconVectorName).toBe('abc_/images/entity/case-v2.svg'));
    expect(header(w.t.calls.find((c) => c.url.endsWith('/webresourceset'))!, 'MSCRM.SolutionUniqueName')).toBe('core');
  });
});
