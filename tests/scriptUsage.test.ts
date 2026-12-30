import { describe, expect, it } from 'vitest';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { FieldDependencyService } from '../src/shared/services/automation/FieldDependencyService';
import type { AutomationDiscovery } from '../src/shared/services/automation/AutomationDiscoveryService';
import { formScripts, hitSummary, modernScripts, pageScripts, ribbonScripts, searchScript, searchScripts, viewScripts, type ScriptFile } from '../src/shared/services/automation/ScriptUsageService';
import { createZip } from '../src/shared/services/codegen/zip';
import { MetadataService } from '../src/shared/services/MetadataService';
import { bytesToBase64, utf8ToBase64 } from '../src/shared/utils/encoding';

const js = (code: string, name = 'adv_/a.js', type = 3): ScriptFile => ({ id: name, name, type, code, libraries: [], columns: [] });
const find = (code: string, attribute = 'adv_status', columns?: Set<string>) => searchScript(js(code), attribute, { columns }).map((h) => `${h.line}:${h.kind}`);

describe('searching a script for a column', () => {
  it('tells how a line uses the column', () => {
    expect(find(`fc.getAttribute("adv_status").setValue(1);
fc.getControl('header_adv_status').setVisible(true);
Xrm.WebApi.retrieveRecord("adv_x", id, "?$select=adv_name,_adv_status_value");
if (row.adv_Status === 2) return;
var cols = ["adv_name", "adv_status"];
formContext.data.entity.attributes.get(\`adv_status\`);`)).toEqual(['1:attribute', '2:control', '3:query', '4:code', '5:text', '6:attribute']);
  });
  it('does not take another column for this one', () => {
    expect(find('fc.getAttribute("adv_status2"); fc.getAttribute("my_adv_status"); fc.getAttribute("adv_statusreason"); x.adv_status_name;')).toEqual([]);
  });
  it('knows the second control of a column, unless a column has that name', () => {
    expect(find('fc.getControl("adv_status1")')).toEqual(['1:control']);
    expect(find('fc.getControl("adv_status1")', 'adv_status', new Set(['adv_status1']))).toEqual([]);
  });
  it('labels comments, and is not confused by texts and regular expressions', () => {
    expect(find(`// adv_status is old
var u = "https://x.example/"; a.adv_status = 1;
var r = /["'/*]/; b.adv_status = 2;
/* two
 adv_status */`)).toEqual(['1:comment', '2:code', '3:code', '5:comment']);
    expect(hitSummary(searchScript(js('// adv_status'), 'adv_status'))).toBe('mentioned only in a comment');
  });
  it('counts an everyday word only where it can be a column', () => {
    expect(find('var description = x.description; alert("The description is missing");', 'description')).toEqual([]);
    expect(find('fc.getAttribute("description"); q("?$select=description,name"); f("description")', 'description')).toEqual(['1:attribute', '1:query', '1:text']);
  });
  it('shows only the part around a hit of minified code', () => {
    const [h] = searchScript(js(`${'a();'.repeat(500)}f.getAttribute("adv_status")${';b()'.repeat(500)}`), 'adv_status');
    expect(h.code.length).toBeLessThan(230);
    expect(h.code).toContain('getAttribute("adv_status")');
  });
  it('follows a constant into other scripts', () => {
    const files = [js('const ApprovalConstant = {\n  Status: "adv_status",\n  Name: "adv_name"\n};', 'c.js'), js('fc.getAttribute(ApprovalConstant.Status);\nother.Status = 1;\nx(Unrelated.Status);', 'b.js'), js('const COL = "adv_status";\nfc.getAttribute(COL);', 'd.js'), js('fc.getAttribute(COL);', 'e.js')];
    const r = searchScripts(files, 'adv_status');
    expect([...r.keys()]).toEqual(['c.js', 'b.js', 'd.js']);
    expect(r.get('b.js')).toEqual([{ line: 1, kind: 'constant', code: 'fc.getAttribute(ApprovalConstant.Status);', via: 'ApprovalConstant.Status' }]);
    expect(r.get('d.js')!.map((h) => `${h.line}:${h.kind}`)).toEqual(['1:text', '2:constant']);
  });
  it('searches the inline scripts of an HTML page with the right line numbers, and finds the files it loads', () => {
    const page = '<html><p>adv_status</p>\n<script src="../js/lib.js"></script><script src="https://cdn.example/x.js"></script>\n<script>\nr.adv_status = 1;</script>';
    expect(searchScript(js(page, 'adv_/html/p.html', 1), 'adv_status').map((h) => h.line)).toEqual([4]);
    expect(pageScripts(page, 'adv_/html/p.html')).toEqual(['adv_/js/lib.js']);
  });
});

const FORM = `<form><formLibraries><Library name="adv_/form.js"/><Library name="adv_/shared.js"/></formLibraries><events><event name="onload"><Handlers><Handler functionName="App.load" libraryName="adv_/form.js" enabled="true"/></Handlers></event></events><Url>$webresource:adv_/page.html</Url></form>`;
const LAYOUT = `<grid><row><cell name="adv_status" imageproviderwebresource="$webresource:adv_/icons.js" imageproviderfunctionname="App.icon"/><cell name="adv_name"/></row></grid>`;
const RIBBON = `<RibbonDefinitions><RibbonDefinition><UI><Ribbon><Tabs><Tab Id="Mscrm.Form.adv_approval.MainTab"><Button Id="adv.approve" Command="adv.approve.Command" LabelText="Approve"/></Tab></Tabs></Ribbon></UI>
<CommandDefinitions><CommandDefinition Id="adv.approve.Command"><EnableRules><EnableRule Id="adv.rule"/></EnableRules><DisplayRules><DisplayRule Id="adv.show"/></DisplayRules><Actions><JavaScriptFunction FunctionName="App.approve" Library="$webresource:adv_/ribbon.js"><StringParameter Value="adv_status"/></JavaScriptFunction></Actions></CommandDefinition>
<CommandDefinition Id="Mscrm.Save"><Actions><JavaScriptFunction FunctionName="XrmCore.save" Library="$webresource:Main_system_library.js"/></Actions></CommandDefinition></CommandDefinitions>
<RuleDefinitions><EnableRules><EnableRule Id="adv.rule"><OrRule><Or><CustomRule FunctionName="App.canApprove" Library="$webresource:adv_/rules.js"/></Or></OrRule></EnableRule></EnableRules><DisplayRules><DisplayRule Id="adv.show"><ValueRule Field="adv_status" Value="1"/></DisplayRule></DisplayRules></RuleDefinitions></RibbonDefinition></RibbonDefinitions>`;
const MODERN = [{ appactionid: 'm1', buttonlabeltext: 'Reject', location: 1, onclickeventtype: 2, onclickeventjavascriptfunctionname: 'App.reject', _onclickeventjavascriptwebresourceid_value: '00000000-0000-0000-0000-00000000000A' }];

describe('collecting the scripts of a table', () => {
  it('reads forms, views, classic and modern commands', () => {
    expect(formScripts(FORM, 'Main', 'f').map((r) => [r.name, r.where])).toEqual([['adv_/form.js', 'Form “Main”: onload runs App.load'], ['adv_/shared.js', 'Form “Main”: library'], ['adv_/page.html', 'Form “Main”: HTML web resource']]);
    expect(viewScripts(LAYOUT, 'Active')).toEqual([{ name: 'adv_/icons.js', column: 'adv_status', where: 'View “Active”: icon of adv_status by App.icon' }]);
    const r = ribbonScripts(RIBBON, 'adv_status');
    expect(r.scripts.map((s) => [s.name, s.where])).toEqual([['adv_/ribbon.js', 'Command bar “Approve” (form): click runs App.approve'], ['adv_/rules.js', 'Command bar “Approve” (form): enable rule runs App.canApprove'], ['Main_system_library.js', 'Command bar command Mscrm.Save: click runs XrmCore.save']]);
    expect(r.buttons.map((b) => [b.usage, b.confirmed])).toEqual([['click passes the column name to App.approve', false], ['display rule compares the column with 1', true]]);
    expect(modernScripts(MODERN, 'adv_status').scripts[0]).toMatchObject({ id: '00000000-0000-0000-0000-00000000000a', where: 'Command bar “Reject” (main list): click runs App.reject' });
  });
});

describe('field dependencies with scripts', () => {
  const ok = { items: [] };
  const d = { entity: 'adv_approval', steps: ok, processes: ok, flows: ok, formLibraries: ok, formHandlers: ok, customApis: ok, relationships: ok, coverageNotes: [], allFlows: [] } as unknown as AutomationDiscovery;
  const id = (n: string) => `00000000-0000-0000-0000-00000000000${n}`;
  const library = [
    { webresourceid: id('1'), name: 'adv_/form.js', webresourcetype: 3, code: 'fc.getAttribute("adv_status")', dependencyxml: '<Dependencies><Dependency componentType="WebResource"><Library name="adv_/deep.js"/></Dependency><Dependency componentType="WebResource"><Library name="adv_/form.js"/></Dependency></Dependencies>' },
    { webresourceid: id('2'), name: 'adv_/shared.js', webresourcetype: 3, code: 'nothing()', dependencyxml: '<Dependencies><Dependency componentType="Attribute"><Attribute attributeName="adv_status" entityName="adv_approval"/></Dependency></Dependencies>' },
    { webresourceid: id('3'), name: 'adv_/icons.js', webresourcetype: 3, code: 'function icon(row) {}' },
    { webresourceid: id('4'), name: 'adv_/ribbon.js', webresourcetype: 3, code: 'other()' },
    { webresourceid: id('5'), name: 'adv_/rules.js', webresourcetype: 3, code: '\nreturn r.adv_status === 1;' },
    { webresourceid: id('6'), name: 'adv_/deep.js', webresourcetype: 3, code: 'x.adv_status' },
    { webresourceid: id('a'), name: 'adv_/reject.js', webresourcetype: 3, code: 'y("adv_status")' },
  ];
  const transport = (ribbonFails = false) => new MockTransport((r) => {
    const url = decodeURIComponent(r.url);
    if (/\/Attributes/.test(url)) return json({ value: [{ MetadataId: 'AA01', LogicalName: 'adv_status', SchemaName: 'adv_Status', AttributeType: 'Picklist' }] });
    if (url.includes('systemforms?')) return json({ value: [{ formid: 'F', name: 'Main', type: 2, formxml: FORM }] });
    if (url.includes('savedqueries?')) return json({ value: [{ savedqueryid: 'V', name: 'Active', querytype: 0, fetchxml: '<fetch/>', layoutxml: LAYOUT }] });
    if (url.includes('appactions?')) return json({ value: MODERN });
    if (url.includes('RetrieveEntityRibbon')) return ribbonFails ? dvError(403, 'no ribbon') : json({ CompressedEntityXml: bytesToBase64(createZip([{ path: 'RibbonXml.xml', content: RIBBON }])) });
    if (url.includes('webresourceset?')) return json({ value: library.filter((w) => url.includes(`'${w.name}'`) || url.includes(`webresourceid eq ${w.webresourceid}`)).map(({ code, ...w }) => ({ ...w, content: utf8ToBase64(code) })) });
    return json({ value: [] });
  });
  const run = (t: MockTransport, envId: string) => { MetadataService.clearCache(); return FieldDependencyService.analyze(makeClient(makeEnv({ id: envId }), t), d, 'adv_status'); };

  it('lists the scripts of form, view, command bar and their libraries, each read once', async () => {
    const t = transport();
    const first = await run(t, 'scripts-1');
    const urls = () => t.calls.map((q) => decodeURIComponent(q.url));
    // The command bar is read only when asked for, and the result says so.
    expect(urls().some((u) => /RetrieveEntityRibbon|appactions/.test(u))).toBe(false);
    expect(first.result.commandBar).toBe('not read');
    expect(first.result.notes[0]).toMatch(/command bar was not read/);
    expect(first.result.rows.some((x) => x.name === 'adv_/form.js')).toBe(true);
    expect(first.result.rows.some((x) => x.name === 'adv_/rules.js' || x.kind === 'button')).toBe(false);
    const r = await first.readCommandBar();
    const scripts = r.rows.filter((x) => x.kind === 'script');
    expect(scripts.map((x) => [x.name, x.confidence])).toEqual([['adv_/deep.js', 'inferred'], ['adv_/form.js', 'inferred'], ['adv_/icons.js', 'confirmed'], ['adv_/reject.js', 'inferred'], ['adv_/rules.js', 'inferred'], ['adv_/shared.js', 'confirmed']]);
    expect(scripts[0].where).toEqual(['loaded with adv_/form.js']);
    expect(scripts[4]).toMatchObject({ where: ['Command bar “Approve” (form): enable rule runs App.canApprove'], hits: [{ line: 2, kind: 'code' }] });
    expect(r.rows.filter((x) => x.kind === 'button')).toHaveLength(2);
    expect(r.scripts).toMatchObject({ skipped: ['main_system_library.js'], missing: ['adv_/page.html'], failed: [] });
    expect(r.scripts.searched).toContain('adv_/ribbon.js');
    expect(r.commandBar).toBe('read');
    expect(r.notes.join(' ')).not.toMatch(/was not read/);
    const asked = t.calls.map((q) => decodeURIComponent(q.url)).filter((u) => u.includes('webresourceset?')).join(' ');
    expect(asked.split("'adv_/form.js'")).toHaveLength(2);
    expect(asked).not.toContain('Main_system_library');
  });

  it('keeps the other scripts when the command bar cannot be read', async () => {
    const { readCommandBar } = await run(transport(true), 'scripts-2');
    await readCommandBar();
    const r = await readCommandBar();
    expect(r.commandBar).toBe('failed');
    expect(r.sources.filter((s) => s.source.startsWith('Command bar'))).toHaveLength(2);
    expect(r.rows.some((x) => x.name === 'adv_/form.js')).toBe(true);
    expect(r.sources.find((s) => s.source.startsWith('Command bar: classic'))).toMatchObject({ ok: false });
  });
});
