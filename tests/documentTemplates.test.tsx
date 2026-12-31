// @ts-expect-error the project has no Node typings; the tests run in Node
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OfficePackage } from '../src/shared/services/documents/OfficePackage';
import { DocumentTemplateService, findExisting, templateFileName, type DocumentTemplate } from '../src/shared/services/documents/DocumentTemplateService';
import { crc32, createZip } from '../src/shared/services/codegen/zip';
import { base64ToBytes, bytesToBase64 } from '../src/shared/utils/encoding';
import { setTransport } from '../src/shared/services/clientFactory';
import { useAppStore } from '../src/ui/state/appStore';
import DocumentTemplateManager from '../src/ui/features/documentTemplates/DocumentTemplateManager';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

declare const Buffer: any;
type Bytes = any;
const urn = (table: string, code: number) => `urn:microsoft-crm/document-template/${table}/${code}/`;
const enc = (s: string) => new TextEncoder().encode(s);

/** Compress the entries of a stored ZIP, as Word does. */
function word(parts: Record<string, string | Uint8Array>): Uint8Array {
  const chunks: Bytes[] = []; const central: Bytes[] = []; let offset = 0;
  for (const [name, c] of Object.entries(parts)) {
    const data = typeof c === 'string' ? enc(c) : c; const raw = deflateRawSync(data); const n = Buffer.from(name);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(8, 8); l.writeUInt32LE(crc32(data), 14); l.writeUInt32LE(raw.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(n.length, 26);
    const d = Buffer.alloc(46); d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(20, 4); d.writeUInt16LE(20, 6); d.writeUInt16LE(8, 10); d.writeUInt32LE(crc32(data), 16); d.writeUInt32LE(raw.length, 20); d.writeUInt32LE(data.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(offset, 42);
    chunks.push(l, n, raw); central.push(d, n); offset += 30 + n.length + raw.length;
  }
  const cd = Buffer.concat(central); const e = Buffer.alloc(22); const count = Object.keys(parts).length;
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(count, 8); e.writeUInt16LE(count, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, cd, e]));
}
/** Independent reader: checks sizes, offsets and checksums of what we wrote. */
function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const b = Buffer.from(bytes); const e = b.length - 22; expect(b.readUInt32LE(e)).toBe(0x06054b50);
  let p = b.readUInt32LE(e + 16); const out: Record<string, Uint8Array> = {};
  for (let i = b.readUInt16LE(e + 10); i > 0; i--) {
    const n = b.readUInt16LE(p + 28); const name = b.subarray(p + 46, p + 46 + n).toString(); const o = b.readUInt32LE(p + 42); const size = b.readUInt32LE(p + 20);
    expect(b.readUInt32LE(o)).toBe(0x04034b50);
    const raw = b.subarray(o + 30 + b.readUInt16LE(o + 26) + b.readUInt16LE(o + 28)).subarray(0, size);
    const data = b.readUInt16LE(p + 10) === 8 ? inflateRawSync(raw) : raw;
    expect(crc32(data)).toBe(b.readUInt32LE(p + 16)); expect(data.length).toBe(b.readUInt32LE(p + 24));
    out[name] = new Uint8Array(data); p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return out;
}
const utf16 = (s: string) => new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]));
const PICTURE = new Uint8Array([0x89, 0x50, 0xff, 0, 1, 2]);
const docx = (table = 'new_case', code = 10050) => word({
  '[Content_Types].xml': '<Types/>', 'word/document.xml': `<w:p>قضية é<w:dataBinding w:prefixMappings="xmlns:ns0='${urn(table, code)}'"/></w:p>`, 'word/header1.xml': `<h x="${urn(table, code)}"/>`,
  'customXml/item1.xml': utf16(`<DocumentTemplate xmlns="${urn(table, code)}"/>`), 'word/media/image1.png': PICTURE,
});
const xlsx = createZip([{ path: '[Content_Types].xml', content: '<Types/>' }, { path: 'xl/workbook.xml', content: '<workbook/>' }]);

const template = (o: Partial<DocumentTemplate> = {}): DocumentTemplate => ({ id: guid(1), scope: 'organization', name: 'Letter', description: '', type: 2, table: 'new_case', draft: false, language: 1033, ...o });
type Row = Record<string, any>;
/** Columns and relationships for the Word fields tests. */
const META: Record<string, Row> = {
  new_case: { Attributes: [{ LogicalName: 'new_name' }, { LogicalName: 'new_added' }], ManyToOneRelationships: [{ SchemaName: 'new_case_Owner_contact', ReferencedEntity: 'contact' }], OneToManyRelationships: [{ SchemaName: 'new_case_Tasks', ReferencingEntity: 'task' }] },
  contact: { Attributes: [{ LogicalName: 'fullname' }] }, task: { Attributes: [{ LogicalName: 'subject' }] },
};
const NS = "xmlns:ns0='urn:microsoft-crm/document-template/new_case/10050/'";
const bind = (path: string) => `<w:dataBinding w:prefixMappings="${NS}" w:xpath="/ns0:DocumentTemplate[1]/new_case[1]/${path}"/>`;
const fieldsDocx = () => word({
  '[Content_Types].xml': '<Types/>', 'word/document.xml': `<w:p>${bind('new_name[1]')}${bind('new_gone[1]')}</w:p>`, 'word/header1.xml': bind('new_case_Owner_contact[1]/fullname[1]'),
  'customXml/item1.xml': `<DocumentTemplate xmlns="${urn('new_case', 10050)}"><new_case xmlns=""><new_name>new_name</new_name><new_gone>new_gone</new_gone><new_unused>new_unused</new_unused><new_case_Owner_contact><fullname>fullname</fullname></new_case_Owner_contact></new_case></DocumentTemplate>`,
});
const rowOf = (t: DocumentTemplate, content: Uint8Array): Row => ({ documenttemplateid: t.id, name: t.name, description: t.description, documenttype: t.type, associatedentitytypecode: t.table, status: t.draft, languagecode: 1033, content: bytesToBase64(content) });

/** Dataverse with document templates; `draftOnCreate` stores new ones as drafts, `refuse` fails a create by name. */
function org(url: string, codes: Record<string, number>, rows: Row[] = [], opts: { draftOnCreate?: boolean; refuse?: string } = {}) {
  const t = new MockTransport((r) => {
    const p = decodeURIComponent(r.url).split('/api/data/v9.2/')[1]; const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    if (p === 'WhoAmI') return json({ UserId: guid(9), OrganizationId: guid(8) });
    const meta = p.match(/^EntityDefinitions\(LogicalName='(\w+)'\)\/(\w+)/);
    if (meta) return json({ value: (META[meta[1]] ?? {})[meta[2]] ?? [] });
    if (p.startsWith('EntityDefinitions?')) return json({ value: Object.entries(codes).map(([LogicalName, ObjectTypeCode]) => ({ LogicalName, ObjectTypeCode })) });
    const id = p.match(/^documenttemplates\(([^)]+)\)/)?.[1]; const row = rows.find((x) => x.documenttemplateid === id);
    if (id && r.method === 'GET') return row ? json(row) : dvError(404, 'gone');
    if (id && r.method === 'PATCH') { Object.assign(row!, body); return { status: 204 }; }
    if (id && r.method === 'DELETE') { rows.splice(rows.indexOf(row!), 1); return { status: 204 }; }
    if (p === 'documenttemplates' && r.method === 'POST') {
      if (body.name === opts.refuse) return dvError(400, 'refused');
      const n = { documenttemplateid: guid(500 + rows.length), ...body, ...(opts.draftOnCreate ? { status: true } : {}) }; rows.push(n);
      return { status: 204, headers: { 'OData-EntityId': `${url}/api/data/v9.2/documenttemplates(${n.documenttemplateid})` } };
    }
    if (p.startsWith('documenttemplates?')) return json({ value: rows.map(({ content: _c, ...x }) => x) });
    return json({ value: [] });
  });
  const env = makeEnv({ url, id: url, name: url.includes('dev') ? 'DEV' : 'UAT' });
  return { t, rows, env, client: makeClient(env, t) };
}
const DEV = 'https://contoso-dev.crm.dynamics.com'; const UAT = 'https://contoso-uat.crm.dynamics.com';
const writes = (o: ReturnType<typeof org>) => o.t.calls.filter((c) => c.method !== 'GET').length;

describe('Office files', () => {
  it('finds the table and code of a Word template and changes only the code', async () => {
    const file = docx();
    expect(await OfficePackage.bindings(file)).toEqual([{ table: 'new_case', typeCode: 10050 }]);
    const r = await OfficePackage.rebind(file, (t) => (t === 'new_case' ? 11234 : undefined));
    expect(r.changedParts).toBe(3);
    const parts = unzip(r.bytes);
    expect(Object.keys(parts)[0]).toBe('[Content_Types].xml');
    expect(parts['word/document.xml']).toEqual(unzip(docx('new_case', 11234))['word/document.xml']);
    expect(parts['customXml/item1.xml']).toEqual(utf16(`<DocumentTemplate xmlns="${urn('new_case', 11234)}"/>`));
    expect(parts['word/media/image1.png']).toEqual(PICTURE);
    expect(await OfficePackage.bindings(r.bytes)).toEqual([{ table: 'new_case', typeCode: 11234 }]);
  });
  it('returns the same file when nothing changes, and refuses other files', async () => {
    const file = docx();
    expect((await OfficePackage.rebind(file, () => 10050)).bytes).toBe(file);
    expect(OfficePackage.kind(file)).toBe('word');
    expect(OfficePackage.kind(xlsx)).toBe('excel');
    expect(() => OfficePackage.kind(enc('hello'))).toThrow(/not a Word or Excel/);
    expect(() => OfficePackage.kind(createZip([{ path: 'a.txt', content: 'x' }]))).toThrow(/not a Word or Excel/);
  });
});

describe('copying templates', () => {
  it('creates with the same id, the type code of the target and the same status', async () => {
    const t = template(); const a = org(DEV, { new_case: 10050 }, [rowOf(t, docx())]); const b = org(UAT, { new_case: 11234 }, [], { draftOnCreate: true });
    const r = await DocumentTemplateService.copy(a.client, b.client, [t], { replace: false });
    expect(r).toMatchObject([{ status: 'created' }]);
    expect(b.rows[0]).toMatchObject({ documenttemplateid: t.id, associatedentitytypecode: 'new_case', documenttype: 2, status: false });
    expect(await OfficePackage.bindings(base64ToBytes(b.rows[0].content))).toEqual([{ table: 'new_case', typeCode: 11234 }]);
    expect(writes(a)).toBe(0);
  });
  it('skips or replaces what is there, matched by name when the id differs', async () => {
    const t = template(); const there = rowOf(template({ id: guid(77), name: 'LETTER ' }), docx('new_case', 11234));
    const a = org(DEV, { new_case: 10050 }, [rowOf(t, docx())]); const b = org(UAT, { new_case: 11234 }, [there]);
    expect(await DocumentTemplateService.copy(a.client, b.client, [t], { replace: false })).toMatchObject([{ status: 'skipped' }]);
    expect(writes(b)).toBe(0);
    expect(await DocumentTemplateService.copy(a.client, b.client, [t], { replace: true })).toMatchObject([{ status: 'replaced' }]);
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0]).toMatchObject({ documenttemplateid: guid(77), name: 'Letter' });
  });
  it('writes nothing when the table is missing or the match is not certain, and goes on after a failure', async () => {
    const list = [template(), template({ id: guid(2), name: 'Bad' }), template({ id: guid(3), name: 'Sheet', type: 1 })];
    const a = org(DEV, { new_case: 10050 }, list.map((t) => rowOf(t, t.type === 1 ? xlsx : docx())));
    const none = org(UAT, { account: 1 });
    expect((await DocumentTemplateService.copy(a.client, none.client, list, { replace: true })).map((r) => r.status)).toEqual(['failed', 'failed', 'failed']);
    expect(writes(none)).toBe(0);
    const b = org(UAT, { new_case: 11234 }, [], { refuse: 'Bad' });
    expect((await DocumentTemplateService.copy(a.client, b.client, list, { replace: true })).map((r) => r.status)).toEqual(['created', 'failed', 'created']);
    expect(base64ToBytes(b.rows[1].content)).toEqual(xlsx);
    expect(findExisting(template(), [template({ id: guid(5) }), template({ id: guid(6) })])).toBe('ambiguous');
    expect(findExisting(template(), [template({ id: guid(5) }), template()])).toMatchObject({ id: guid(1) });
    expect(findExisting(template(), [template({ scope: 'personal' })])).toBeUndefined();
  });
  it('stops after a cancel', async () => {
    const t = template(); const a = org(DEV, { new_case: 10050 }, [rowOf(t, docx())]); const b = org(UAT, { new_case: 11234 });
    expect(await DocumentTemplateService.copy(a.client, b.client, [t], { replace: true, signal: AbortSignal.abort() })).toMatchObject([{ status: 'cancelled' }]);
    expect(writes(b)).toBe(0);
  });
});

describe('managing templates', () => {
  it('repairs the type code on upload and refuses a file of another table or type', async () => {
    const b = org(UAT, { new_case: 11234, account: 1 }, [], { draftOnCreate: true });
    const input = { name: 'Letter', description: '', bytes: docx(), table: 'new_case', scope: 'organization' as const, language: 1033 };
    await DocumentTemplateService.upload(b.client, input);
    expect((await OfficePackage.bindings(base64ToBytes(b.rows[0].content)))[0].typeCode).toBe(11234);
    expect(b.rows[0].status).toBe(false);
    await expect(DocumentTemplateService.upload(b.client, { ...input, table: 'account' })).rejects.toThrow(/made for the table "new_case"/);
    await expect(DocumentTemplateService.replaceFile(b.client, template(), xlsx)).rejects.toThrow(/\.docx/);
    expect(b.rows).toHaveLength(1);
  });
  it('backs up with unique paths and reports what could not be read', async () => {
    const list = [template(), template({ id: guid(2) }), template({ id: guid(3), name: 'Gone' })];
    const a = org(DEV, {}, list.slice(0, 2).map((t) => rowOf(t, docx())));
    const r = await DocumentTemplateService.backup(a.client, list);
    expect(new Set(r.entries.map((e) => e.path)).size).toBe(3);
    expect(r.errors).toMatchObject([{ name: 'Gone' }]);
    expect(templateFileName({ name: 'a/b.docx', type: 2 })).toBe('a_b.docx');
  });
});

describe('file safety', () => {
  const data = '{"Range":"A1:C9","Columns":["name"],"DisplayConditions":"<DisplayConditions><Everyone /></DisplayConditions>"}';
  it('keeps the data range, columns and visibility when a file is replaced or copied', async () => {
    const t = template({ type: 1, name: 'Sheet' });
    const b = org(UAT, { new_case: 11234 }, [{ ...rowOf(t, xlsx), clientdata: data }]);
    await DocumentTemplateService.replaceFile(b.client, t, xlsx);
    expect(b.rows[0].clientdata).toBe(data);
    const a = org(DEV, { new_case: 10050 }, [rowOf(t, xlsx)]); // the source has none: the target keeps its own
    await DocumentTemplateService.copy(a.client, b.client, [t], { replace: true });
    expect(b.rows[0].clientdata).toBe(data);
    const c = org(UAT, { new_case: 11234 });
    await DocumentTemplateService.copy(b.client, c.client, [t], { replace: true });
    expect(c.rows[0].clientdata).toBe(data);
  });
  it('refuses to store or copy a damaged file, and still downloads one with a warning', async () => {
    const bad = docx().slice(); bad[52] ^= 0xff; // inside the first part
    const header = docx().slice(); header[60] ^= 0xff; // the header of the second part
    for (const f of [bad, header, docx().slice(0, -400)]) await expect(OfficePackage.check(f)).rejects.toThrow(/damaged/);
    const t = template(); const b = org(UAT, { new_case: 11234 });
    await expect(DocumentTemplateService.upload(b.client, { name: 'x', description: '', bytes: bad, table: 'new_case', scope: 'organization', language: 1033 })).rejects.toThrow(/damaged/);
    const a = org(DEV, { new_case: 10050 }, [rowOf(t, bad)]);
    expect((await DocumentTemplateService.file(a.client, t)).damaged).toMatch(/not usable/);
    expect(await DocumentTemplateService.copy(a.client, b.client, [t], { replace: true })).toMatchObject([{ status: 'failed' }]);
    expect(writes(b)).toBe(0);
    expect((await DocumentTemplateService.backup(a.client, [t])).errors).toHaveLength(1);
  });
  it('plans several files by name and type', async () => {
    const files = [['Letter.docx', docx()], ['New.xlsx', xlsx], ['letter.docx', docx()], ['bad.docx', enc('x')]].map(([name, b]) => ({ name: name as string, bytes: async () => b as Uint8Array }));
    const plan = await DocumentTemplateService.planUpload(files, [template()]);
    expect(plan.map((p) => p.action)).toEqual(['replace', 'create', 'ignore', 'ignore']);
    expect(plan[0].existing?.id).toBe(guid(1));
  });
});

describe('Word fields', () => {
  it('refreshes columns, adds a relationship and keeps what the document uses', async () => {
    const b = org(UAT, { new_case: 11234 });
    const file = fieldsDocx();
    const { fields, relationships } = await DocumentTemplateService.fieldOptions(b.client, file);
    expect(fields).toMatchObject({ table: 'new_case', columns: ['new_name', 'new_gone', 'new_unused'], relationships: [{ name: 'new_case_Owner_contact' }] });
    expect(relationships.map((r) => r.name)).toEqual(['new_case_Owner_contact', 'new_case_Tasks']);
    const r = await DocumentTemplateService.refreshFields(b.client, file, relationships.filter((x) => x.name === 'new_case_Tasks'));
    const after = await OfficePackage.fields(r.bytes);
    expect(after.columns).toEqual(['new_added', 'new_name', 'new_gone']);
    expect(after.relationships).toEqual([{ name: 'new_case_Tasks', columns: ['subject'] }, { name: 'new_case_Owner_contact', columns: ['fullname'] }]);
    expect(r.warning).toMatch(/new_gone, new_case_Owner_contact/);
    const [x, y] = [unzip(file), unzip(r.bytes)];
    expect(y['word/document.xml']).toEqual(x['word/document.xml']);
    expect(new TextDecoder().decode(y['customXml/item1.xml'])).toContain('<new_case xmlns="">');
    await expect(OfficePackage.fields(docx())).rejects.toThrow(/no list of Dataverse fields/);
  });
});

describe('Document Template Manager screen', () => {
  afterEach(() => useAppStore.setState({ environments: [], activeEnvId: null }));
  it('offers Edit before Download, also on the name, and Upload New', async () => {
    const t = template(); const a = org(DEV, { new_case: 10050 }, [rowOf(t, docx())]);
    setTransport({ send: (url, req) => a.t.send(url, req), abort: async () => undefined });
    useAppStore.setState({ environments: [a.env], activeEnvId: a.env.id });
    render(<DocumentTemplateManager />);
    const edit = await screen.findByRole('button', { name: 'Edit Letter' });
    expect(edit.nextElementSibling).toBe(screen.getByRole('button', { name: 'Download Letter' }));
    expect(screen.getByRole('button', { name: 'Upload New' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Upload New' }));
    const upload = await screen.findByRole('button', { name: 'Upload' });
    expect(upload).toBeDisabled();
    const file = new File([docx() as BlobPart], 'Offer.docx'); file.arrayBuffer ??= async () => docx().slice().buffer as ArrayBuffer;
    fireEvent.drop(screen.getByText('Drop a template here, or click to choose it'), { dataTransfer: { types: ['Files'], files: [file] } });
    expect(await screen.findByText('Offer.docx')).toBeInTheDocument();
    fireEvent.drop(screen.getByText('Offer.docx'), { dataTransfer: { types: ['Files'], files: [new File(['x'], 'photo.png')] } });
    expect(screen.getByText('Offer.docx')).toBeInTheDocument(); // a wrong file does not replace the chosen one
    expect([(screen.getByLabelText('Name') as HTMLInputElement).value, upload.hasAttribute('disabled')]).toEqual(['Offer', false]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Letter' }));
    expect(await screen.findByRole('dialog', { name: 'Edit Letter' })).toBeInTheDocument();
    const area = screen.getByText('Drop the new .docx file here, or click to choose it');
    fireEvent.drop(area, { dataTransfer: { types: ['Files'], files: [new File(['x'], 'Sheet.xlsx')] } });
    expect(screen.queryByText('Sheet.xlsx')).toBeNull(); // a Word template stays a Word template
    fireEvent.drop(area, { dataTransfer: { types: ['Files'], files: [file] } });
    expect(screen.getByText('Offer.docx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep the current file' }));
    expect(screen.queryByText('Offer.docx')).toBeNull();
    expect(fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files: [file] } })).toBe(false); // the browser does not open it
    expect(a.t.calls.filter((r) => r.method !== 'GET')).toEqual([]);
  });
  it('updates the Word fields of a template and uploads several files', async () => {
    const t = template(); const a = org(DEV, { new_case: 10050 }, [{ ...rowOf(t, fieldsDocx()), clientdata: 'keep' }]);
    setTransport({ send: (url, req) => a.t.send(url, req), abort: async () => undefined });
    useAppStore.setState({ environments: [a.env], activeEnvId: a.env.id });
    render(<DocumentTemplateManager />);
    await screen.findByText('Letter');
    fireEvent.click(screen.getAllByRole('checkbox').at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: 'Word fields' }));
    expect(await screen.findByText('Used in the document')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('checkbox').at(-1)!); // new_case_Tasks
    fireEvent.click(screen.getByRole('button', { name: 'Save in the template' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const saved = await OfficePackage.fields(base64ToBytes(a.rows[0].content));
    expect(saved.relationships.map((r) => r.name)).toEqual(['new_case_Owner_contact', 'new_case_Tasks']);
    expect(a.rows[0].clientdata).toBe('keep');

    fireEvent.click(await screen.findByRole('button', { name: 'Upload New' }));
    const files = ['Letter.docx', 'Offer.docx'].map((n) => { const f = new File([docx() as BlobPart], n); f.arrayBuffer = async () => docx().slice().buffer as ArrayBuffer; return f; });
    fireEvent.drop(await screen.findByText('Drop a template here, or click to choose it'), { dataTransfer: { types: ['Files'], files } });
    fireEvent.click(await screen.findByRole('button', { name: 'Upload (2)' }));
    await waitFor(() => expect(screen.getAllByText('Uploaded')).toHaveLength(2));
    expect(a.rows.map((r) => r.name)).toEqual(['Letter', 'Offer']);
  });
  it('copies the selected template to another environment after confirmation', async () => {
    const t = template(); const a = org(DEV, { new_case: 10050 }, [rowOf(t, docx())]); const b = org(UAT, { new_case: 11234 });
    setTransport({ send: (url, req) => (url === DEV ? a : b).t.send(url, req), abort: async () => undefined });
    useAppStore.setState({ environments: [a.env, b.env], activeEnvId: a.env.id });
    render(<DocumentTemplateManager />);
    await screen.findByText('Letter');
    fireEvent.click(screen.getAllByRole('checkbox').at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: /Copy to environment \(1\)/ }));
    fireEvent.change(await screen.findByLabelText('Target environment'), { target: { value: b.env.id } });
    await screen.findByText('Connected');
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await screen.findByText('Copy 1 template(s) to UAT?');
    expect(b.rows).toHaveLength(0);
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy' }).at(-1)!);
    expect(await screen.findByText('Created: 1')).toBeInTheDocument();
    await waitFor(() => expect(b.rows).toHaveLength(1));
  });
});
