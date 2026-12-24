// Store listing images: opens the built extension (dist/) in headless Chrome or Edge with made-up
// sample data, captures the real screens and frames them with captions. Writes docs/store/*.png.
// No Dataverse environment, no network and no user profile is used. Needs Node 22+ and `npm run build` first.
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
const out = resolve(root, 'docs/store');
const browser = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find((p) => p && existsSync(p));
if (!browser) throw new Error('Chrome or Edge not found. Set CHROME_PATH.');
if (!existsSync(resolve(dist, 'console.html'))) throw new Error('dist/ not found. Run `npm run build` first.');

/* ---------- Sample environment (runs inside the page, before the extension's own code) ---------- */
function sample() {
  const url = 'https://contoso-dev.crm.dynamics.com';
  const g = (n) => `7c1e4a90-5b2d-4f36-9a10-${String(n).padStart(12, '0')}`;
  const F = '@OData.Community.Display.V1.FormattedValue';
  const env = { id: url, url, name: 'Contoso DEV', type: 'DEV', color: '#22c55e', apiVersion: 'v9.2', authStrategy: 'browser-session', createdOn: '2026-12-01T08:00:00Z' };
  const L = (l) => ({ UserLocalizedLabel: { Label: l, LanguageCode: 1033 }, LocalizedLabels: [{ Label: l, LanguageCode: 1033 }] });
  const icon = (body) => btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`);
  const icons = {
    'new_/icons/project.svg': icon('<path d="M3 7h18v13H3z"/><path d="M8 7V4h8v3"/>'),
    'new_/icons/site_visit.svg': icon('<circle cx="12" cy="10" r="3"/><path d="M12 21c5-5 7-8 7-11a7 7 0 0 0-14 0c0 3 2 6 7 11z"/>'),
    'new_/icons/permit.svg': icon('<path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/>'),
  };
  const ent = (n, d, ds, custom, i, iconName) => ({ MetadataId: g(100 + i), LogicalName: n, SchemaName: n, EntitySetName: n.endsWith('y') ? `${n.slice(0, -1)}ies` : `${n}s`, LogicalCollectionName: `${n}s`, PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: custom ? 'new_name' : n === 'account' ? 'name' : 'fullname', ObjectTypeCode: custom ? 10000 + i : i, DisplayName: L(d), DisplayCollectionName: L(ds), IsCustomEntity: custom, IsManaged: false, IsCustomizable: { Value: true }, IconVectorName: iconName ?? null });
  const entities = [
    ent('account', 'Account', 'Accounts', false, 1), ent('contact', 'Contact', 'Contacts', false, 2), ent('systemuser', 'User', 'Users', false, 8), ent('team', 'Team', 'Teams', false, 9),
    ent('new_inspection', 'Inspection', 'Inspections', true, 51), ent('new_permit', 'Permit', 'Permits', true, 52, 'new_/icons/permit.svg'), ent('new_project', 'Project', 'Projects', true, 53, 'new_/icons/project.svg'),
    ent('new_sitevisit', 'Site Visit', 'Site Visits', true, 54, 'new_/icons/site_visit.svg'), ent('new_supplier', 'Supplier', 'Suppliers', true, 55), ent('new_workorder', 'Work Order', 'Work Orders', true, 56),
  ];
  const at = (n, d, type, more = {}) => ({ MetadataId: g(200), LogicalName: n, SchemaName: n, AttributeType: type, AttributeTypeName: { Value: `${type}Type` }, DisplayName: L(d), IsPrimaryId: n === 'accountid', IsPrimaryName: n === 'name', IsValidForCreate: true, IsValidForUpdate: n !== 'accountid', IsValidForRead: true, IsCustomAttribute: n.startsWith('new_'), RequiredLevel: { Value: n === 'name' ? 'ApplicationRequired' : 'None' }, AttributeOf: null, ...more });
  const attributes = [
    at('accountid', 'Account', 'Uniqueidentifier'), at('accountnumber', 'Account Number', 'String'), at('address1_city', 'City', 'String'), at('createdon', 'Created On', 'DateTime'), at('creditonhold', 'Credit Hold', 'Boolean'),
    at('description', 'Description', 'Memo'), at('emailaddress1', 'Email', 'String'), at('industrycode', 'Industry', 'Picklist'), at('name', 'Account Name', 'String'), at('new_nextreview', 'Next Review', 'DateTime'),
    at('numberofemployees', 'Number of Employees', 'Integer'), at('ownerid', 'Owner', 'Owner', { Targets: ['systemuser', 'team'] }), at('primarycontactid', 'Primary Contact', 'Lookup', { Targets: ['contact'] }), at('revenue', 'Annual Revenue', 'Money'), at('telephone1', 'Main Phone', 'String'), at('websiteurl', 'Website', 'String'),
  ];
  const row = (i, name, city, revenue, employees, contact) => ({ '@odata.etag': `W/"${8200 + i}"`, accountid: g(i), accountnumber: `ACC-10${40 + i}`, name, address1_city: city, revenue, [`revenue${F}`]: `$${revenue.toLocaleString('en-US')}.00`, numberofemployees: employees, [`numberofemployees${F}`]: employees.toLocaleString('en-US'), creditonhold: false, [`creditonhold${F}`]: 'No', description: 'Preferred supplier for the northern region.', emailaddress1: `info@${name.split(' ')[0].toLowerCase()}.example`, industrycode: 7, [`industrycode${F}`]: 'Consulting', new_nextreview: '2027-01-15T09:00:00Z', [`new_nextreview${F}`]: '1/15/2027 9:00 AM', createdon: `2026-0${(i % 8) + 1}-14T10:20:00Z`, [`createdon${F}`]: `${(i % 8) + 1}/14/2026 10:20 AM`, telephone1: `+1 555 010${i}`, websiteurl: `https://${name.split(' ')[0].toLowerCase()}.example`, _primarycontactid_value: g(300 + i), [`_primarycontactid_value${F}`]: contact, '_primarycontactid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact', _ownerid_value: g(400), [`_ownerid_value${F}`]: 'Alex Morgan', '_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'systemuser' });
  const accounts = [row(1, 'Fabrikam Construction', 'Seattle', 8400000, 1250, 'Sam Rivera'), row(2, 'Northwind Traders', 'Chicago', 6150000, 840, 'Robin Lee'), row(3, 'Adventure Works', 'Denver', 4900000, 610, 'Jamie Park'), row(4, 'Tailspin Logistics', 'Austin', 3275000, 402, 'Casey Novak'), row(5, 'Litware Energy', 'Boston', 2980000, 377, 'Taylor Quinn'), row(6, 'Proseware Health', 'Phoenix', 2140000, 298, 'Jordan Blake'), row(7, 'Wingtip Foods', 'Portland', 1460000, 156, 'Morgan Ellis')];
  const user = (i, name, bu) => ({ systemuserid: g(400 + i), fullname: name, internalemailaddress: `${name.toLowerCase().replace(' ', '.')}@contoso.example`, domainname: `${name.toLowerCase().replace(' ', '.')}@contoso.example`, azureactivedirectoryobjectid: g(500 + i), isdisabled: false, accessmode: 0, _businessunitid_value: g(600), [`_businessunitid_value${F}`]: bu });
  const users = [user(1, 'Casey Novak', 'Operations'), user(2, 'Jamie Park', 'Sales'), user(3, 'Jordan Blake', 'Operations'), user(4, 'Robin Lee', 'Customer Service'), user(5, 'Sam Rivera', 'Sales'), user(6, 'Taylor Quinn', 'Finance')];
  const tpl = (i, name, description, type, table, active, on) => ({ documenttemplateid: g(700 + i), name, description, documenttype: type, associatedentitytypecode: table, status: !active, languagecode: 1033, modifiedon: on });
  const templates = [tpl(1, 'Account Summary', 'One-page customer overview', 2, 'account', true, '2026-12-18T09:12:00Z'), tpl(2, 'Inspection Report', 'Findings with photos and sign-off', 2, 'new_inspection', true, '2026-12-15T13:40:00Z'), tpl(3, 'Permit Certificate', 'Printed permit, English and Arabic', 2, 'new_permit', true, '2026-12-11T07:55:00Z'), tpl(4, 'Project Pipeline', 'Pivot by status and region', 1, 'new_project', true, '2026-12-08T15:05:00Z'), tpl(5, 'Supplier Scorecard', 'Quarterly rating workbook', 1, 'new_supplier', false, '2026-11-29T11:30:00Z'), tpl(6, 'Work Order', 'Job sheet for field crews', 2, 'new_workorder', true, '2026-11-21T08:20:00Z')];
  const themeXml = btoa('<CustomTheme basePaletteColor="#0F6B5C"><AppHeaderColors background="#0F6B5C" foreground="#FFFFFF" /></CustomTheme>');
  const resources = [...Object.entries(icons).map(([name, content], i) => ({ webresourceid: g(800 + i), name, displayname: name, webresourcetype: 11, content })), { webresourceid: g(850), name: 'new_/themes/contoso_green.xml', displayname: 'Contoso green', webresourcetype: 4, content: themeXml }];
  const option = (v, l, more = {}) => ({ Value: v, Label: L(l), ...more });
  const casts = {
    LookupAttributeMetadata: [{ LogicalName: 'primarycontactid', Targets: ['contact'] }, { LogicalName: 'ownerid', Targets: ['systemuser', 'team'] }],
    StringAttributeMetadata: attributes.filter((a) => a.AttributeType === 'String').map((a) => ({ LogicalName: a.LogicalName, MaxLength: 160, Format: a.LogicalName === 'emailaddress1' ? 'Email' : 'Text' })),
    IntegerAttributeMetadata: [{ LogicalName: 'numberofemployees', MinValue: 0, MaxValue: 1000000000 }], MoneyAttributeMetadata: [{ LogicalName: 'revenue', MinValue: 0, MaxValue: 1e11, Precision: 2 }],
    DateTimeAttributeMetadata: ['createdon', 'new_nextreview'].map((n) => ({ LogicalName: n, Format: 'DateAndTime', DateTimeBehavior: { Value: 'UserLocal' } })),
    PicklistAttributeMetadata: [{ LogicalName: 'industrycode', DisplayName: L('Industry'), OptionSet: { Options: [option(6, 'Construction'), option(7, 'Consulting'), option(8, 'Energy')] } }],
    BooleanAttributeMetadata: [{ LogicalName: 'creditonhold', DisplayName: L('Credit Hold'), OptionSet: { TrueOption: option(1, 'Yes'), FalseOption: option(0, 'No') } }],
  };
  const nav = (table, column, target, name) => ({ SchemaName: name, ReferencedEntity: target, ReferencedAttribute: `${target}id`, ReferencingEntity: table, ReferencingAttribute: column, ReferencingEntityNavigationPropertyName: column });
  const answer = (request) => {
    const p = decodeURIComponent(request.url).split(/\/api\/data\/v[\d.]+\//)[1] ?? '';
    const cast = p.match(/Microsoft\.Dynamics\.CRM\.(\w+)/)?.[1];
    if (p.startsWith('WhoAmI')) return { UserId: g(400), BusinessUnitId: g(600), OrganizationId: g(900) };
    if (p.startsWith('EntityDefinitions?')) return { value: entities };
    if (p.startsWith('EntityDefinitions(')) {
      if (cast) return { value: casts[cast] ?? [] };
      if (p.includes('/ManyToOneRelationships')) return { value: [nav('account', 'primarycontactid', 'contact', 'account_primary_contact'), nav('account', 'ownerid', 'systemuser', 'user_accounts'), nav('account', 'ownerid', 'team', 'team_accounts')] };
      if (p.includes('/Attributes')) return { value: attributes };
      if (/Relationships/.test(p)) return { value: [] };
      return entities.find((e) => p.includes(`'${e.LogicalName}'`)) ?? entities[0];
    }
    if (p.startsWith('accounts(')) return accounts.find((a) => p.includes(a.accountid)) ?? accounts[0];
    if (p.startsWith('accounts')) return { value: accounts };
    if (/^systemusers\([^)]*\)\/systemuserroles/.test(p)) return { value: [{ name: 'Basic User' }, { name: 'Salesperson' }] };
    if (/^systemusers\([^)]*\)\/teammembership/.test(p)) return { value: [{ name: 'Northern Region' }, { name: 'Tender Desk' }] };
    if (p.startsWith('systemusers(')) return users.find((u) => p.includes(u.systemuserid)) ?? user(0, 'Alex Morgan', 'Contoso');
    if (p.startsWith('systemusers')) return { value: users, '@odata.count': users.length };
    if (p.startsWith('documenttemplates')) return { value: templates };
    if (p.startsWith('webresourceset(')) return resources.find((r) => p.includes(r.webresourceid));
    if (p.startsWith('webresourceset')) return { value: resources.filter((r) => p.includes(`webresourcetype eq ${r.webresourcetype}`)) };
    if (p.startsWith('settingdefinitions')) return { value: [{ uniquename: 'CustomThemeDefinition', displayname: 'Custom theme definition' }] };
    if (p.startsWith('RetrieveSetting(')) return { SettingDetail: { Value: 'new_/themes/contoso_green.xml' } };
    if (p.startsWith('appmodules')) return { value: [{ appmoduleid: g(901), name: 'Field Operations', uniquename: 'new_FieldOperations' }] };
    if (p.startsWith('solutions')) return { value: [{ solutionid: g(902), uniquename: 'ContosoCore', friendlyname: 'Contoso Core', version: '1.4.0.0', ismanaged: false, publisherid: { customizationprefix: 'new', friendlyname: 'Contoso' } }] };
    if (p.startsWith('RetrieveProvisionedLanguages')) return { RetrieveProvisionedLanguages: [1033] };
    if (p.startsWith('organizations')) return { value: [{ languagecode: 1033, name: 'Contoso' }] };
    return { value: [] };
  };
  const listeners = [];
  const area = (data) => ({
    async get(k) { if (k == null) return { ...data }; const keys = typeof k === 'object' && !Array.isArray(k) ? Object.keys(k) : [].concat(k); return Object.fromEntries(keys.filter((x) => x in data).map((x) => [x, structuredClone(data[x])])); },
    async set(v) { const c = {}; for (const [k, x] of Object.entries(v)) { c[k] = { oldValue: data[k], newValue: x }; data[k] = structuredClone(x); } listeners.forEach((l) => l(c, 'local')); },
    async remove(k) { for (const x of [].concat(k)) delete data[x]; },
  });
  const event = { addListener() {}, removeListener() {} };
  const context = { tabId: 1, url: `${url}/main.aspx`, origin: url, isCrmPage: true, hasXrm: true, pageType: 'entityrecord', entityName: 'account', recordId: g(1) };
  const ok = (data) => ({ ok: true, data });
  const api = {
    storage: { local: area({ 'ppsc.environments': [env], 'ppsc.activeEnvironmentId': url }), session: area({}), onChanged: { addListener: (l) => listeners.push(l), removeListener() {} } },
    tabs: { async query() { return []; }, async create() {}, async getCurrent() { return { id: 1 }; }, onUpdated: event, onActivated: event, onRemoved: event },
    windows: { async getCurrent() { return { id: 1 }; } }, permissions: { async contains() { return true; } }, commands: { async getAll() { return []; } }, identity: { getRedirectURL: () => '' },
    runtime: {
      id: 'sample', getURL: (p) => `/${p}`, getManifest: () => ({ version: '0' }), onMessage: event,
      async sendMessage(m) {
        if (m.type === 'dv.fetch') return ok({ status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(answer(m.request)), durationMs: 84, via: 'tab-proxy' });
        if (m.type === 'page.context') return ok(context);
        if (m.type === 'page.exec') return { ok: false, error: 'No form is open in this tab.' };
        return ok([]);
      },
    },
  };
  for (const [k, value] of Object.entries(api)) Object.defineProperty((window.chrome ??= {}), k, { value, configurable: true });
}

/* ---------- Browser over the DevTools protocol ---------- */
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const file = resolve(dist, `.${decodeURIComponent(new URL(req.url, 'http://x').pathname)}`);
  if (!file.startsWith(dist + sep) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const profile = mkdtempSync(resolve(tmpdir(), 'ppsc-store-'));
const proc = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--force-color-profile=srgb', '--lang=en-US', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((res, rej) => {
  let log = '';
  proc.stderr.on('data', (d) => { log += d; const m = log.match(/127\.0\.0\.1:(\d+)\/devtools/); if (m) res(m[1]); });
  proc.on('exit', () => rej(new Error('The browser closed before it was ready.')));
});
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0;
const pending = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { pending.get(d.id)(d); pending.delete(d.id); } };
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  pending.set(id, (d) => (d.error ? rej(new Error(`${method}: ${d.error.message}`)) : res(d.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'Page script failed');
  return r.result.value;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (expression, what) => {
  for (let i = 0; i < 100; i++) { if (await js(expression)) return; await sleep(100); }
  throw new Error(`Not reached: ${what}`);
};
const size = (width, height, scale = 1) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
const capture = async () => (await send('Page.captureScreenshot', { format: 'png' })).data;

/** Helpers available to the steps below, evaluated in the page. */
const HELPERS = `
  window.$vis = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length);
  window.$has = (t) => $vis('body *').some((e) => e.childElementCount === 0 && e.textContent.includes(t));
  window.$btn = (t) => $vis('button,[role=tab]').findLast((b) => (b.getAttribute('aria-label') ?? b.textContent.trim()).startsWith(t));
  window.$click = (t) => { const b = $btn(t); if (!b || b.disabled) throw new Error('No enabled button: ' + t); b.click(); };
  window.$row = (t) => $vis('tr').find((r) => r.innerText.includes(t));
  window.$box = (e) => { if (!e) throw new Error('Marker target missing'); const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };`;
const has = (t) => until(`$has(${JSON.stringify(t)})`, t);
const click = async (t) => { await js(`$click(${JSON.stringify(t)})`); await sleep(250); };
const open = async (path, width, height, scale) => {
  await send('Page.navigate', { url: 'about:blank' });
  await size(width, height, scale);
  await send('Page.navigate', { url: `${base}/${path}` });
  await until(`document.readyState === 'complete' && document.querySelector('#root')?.childElementCount > 0`, path);
  await js(HELPERS);
  await sleep(400);
};
/** `zoom` below 1 gives the tool a wider, taller window that is still drawn sharply at the frame size. */
const tool = async (id, params = {}, zoom = 1) => {
  await open(`console.html#${new URLSearchParams({ tool: id, ...params })}`, Math.round(APP.w / zoom), Math.round(APP.h / zoom), zoom);
  await click('Collapse sidebar');
};

/* ---------- Scenes ---------- */
const APP = { w: 1200, h: 610 };
const RECORD = '7c1e4a90-5b2d-4f36-9a10-000000000001';
// form-filler is only an alias that opens the Record Workbench, so it is not counted.
const toolCount = (readFileSync(resolve(root, 'src/ui/features/registry.ts'), 'utf8').match(/^ {2}\{ id: '(?!form-filler')/gm) ?? []).length;
const SQL = 'SELECT name, address1_city, revenue, numberofemployees, primarycontactid\nFROM account\nWHERE revenue > 1000000\nORDER BY revenue DESC';

/** `points[].at` is a page expression for the element the numbered marker belongs to. */
const scenes = [
  {
    file: '01-console', title: `${toolCount} Dataverse tools in one console`,
    points: [
      { t: 'Find any tool fast', d: 'Search or browse by category. Each tool opens in its own tab.', at: `$vis('input[placeholder="Find a tool"]')[0]` },
      { t: 'Know where you are', d: 'The environment name, type and colour are always in view.', at: `$vis('select[aria-label="Active environment"]')[0]` },
      { t: 'Built for daily work', d: 'Records, metadata, security, solutions, plug-ins and Power Pages.', at: `$vis('main button, section button').find((b) => b.innerText.includes('Impersonation Manager'))` },
    ],
    run: async () => { await open('console.html', APP.w, APP.h); await has('Impersonation Manager'); },
  },
  {
    file: '02-record-workbench', title: 'Inspect and edit every column of a record',
    points: [
      { t: 'Any table, any record', d: 'Use the record open in your tab, or enter a table and ID.', at: `$btn('Retrieve all attributes')` },
      { t: 'The right editor per type', d: 'Lookups, choices, dates and money are edited from metadata.', at: `$row('address1_city')` },
      { t: 'Take the data with you', d: 'Export every column and value of the record as JSON or CSV.', at: `$btn('JSON')` },
    ],
    run: async () => { await tool('all-attributes', { entity: 'account', id: RECORD }); await has('address1_city'); },
  },
  {
    file: '03-sql-query', title: 'Query Dataverse with the SQL you already know',
    points: [
      { t: 'Write SQL', d: 'With highlighting and formatting. PPSC translates it to FetchXML.', at: `$vis('.monaco-editor')[0]` },
      { t: 'Convert it', d: 'See the generated FetchXML and Web API call, ready to reuse.', at: `$btn('Convert to FetchXML')` },
      { t: 'Read the results', d: 'A sortable grid with formatted values and lookup names.', at: `$row('Northwind Traders')` },
    ],
    run: async () => { await tool('sql-query', { sql: SQL }); await until(`$vis('.monaco-editor .view-line').length >= 4`, 'SQL editor'); await click('Execute'); await has('Northwind Traders'); },
  },
  {
    file: '04-impersonation', title: 'Test what another user can see',
    points: [
      { t: 'Search users', d: 'Find a person by name, email or ID and check their status.', at: `$vis('input').find((i) => i.placeholder.startsWith('Name, email'))` },
      { t: 'Check before you switch', d: 'Review the business unit, security roles and teams first.', at: `$vis('body *').find((e) => e.childElementCount === 0 && e.textContent.includes('Salesperson'))`, right: true },
      { t: 'Uses the Dataverse privilege', d: 'Needs “Act on Behalf of Another User”. PPSC verifies the switch.', at: `$btn('Activate impersonation')` },
    ],
    run: async () => { await tool('impersonation'); await has('Sam Rivera'); await js(`($row('Sam Rivera') ?? $vis('button').find((b) => b.innerText.includes('Sam Rivera'))).click()`); await has('Salesperson'); await js(`$btn('Activate impersonation').scrollIntoView({ block: 'end' })`); },
  },
  {
    file: '05-document-templates', title: 'Move Word and Excel templates between environments',
    points: [
      { t: 'Everything in one list', d: 'Organization and personal templates, with table and status.', at: `$row('Account Summary')` },
      { t: 'Back up in one click', d: 'Download the selected templates together as a ZIP file.', at: `$btn('Download ZIP')` },
      { t: 'Copy without breaking', d: 'The table code inside Word files is corrected for the target.', at: `$btn('Copy to environment')`, right: true },
    ],
    run: async () => { await tool('document-templates'); await has('Inspection Report'); await js(`['Inspection Report','Permit Certificate','Work Order'].forEach((t) => $row(t).querySelector('input').click())`); await sleep(200); },
  },
  {
    file: '06-table-icons', zoom: 0.88, title: 'Give your custom tables clear icons',
    points: [
      { t: 'Pick from the gallery', d: '60 ready-made icons. Search by name and check the preview.', at: `$btn('clipboard')` },
      { t: 'Or bring your own', d: 'Upload an SVG file or reuse an existing web resource.', at: `$btn('Upload SVG')` },
      { t: 'Assign and publish', d: 'PPSC creates the web resource, checks the table and publishes.', at: `$btn('Assign')` },
    ],
    run: async () => { await tool('table-icons', {}, 0.88); await has('new_workorder'); await js(`$row('new_workorder').querySelector('input').click()`); await sleep(150); await click('Choose icon'); await click('clipboard'); },
  },
  {
    file: '07-modern-theme', zoom: 0.88, title: 'Design a modern theme and preview it live',
    points: [
      { t: 'Start from your colour', d: 'Set the base colour, font, logo and app header.', at: `$vis('input[type=color]')[0].parentElement.parentElement`, right: true },
      { t: 'Preview as you edit', d: 'See an approximate header, form and full colour palette.', at: `$vis('body *').find((e) => e.childElementCount === 0 && e.textContent.startsWith('Preview (approximate'))` },
      { t: 'Apply where you want', d: 'Use it for the whole environment or only one app.', at: `$vis('select').find((e) => e.innerText.includes('Whole environment'))` },
    ],
    run: async () => { await tool('modern-theme', {}, 0.88); await has('new_/themes/contoso_green.xml'); await click('open'); await until(`document.body.innerText.includes('Editing new_/themes')`, 'theme opened'); },
  },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const LOGO = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" rx="20" fill="#1c1c1f"/><g fill="none" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"><path d="M26 30 48 50 26 70" stroke="#ededed"/><path d="M56 70h20" stroke="#4f9bf5"/></g></svg>';
const CSS = `*{box-sizing:border-box;margin:0}body{background:#d9e7fb;color:#12151b;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;overflow:hidden;position:relative}
h1{font-weight:650;letter-spacing:-.015em}.brand{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:600}.brand svg{width:30px;height:30px}
.point{display:flex;gap:12px}.num{flex:none;display:grid;place-items:center;width:26px;height:26px;border-radius:13px;background:#1559b7;color:#fff;font-size:14px;font-weight:700}
.point b{display:block;font-size:17px;line-height:26px}.point p{font-size:15px;line-height:20px;color:#36404f}
.mark{position:absolute;border:2px solid #4f9bf5;border-radius:8px}.mark .num{position:absolute;box-shadow:0 0 0 2px #fff}
.shot{position:absolute;overflow:hidden;box-shadow:0 10px 40px rgb(18 40 80/.35)}.shot img{display:block}`;
const page = async (w, h, body) => {
  await send('Page.navigate', { url: 'about:blank' });
  await size(w, h);
  await js(`document.write(${JSON.stringify(`<!doctype html><meta charset="utf-8"><style>${CSS}body{width:${w}px;height:${h}px}</style>${body}`)});document.close()`);
  await js('Promise.all([...document.images].map((i) => i.decode())).then(() => true)');
  await sleep(100);
};
const save = (name, data) => { writeFileSync(resolve(out, `${name}.png`), Buffer.from(data, 'base64')); console.log(`docs/store/${name}.png`); };
const point = (p, i) => `<div class="point"><span class="num">${i + 1}</span><div><b>${esc(p.t)}</b><p>${esc(p.d)}</p></div></div>`;
const BRAND = `<div class="brand">${LOGO}<span>Power Platform Super Console</span></div>`;

let timer;
try {
  timer = setTimeout(() => { console.error('Timed out.'); proc.kill(); process.exit(1); }, 170000);
  mkdirSync(out, { recursive: true });
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol === 'http:') (${sample})()` });
  const shots = {};
  for (const s of scenes) {
    try {
      await s.run();
      await js('document.activeElement?.blur()');
      await sleep(500);
      const marks = [];
      for (const p of s.points) { const b = await js(`$box(${p.at})`), z = s.zoom ?? 1; marks.push({ x: b.x * z, y: b.y * z, w: b.w * z, h: b.h * z, right: p.right }); }
      shots[s.file] = await capture();
      const mark = (b, i) => {
        const x = Math.max(2, b.x - 4), y = Math.max(2, b.y - 4), w = Math.min(APP.w - 2, b.x + b.w + 4) - x, h = Math.min(APP.h, b.y + b.h + 4) - y;
        // The number sits on a top corner of the outline (left unless `right` is set), kept inside the frame.
        return `<div class="mark" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px"><span class="num" style="${b.right ? `right:${Math.max(-15, x + w - APP.w + 2)}px` : `left:${Math.max(-15, 2 - x)}px`};top:${Math.max(-15, 2 - y)}px">${i + 1}</span></div>`;
      };
      await page(1280, 800, `<div style="position:absolute;left:40px;right:40px;top:24px;display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:34px;line-height:42px">${esc(s.title)}</h1>${BRAND}</div>
        <div style="position:absolute;left:40px;right:40px;top:88px;display:grid;grid-template-columns:repeat(3,1fr);gap:32px">${s.points.map(point).join('')}</div>
        <div class="shot" style="left:40px;top:190px;width:${APP.w}px;height:${APP.h}px;border-radius:10px 10px 0 0"><img src="data:image/png;base64,${shots[s.file]}">${marks.map(mark).join('')}</div>`);
      save(s.file, await capture());
    } catch (e) { throw new Error(`${s.file}: ${e.message}`); }
  }

  // Toolbar popup: the main view next to one of its quick tools.
  const P = { w: 400, h: 700 };
  await open('popup.html?detached=1', P.w, P.h);
  await has('Alex Morgan');
  const popup = await capture();
  await click('All IDs');
  await sleep(500);
  const panel = await capture();
  const pop = (img, left) => `<div class="shot" style="left:${left}px;top:50px;width:${P.w}px;height:${P.h}px;border-radius:10px"><img src="data:image/png;base64,${img}"></div>`;
  await page(1280, 800, `<div style="position:absolute;left:40px;top:50px;width:350px;height:700px;display:flex;flex-direction:column">${BRAND}
    <h1 style="font-size:38px;line-height:46px;margin:56px 0 36px">Quick actions on the record you have open</h1><div style="display:grid;gap:26px">${[
    { t: 'Context first', d: 'Environment, signed-in user and current record at a glance.' },
    { t: 'Your favourites on top', d: 'Star the tools you use most. All others stay one scroll away.' },
    { t: 'Copy what you need', d: 'Record ID, table names and URLs without leaving the page.' }].map(point).join('')}</div></div>${pop(popup, 420)}${pop(panel, 840)}`);
  save('08-popup', await capture());

  await page(440, 280, `<div style="height:280px;padding:36px 32px;display:flex;flex-direction:column;justify-content:space-between"><div style="width:76px">${LOGO}</div><div><h1 style="font-size:31px;line-height:36px">Power Platform<br>Super Console</h1><p style="font-size:17px;margin-top:8px;color:#36404f">The Dataverse toolkit for your browser</p></div></div>`);
  save('promo-small-440x280', await capture());
  await page(1400, 560, `<div style="position:absolute;left:72px;top:0;width:470px;height:560px;display:flex;flex-direction:column;justify-content:center"><div style="width:92px">${LOGO}</div><h1 style="font-size:50px;line-height:56px;margin:32px 0 16px">Power Platform Super Console</h1><p style="font-size:22px;line-height:31px;color:#36404f">${toolCount} tools for Dataverse and Dynamics 365 developers and admins</p></div>
    <div class="shot" style="left:600px;top:64px;width:${APP.w}px;height:${APP.h}px;border-radius:10px"><img src="data:image/png;base64,${shots['01-console']}"></div>`);
  save('promo-large-1400x560', await capture());
  await page(300, 300, `<style>body{background:transparent}</style><div style="width:300px;height:300px">${LOGO}</div>`);
  await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  save('logo-300x300', await capture());
} catch (e) {
  console.error(e.message);
  const debug = resolve(tmpdir(), 'ppsc-store-failure.png');
  try { writeFileSync(debug, Buffer.from(await capture(), 'base64')); console.error(`Last screen: ${debug}`); } catch { /* the browser is gone */ }
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  const closed = new Promise((r) => proc.once('exit', r));
  proc.kill();
  await closed;
  server.close();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* removed by the system later */ }
}
