import { beforeEach, describe, expect, it } from 'vitest';
import { createZip } from '../src/shared/services/codegen/zip';
import { readZippedXml } from '../src/shared/services/documents/OfficePackage';
import { MetadataService } from '../src/shared/services/MetadataService';
import { TranslationSheet } from '../src/shared/services/TranslationFileService';
import { TranslationService } from '../src/shared/services/TranslationService';
import { uiLanguageTiming } from '../src/shared/services/UiLanguageService';
import { base64ToBytes, bytesToBase64 } from '../src/shared/utils/encoding';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { guid } from './fakeDataverse';

const FORM = guid(1); const TAB = guid(2); const SEC = guid(3); const SEC_LABEL = guid(4); const TABLE = guid(5);
const cell = (t: string, index?: number) => `<Cell${index ? ` ss:Index="${index}"` : ''}><Data ss:Type="String">${t}</Data></Cell>`;
type Stored = Record<string, Record<number, string>>;
/** SpreadsheetML as Excel writes it; an empty Arabic cell is left out, the French one then carries ss:Index. */
const sheetXml = (s: Stored) => `<?xml version="1.0" encoding="utf-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="Information"><Table><Row>${cell('Organization ID:')}</Row></Table></Worksheet><Worksheet ss:Name="Localized Labels"><Table><Row>${['Entity name', 'Object ID', 'Object Column Name', '1033', '1025', '1036'].map((t) => cell(t)).join('')}</Row>${Object.entries(s).map(([id, l]) => `<Row>${cell('')}${cell(id.toUpperCase())}${cell('displayname')}${cell(l[1033])}${l[1025] ? cell(l[1025]) : ''}${cell(l[1036] ?? 'fr', l[1025] ? undefined : 6)}</Row>`).join('')}</Table></Worksheet></Workbook>`;

function world(opts: { ignoreImport?: boolean; bound404?: boolean } = {}) {
  const stored: Stored = { [TAB]: { 1033: 'General', 1025: 'عام' }, [SEC_LABEL]: { 1033: 'Summary' } };
  const switches: number[] = []; const exported: string[] = []; let ui = 1033;
  // The form XML only ever has the display language of the user.
  const l = (id: string) => `<labels><label description="${stored[id][ui] ?? stored[id][1033]}" languagecode="${stored[id][ui] ? ui : 1033}"/></labels>`;
  const xml = () => `<form><tabs><tab id="{${TAB}}" name="general">${l(TAB)}<columns><column><sections><section id="{${SEC}}" labelid="{${SEC_LABEL.toUpperCase()}}" name="summary">${l(SEC_LABEL)}</section></sections></column></columns></tab></tabs></form>`;
  const t = new MockTransport(async (r) => {
    const u = decodeURIComponent(r.url); const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    if (u.includes('ExportTranslation')) {
      if (opts.bound404 && u.includes('solutions/')) return { status: 404, body: { error: { code: 'x', message: 'Not found' } } } as never;
      exported.push(body.SolutionName);
      return json({ ExportTranslationFile: bytesToBase64(createZip([{ path: '[Content_Types].xml', content: '<Types/>' }, { path: 'CrmTranslations.xml', content: sheetXml(stored) }])) });
    }
    if (u.endsWith('/ImportTranslation')) {
      const sheet = new TranslationSheet(await readZippedXml(base64ToBytes(body.TranslationFile)));
      if (!opts.ignoreImport) for (const id of Object.keys(stored)) Object.assign(stored[id], sheet.labels(id));
      return { status: 204 };
    }
    if (u.includes('solutioncomponents') && u.includes('$count')) return json({ '@odata.count': u.includes(guid(21)) ? 900 : 3, value: [] });
    if (u.includes('solutioncomponents')) return json({ value: [['Default', 20], ['Big', 21], ['Small', 22]].map(([uniquename, n]) => ({ solutionid: { solutionid: guid(n as number), uniquename, ismanaged: false, isvisible: true } })).concat([{ solutionid: { solutionid: guid(23), uniquename: 'Managed', ismanaged: true, isvisible: true } }]) });
    if (u.endsWith('/WhoAmI')) return json({ UserId: guid(9) });
    if (u.includes('usersettingscollection')) { if (r.method === 'GET') return json({ uilanguageid: ui }); ui = body.uilanguageid; switches.push(ui); return { status: 204 }; }
    if (u.includes('systemforms') && r.method === 'PATCH') {
      const el = new DOMParser().parseFromString(body.formxml, 'text/xml').querySelector(`section label[languagecode="${ui}"]`);
      if (el) stored[SEC_LABEL][ui] = el.getAttribute('description')!;
      return { status: 204 };
    }
    if (u.includes('systemforms')) return json({ formxml: xml(), name: 'Main' });
    if (u.includes('RetrieveLocLabels')) return json({ Label: { LocalizedLabels: [] } });
    if (/EntityDefinitions\(LogicalName='moj_case'\)\?/.test(u)) return json({ LogicalName: 'moj_case', MetadataId: TABLE });
    return r.method === 'GET' ? json({ value: [] }) : { status: 204 };
  });
  return { client: makeClient(makeEnv(), t), t, stored, switches, exported };
}
const load = async (w: ReturnType<typeof world>, info: string[] = []) => {
  const items = await TranslationService.loadEntity(w.client, 'moj_case', { includeChoices: false, formIds: [FORM], languages: [1033, 1025], baseLanguage: 1033, onInfo: (m) => info.push(m) });
  return { tab: items.find((i) => i.kind === 'form-tab')!, section: items.find((i) => i.kind === 'form-section')! };
};
const save = (w: ReturnType<typeof world>, item: Awaited<ReturnType<typeof load>>['section'], after: string, languageCode = 1025) => TranslationService.applyChanges(w.client, [{ item, languageCode, before: '', after }], undefined, 1033);

beforeEach(() => { uiLanguageTiming.settleMs = 0; MetadataService.clearCache(); });

describe('translations file', () => {
  it('reads sparse rows and writes a missing cell without moving the next ones', () => {
    const s = new TranslationSheet(sheetXml({ [TAB]: { 1033: 'A & B'.replace('&', '&amp;') } }));
    expect(s.labels(`{${TAB}}`)).toEqual({ 1033: 'A & B', 1036: 'fr' });
    expect([s.set(TAB, 1025, 'أ <ب> & ج'), s.set(TAB, 1031, 'x'), s.set(SEC, 1025, 'x')]).toEqual([true, false, false]);
    const again = new TranslationSheet(s.toXml());
    expect(again.labels(TAB)).toEqual({ 1033: 'A & B', 1025: 'أ <ب> & ج', 1036: 'fr' });
    expect(s.toXml()).toContain('mso-application');
  });

  it('shows Arabic tab and section names without touching the display language', async () => {
    const w = world(); w.stored[SEC_LABEL][1025] = 'ملخص'; const info: string[] = [];
    const { tab, section } = await load(w, info);
    expect([tab.labels[1025], section.labels[1025]]).toEqual(['عام', 'ملخص']);
    expect(w.exported).toEqual(['Small']); // smallest unmanaged solution, never the Default Solution first
    expect(w.switches).toEqual([]);
    expect(info[0]).toMatch(/solution Small/);
  });

  it('uses the unbound action when the bound one does not exist', async () => {
    expect((await load(world({ bound404: true }))).tab.labels[1025]).toBe('عام');
  });

  it('saves an Arabic section name through the import, and confirms it from a new export', async () => {
    const w = world(); const { section } = await load(w);
    expect(await save(w, section, 'ملخص')).toMatchObject({ failed: [], published: true, verified: 1, unverified: [], republishedAll: false });
    expect(w.stored).toEqual({ [TAB]: { 1033: 'General', 1025: 'عام', 1036: 'fr' }, [SEC_LABEL]: { 1033: 'Summary', 1025: 'ملخص', 1036: 'fr' } });
    expect(w.switches).toEqual([]);
    expect(w.t.calls.some((c) => c.method === 'PATCH')).toBe(false);
  });

  it('writes the label into the form when the import did not change it', async () => {
    const w = world({ ignoreImport: true }); const { section } = await load(w);
    const r = await save(w, section, 'ملخص');
    expect(r).toMatchObject({ failed: [], verified: 1, unverified: [] });
    expect(r.ok).toHaveLength(1);
    expect(w.stored[SEC_LABEL][1025]).toBe('ملخص');
    expect(w.switches.at(-1)).toBe(1033);
  });

  it('writes base language names into the form, never through the import', async () => {
    const w = world(); const { section } = await load(w);
    expect(await save(w, section, 'Overview', 1033)).toMatchObject({ failed: [], verified: 1 });
    expect(w.t.calls.some((c) => c.url.endsWith('/ImportTranslation'))).toBe(false);
  });
});
