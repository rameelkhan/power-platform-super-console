// Store listing images: opens the built extension (dist/) in headless Chrome or Edge with made-up
// sample data, captures the real screens and frames them with captions. Writes docs/store/*.png.
// No Dataverse environment, no network and no user profile is used. Needs Node 22+ and `npm run build` first.
// `npm run screenshots -- 09 12` makes only the images whose names start with 09 or 12 (`01 promo` for the promo tiles and logo).
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';
import { spawn } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);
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

/* ---------- Sample command bar definition: Dataverse sends it as XML inside a ZIP file ---------- */
const button = (id, label, enable, display = '', action = '') => ({
  control: `<Button Id="${id}" Command="${id}.Command" LabelText="${label}" />`,
  command: `<CommandDefinition Id="${id}.Command"><EnableRules>${enable.map((r) => `<EnableRule Id="${r}" />`).join('')}</EnableRules><DisplayRules>${display && `<DisplayRule Id="${display}" />`}</DisplayRules><Actions>${action && `<JavaScriptFunction FunctionName="${action}" Library="$webresource:new_/scripts/account.js" />`}</Actions></CommandDefinition>`,
});
const buttons = [
  button('Mscrm.Form.account.Save', 'Save', ['Existing'], 'CanWrite'),
  button('Mscrm.Form.account.Deactivate', 'Deactivate', ['Existing', 'IsActive'], 'CanWrite'),
  button('new.account.ApproveCredit', 'Approve Credit', ['Existing', 'OnHold', 'CanLink'], 'CanWrite', 'Contoso.Account.approveCredit'),
  button('new.account.CreateProject', 'Create Project', ['Existing', 'HasContract'], '', 'Contoso.Account.createProject'),
  button('new.account.Merge', 'Merge Duplicates', ['Creating'], 'CanWrite', 'Contoso.Account.merge'),
];
const ribbonXml = `<RibbonDefinitions><RibbonDefinition><UI><Ribbon><Tabs><Tab Id="Main"><Groups><Group Id="Main"><Controls>${buttons.map((b) => b.control).join('')}</Controls></Group></Groups></Tab></Tabs></Ribbon></UI><CommandDefinitions>${buttons.map((b) => b.command).join('')}</CommandDefinitions><RuleDefinitions><DisplayRules><DisplayRule Id="CanWrite"><EntityPrivilegeRule PrivilegeType="Write" PrivilegeDepth="Basic" /></DisplayRule></DisplayRules><EnableRules><EnableRule Id="Existing"><FormStateRule State="Existing" /></EnableRule><EnableRule Id="Creating"><FormStateRule State="Create" /></EnableRule><EnableRule Id="IsActive"><ValueRule Field="statecode" Value="0" /></EnableRule><EnableRule Id="CanLink"><OrRule><Or><EntityPrivilegeRule EntityName="account" PrivilegeType="AppendTo" PrivilegeDepth="Basic" /></Or><Or><EntityPrivilegeRule EntityName="contact" PrivilegeType="AppendTo" PrivilegeDepth="Basic" /></Or></OrRule></EnableRule><EnableRule Id="OnHold"><ValueRule Field="creditonhold" Value="true" /></EnableRule><EnableRule Id="HasContract"><CustomRule FunctionName="Contoso.Account.hasContract" Library="$webresource:new_/scripts/account.js" /></EnableRule></EnableRules></RuleDefinitions></RibbonDefinition></RibbonDefinitions>`;
/** A ZIP file with one uncompressed entry. */
const zipOf = (name, text) => {
  const n = Buffer.from(name), d = Buffer.from(text), sum = crc32(d);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(sum, 14); local.writeUInt32LE(d.length, 18); local.writeUInt32LE(d.length, 22); local.writeUInt16LE(n.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(sum, 16); central.writeUInt32LE(d.length, 20); central.writeUInt32LE(d.length, 24); central.writeUInt16LE(n.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(30 + n.length + d.length, 16);
  return Buffer.concat([local, n, d, central, n, end]).toString('base64');
};

/* ---------- Sample environment (runs inside the page, before the extension's own code) ---------- */
function sample(ribbonZip) {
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
  // Second environment and Power Pages tables: only for the tools that use them, so the other images stay as they are.
  const toolId = new URLSearchParams(location.hash.slice(1)).get('tool');
  const uat = { ...env, id: 'https://contoso-uat.crm.dynamics.com', url: 'https://contoso-uat.crm.dynamics.com', name: 'Contoso UAT', type: 'UAT', color: '#f59e0b' };
  const twoEnvs = toolId === 'portal-mover' || toolId === 'data-migrator';
  const portal = {
    website: ['Website', ['Contoso Permits Portal']],
    websitelanguage: ['Website Language', ['English', 'Arabic']],
    webtemplate: ['Web Template', ['Breadcrumbs', 'Footer', 'Header', 'Home', 'Inspection Booking', 'Permit Card', 'Permit Details', 'Permit List', 'Search Results', 'Supplier Profile']],
    pagetemplate: ['Page Template', ['Home', 'Permit Details', 'Permit List', 'Profile', 'Search']],
    webpage: ['Web Page', ['Home', 'Permits', 'Permit Details', 'New Permit', 'Inspections', 'Book an Inspection', 'Suppliers', 'Contact Us', 'Profile', 'Search', 'Access Denied', 'Page Not Found']],
    webfile: ['Web File', ['contoso.css', 'favicon.ico', 'hero.jpg', 'logo.svg', 'permits.js', 'portal.js']],
    contentsnippet: ['Content Snippet', ['Browser Title Suffix', 'Footer', 'Home/Welcome', 'Permits/Empty', 'Permits/Help', 'Profile/Intro', 'Search/Title']],
    sitesetting: ['Site Setting', ['Authentication/Registration/Enabled', 'Header/OutputCache/Enabled', 'Search/Enabled', 'Webapi/new_permit/enabled', 'Webapi/new_permit/fields']],
    weblinkset: ['Web Link Set', ['Footer', 'Primary Navigation']],
    weblink: ['Web Link', ['Home', 'Permits', 'Inspections', 'Suppliers', 'Contact Us']],
    sitemarker: ['Site Marker', ['Home', 'Login', 'Permit Details', 'Permits', 'Profile']],
    entityform: ['Basic Form', ['Book an Inspection', 'New Permit', 'Profile']],
    entitylist: ['List', ['My Inspections', 'My Permits']],
    webrole: ['Web Role', ['Administrators', 'Anonymous Users', 'Authenticated Users', 'Permit Officers']],
    entitypermission: ['Table Permission', ['Inspection: own', 'Permit: account', 'Permit: officer', 'Supplier: read']],
    webpageaccesscontrolrule: ['Page Access Rule', ['Officers only', 'Signed-in visitors']],
  };
  if (toolId?.startsWith('portal-')) Object.entries(portal).forEach(([n, [d]], i) => entities.push({ ...ent(`mspp_${n}`, d, `${d}s`, true, 70 + i), PrimaryNameAttribute: 'mspp_name', EntitySetName: `mspp_${n}s` }));
  const liquid = `{% fetchxml permits %}
<fetch count="12">
  <entity name="new_permit">
    <attribute name="new_name" />
    <attribute name="new_status" />
    <attribute name="new_expireson" />
    <filter>
      <condition attribute="new_account" operator="eq" value="{{ user.parentcustomerid.id }}" />
    </filter>
    <order attribute="new_expireson" />
  </entity>
</fetch>
{% endfetchxml %}

<section class="permits" aria-labelledby="permits-title">
  <h1 id="permits-title">{{ page.title | escape }}</h1>
  {% if permits.results.entities.size > 0 %}
    <div class="permit-grid">
      {% for permit in permits.results.entities %}
        {% include 'Permit Card' permit: permit %}
      {% endfor %}
    </div>
  {% else %}
    <p class="empty">{{ snippets["Permits/Empty"] | default: "No permits yet." }}</p>
  {% endif %}
</section>
`;
  const portalRows = Object.fromEntries(Object.entries(portal).map(([n, [, names]], k) => [n, names.map((name, i) => ({ '@odata.etag': 'W/"1"', [`mspp_${n}id`]: g(20000 + k * 100 + i), mspp_name: name, mspp_source: liquid, ...(n === 'webtemplate' ? { mspp_mimetype: 'text/html' } : {}), mspp_createdon: `2026-0${(i % 5) + 3}-1${i % 9}T08:00:00Z`, mspp_modifiedon: `2026-12-${String(20 - i).padStart(2, '0')}T09:30:00Z` }))]));
  const portalAttributes = (n) => [at(`mspp_${n}id`, 'Id', 'Uniqueidentifier', { IsPrimaryId: true }), at('mspp_name', 'Name', 'String', { IsPrimaryName: true }), at('mspp_websiteid', 'Website', 'Lookup'), at('mspp_createdon', 'Created On', 'DateTime'), at('mspp_modifiedon', 'Modified On', 'DateTime'),
    ...({ webtemplate: ['mspp_source', 'mspp_mimetype'], webpage: ['mspp_copy', 'mspp_customcss', 'mspp_customjavascript'], contentsnippet: ['mspp_value'], sitesetting: ['mspp_value'], entityform: ['mspp_registerstartupscript'], entitylist: ['mspp_registerstartupscript'] }[n] ?? []).map((c) => at(c, c, 'Memo'))];
  // Data Migrator: each table has its own columns.
  const migrated = {
    contact: [at('contactid', 'Contact', 'Uniqueidentifier', { IsPrimaryId: true }), at('fullname', 'Full Name', 'String', { IsPrimaryName: true }), at('emailaddress1', 'Email', 'String'), at('parentcustomerid', 'Company Name', 'Customer', { Targets: ['account'] }), at('ownerid', 'Owner', 'Owner', { Targets: ['systemuser', 'team'] })],
    new_project: [at('new_projectid', 'Project', 'Uniqueidentifier', { IsPrimaryId: true }), at('new_name', 'Name', 'String', { IsPrimaryName: true }), at('new_customer', 'Customer', 'Lookup', { Targets: ['account'] }), at('new_sitecontact', 'Site Contact', 'Lookup', { Targets: ['contact'] }), at('new_supplier', 'Main Supplier', 'Lookup', { Targets: ['new_supplier'] }), at('new_parentproject', 'Parent Project', 'Lookup', { Targets: ['new_project'] }), at('new_budget', 'Budget', 'Money'), at('new_startdate', 'Start Date', 'DateTime'), at('ownerid', 'Owner', 'Owner', { Targets: ['systemuser', 'team'] })],
  };
  // Plug-ins, processes, flows, form scripts and Custom APIs.
  const assembly = (i, name, version, on) => ({ pluginassemblyid: g(3000 + i), name, version, culture: 'neutral', publickeytoken: 'a1f4c2d97b3e6058', isolationmode: 2, sourcetype: 0, ismanaged: false, modifiedon: on });
  const assemblies = [assembly(1, 'Contoso.Core.Plugins', '1.4.0.0', '2026-12-18T10:15:00Z'), assembly(2, 'Contoso.Integration.Plugins', '1.2.0.0', '2026-12-10T08:40:00Z'), assembly(3, 'Contoso.Permits.Plugins', '2.0.0.0', '2026-12-04T13:05:00Z'), assembly(4, 'Contoso.Workflow.Activities', '1.1.0.0', '2026-11-20T09:25:00Z')];
  const type = (i, typename, asm = 1) => ({ plugintypeid: g(3100 + i), typename, friendlyname: typename, isworkflowactivity: false, ismanaged: false, _pluginassemblyid_value: g(3000 + asm) });
  const types = [type(1, 'Contoso.Core.Plugins.AccountNumbering'), type(2, 'Contoso.Core.Plugins.AccountValidation'), type(3, 'Contoso.Core.Plugins.ProjectBudgetCheck'), type(4, 'Contoso.Integration.Plugins.SendAccountToErp', 2)];
  const step = (i, t, message, table, stage, mode, rank, columns, on = true) => ({ sdkmessageprocessingstepid: g(3200 + i), name: `${types[t - 1].typename}: ${message} of ${table}`, stage, mode, rank, filteringattributes: columns, statecode: on ? 0 : 1, supporteddeployment: 0, ismanaged: false, asyncautodelete: mode === 1, _plugintypeid_value: g(3100 + t), _sdkmessageid_value: g(3300 + i), _sdkmessagefilterid_value: g(3400 + i), sdkmessageid: { name: message }, sdkmessagefilterid: { primaryobjecttypecode: table, secondaryobjecttypecode: 'none' } });
  const steps = [step(1, 1, 'Create', 'account', 20, 0, 1, null), step(2, 2, 'Create', 'account', 10, 0, 1, null), step(3, 2, 'Update', 'account', 20, 0, 1, 'name,creditonhold,revenue'), step(4, 3, 'Update', 'new_project', 40, 0, 10, 'new_budget'), step(5, 4, 'Update', 'account', 40, 1, 20, 'name,telephone1,address1_city')];
  const image = (i, s, name, imagetype, columns) => ({ sdkmessageprocessingstepimageid: g(3500 + i), name, entityalias: name, imagetype, attributes: columns, messagepropertyname: 'Target', _sdkmessageprocessingstepid_value: g(3200 + s) });
  const images = [image(1, 3, 'PreImage', 0, 'name,creditonhold,revenue'), image(2, 4, 'PostImage', 1, 'new_budget,new_customer')];
  const owner = { _ownerid_value: g(400), [`_ownerid_value${F}`]: 'Alex Morgan', ismanaged: false, modifiedon: '2026-12-12T09:00:00Z' };
  const processes = [{ workflowid: g(3601), name: 'Account: set credit review date', category: 0, mode: 0, statecode: 1, statuscode: 2, scope: 4, triggeroncreate: false, triggerondelete: false, triggeronupdateattributelist: 'creditonhold', primaryentity: 'account', ...owner }, { workflowid: g(3602), name: 'Account: lock name after approval', category: 2, mode: 0, statecode: 1, statuscode: 2, scope: 4, primaryentity: 'account', ...owner }];
  const flow = (i, name, message, columns) => ({ workflowid: g(3700 + i), name, statecode: 1, ...owner, clientdata: JSON.stringify({ properties: { connectionReferences: {}, definition: { triggers: { t: { inputs: { parameters: { 'subscriptionRequest/entityname': 'account', 'subscriptionRequest/message': message, 'subscriptionRequest/scope': 4, 'subscriptionRequest/filteringattributes': columns } } } }, actions: {} } } }) });
  const flows = [flow(1, 'Notify finance about credit hold', 3, 'creditonhold'), flow(2, 'Welcome new customer', 1, '')];
  const formxml = '<form><formLibraries><Library name="new_/scripts/account.js" /></formLibraries><events><event name="onload"><Handlers><Handler functionName="Contoso.Account.onLoad" libraryName="new_/scripts/account.js" enabled="true" passExecutionContext="true" /></Handlers></event><event name="onchange" attribute="creditonhold"><Handlers><Handler functionName="Contoso.Account.onCreditHoldChange" libraryName="new_/scripts/account.js" enabled="true" passExecutionContext="true" /></Handlers></event></events></form>';
  const customApis = [{ customapiid: g(3801), uniquename: 'new_RecalculateAccountRating', name: 'Recalculate account rating', displayname: 'Recalculate account rating', boundentitylogicalname: 'account', bindingtype: 1, isfunction: false, isprivate: false, statecode: 0 }];
  const automation = (p) => {
    const byId = (rows, ...columns) => rows.filter((r) => columns.some((c) => r[c] && p.includes(`${c} eq ${r[c]}`)));
    if (p.startsWith('pluginassemblies')) return p.includes('$filter') ? byId(assemblies, 'pluginassemblyid') : assemblies;
    if (p.startsWith('plugintypes')) return byId(types, 'plugintypeid', '_pluginassemblyid_value');
    if (p.startsWith('sdkmessageprocessingsteps?')) return p.includes('primaryobjecttypecode eq') ? steps.filter((x) => p.includes(`primaryobjecttypecode eq '${x.sdkmessagefilterid.primaryobjecttypecode}'`)) : byId(steps, '_plugintypeid_value');
    if (p.startsWith('sdkmessageprocessingstepimages')) return byId(images, '_sdkmessageprocessingstepid_value');
    if (p.startsWith('workflows')) return p.includes('category eq 5') ? flows : processes;
    if (p.startsWith('systemforms')) return [{ formid: g(3900), name: 'Account main form', type: 2, formxml, formactivationstate: 1 }];
    if (p.startsWith('customapis?')) return customApis;
    return undefined;
  };
  const nav = (table, column, target, name) => ({ SchemaName: name, ReferencedEntity: target, ReferencedAttribute: `${target}id`, ReferencingEntity: table, ReferencingAttribute: column, ReferencingEntityNavigationPropertyName: column });
  // The record form that the side panel tools read: [column, label, section, visible, locked, unsaved, hidden or locked in the design].
  const fields = [['name', 'Account Name', 'details', 1, 0, 1], ['accountnumber', 'Account Number', 'details', 1, 1, 0, 1], ['industrycode', 'Industry', 'details', 1, 0, 0], ['creditonhold', 'Credit Hold', 'billing', 1, 1, 0], ['revenue', 'Annual Revenue', 'billing', 1, 0, 1], ['description', 'Description', 'billing', 0, 0, 0], ['numberofemployees', 'Number of Employees', 'details', 0, 0, 0, 1]];
  const sections = [['details', 'Account details'], ['billing', 'Billing']];
  const openForm = {
    map: {
      entity: { name: 'account', id: g(1) }, form: { id: g(3900), name: 'Account', formType: 2 },
      attributes: fields.map(([name, , , , , dirty]) => ({ name, isDirty: !!dirty, requiredLevel: name === 'name' ? 'required' : 'none' })),
      controls: fields.map(([name, label, section, visible, locked]) => ({ name, label, visible: !!visible, disabled: !!locked, attribute: name, section, tab: 'summary' })),
      tabs: [{ name: 'summary', label: 'Summary', visible: true, sections: sections.map(([name, label]) => ({ name, label, visible: true })) }],
    },
    xml: `<form><tabs><tab name="summary" id="{${g(1)}}" visible="true"><labels><label description="Summary" languagecode="1033" /></labels><columns><column width="100%"><sections>${sections.map(([name, label]) => `<section name="${name}" id="{${g(2)}}" visible="true"><labels><label description="${label}" languagecode="1033" /></labels><rows>${fields.filter((f) => f[2] === name).map(([n, l, , v, d, , design]) => `<row><cell id="{${g(3)}}"${design && !v ? ' visible="false"' : ''}><labels><label description="${l}" languagecode="1033" /></labels><control id="${n}" datafieldname="${n}"${design && d ? ' disabled="true"' : ''} /></cell></row>`).join('')}</rows></section>`).join('')}</sections></column></columns></tab></tabs></form>`,
  };
  const toggles = { hasForm: true, blur: false, highlight: true, collapse: false, logicalNames: false, godMode: false };
  const onPage = (op) => ({
    getFormMap: openForm.map, tweaks: toggles,
    getCommandBar: { formType: 2, entityName: 'account', values: { statecode: 0, creditonhold: false }, buttons: ['Save', 'Deactivate'].map((n) => ({ id: `account|NoRelationship|Form|Mscrm.Form.account.${n}`, label: n, shown: true, disabled: false })) },
  })[op];
  const answer = (request) => {
    const p = decodeURIComponent(request.url).split(/\/api\/data\/v[\d.]+\//)[1] ?? '';
    const cast = p.match(/Microsoft\.Dynamics\.CRM\.(\w+)/)?.[1];
    const isUat = request.url.startsWith(uat.url);
    const named = p.match(/mspp_([a-z]+)/)?.[1];
    const portalTable = portal[named] ? named : named?.replace(/s$/, '');
    if (portalTable && portal[portalTable]) {
      const full = `mspp_${portalTable}`;
      if (p.startsWith('EntityDefinitions(')) return { value: cast ? [] : p.includes('/ManyToOneRelationships') ? (portalTable === 'weblink' ? [nav(full, 'mspp_weblinksetid', 'mspp_weblinkset', 'mspp_weblinkset_weblink')] : []) : p.includes('/Attributes') ? portalAttributes(portalTable) : [] };
      const rows = portalRows[portalTable];
      return p.startsWith(`${full}s(`) ? rows.find((r) => p.includes(r[`${full}id`])) : { value: rows };
    }
    if (twoEnvs) {
      if (p.startsWith('WhoAmI')) return { UserId: g(400), BusinessUnitId: g(600), OrganizationId: g(isUat ? 910 : 900) };
      if (p.startsWith('organizations')) return { value: [{ languagecode: 1033, name: isUat ? 'Contoso UAT' : 'Contoso DEV' }] };
      if (p.startsWith('RetrieveVersion')) return { Version: '9.2.26121.00170' };
      const table = Object.keys(migrated).find((t) => p.startsWith(`EntityDefinitions(LogicalName='${t}')/Attributes`));
      if (table) return { value: cast === 'LookupAttributeMetadata' ? migrated[table].filter((a) => a.Targets).map((a) => ({ LogicalName: a.LogicalName, Targets: a.Targets })) : cast ? [] : migrated[table] };
    }
    if (toolId === 'plugin-registration' || toolId === 'table-automation') {
      const rows = automation(p);
      if (rows) return { value: rows };
      if (p.includes('/OneToManyRelationships')) return { value: [nav('contact', 'parentcustomerid', 'account', 'contact_customer_accounts'), nav('new_project', 'new_customer', 'account', 'new_account_project'), nav('new_permit', 'new_account', 'account', 'new_account_permit')] };
    }
    if (p.startsWith('RetrieveEntityRibbon')) return { CompressedEntityXml: ribbonZip };
    if (/^systemusers\([^)]*\)\/Microsoft\.Dynamics\.CRM\.RetrieveUserPrivileges/.test(p)) return { RolePrivileges: ['Read', 'Write', 'Create', 'AppendTo'].map((v, i) => ({ PrivilegeId: g(950 + i), PrivilegeName: `prv${v}Account`, Depth: 'Global', BusinessUnitId: g(600) })) };
    if (p.startsWith('systemforms(')) return { formxml: openForm.xml };
    const single = p.match(/^EntityDefinitions\([^)]*\)\/Attributes\(LogicalName='(\w+)'\)/)?.[1];
    if (single) return { ...attributes.find((a) => a.LogicalName === single), Description: L('The business sector this customer works in.'), SourceType: 0, DefaultFormValue: -1, IsAuditEnabled: { Value: true }, IsSecured: false, IsCustomAttribute: false, IsManaged: true, IsCustomizable: { Value: true }, IsValidForAdvancedFind: { Value: true }, IntroducedVersion: '5.0.0.0' };
    if (p.startsWith('WhoAmI')) return { UserId: g(400), BusinessUnitId: g(600), OrganizationId: g(900) };
    if (p.startsWith('EntityDefinitions?')) return { value: entities };
    if (p.startsWith('EntityDefinitions(')) {
      if (cast) return { value: casts[cast] ?? [] };
      if (p.includes('/ManyToOneRelationships')) return { value: [nav('account', 'primarycontactid', 'contact', 'account_primary_contact'), nav('account', 'ownerid', 'systemuser', 'user_accounts'), nav('account', 'ownerid', 'team', 'team_accounts')] };
      const companion = (of, name) => ({ ...at(name, '', 'String'), AttributeOf: of });
      if (p.includes('/Attributes')) return { value: toolId === 'column-metadata' ? [...attributes, companion('ownerid', 'owneridname'), companion('ownerid', 'owneridyominame'), companion('primarycontactid', 'primarycontactidname'), companion('industrycode', 'industrycodename')] : attributes };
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
  const context = { tabId: 1, url: `${url}/main.aspx`, origin: url, isCrmPage: true, hasXrm: true, pageType: 'entityrecord', entityName: 'account', recordId: g(1), userId: g(400) };
  const ok = (data) => ({ ok: true, data });
  const api = {
    storage: { local: area({ 'ppsc.environments': twoEnvs ? [env, uat] : [env], 'ppsc.activeEnvironmentId': url }), session: area({}), onChanged: { addListener: (l) => listeners.push(l), removeListener() {} } },
    tabs: { async query() { return []; }, async create() {}, async getCurrent() { return { id: 1 }; }, onUpdated: event, onActivated: event, onRemoved: event },
    windows: { async getCurrent() { return { id: 1 }; } }, permissions: { async contains() { return true; } }, commands: { async getAll() { return []; } }, identity: { getRedirectURL: () => '' },
    runtime: {
      id: 'sample', getURL: (p) => `/${p}`, getManifest: () => ({ version: '0' }), onMessage: event,
      async sendMessage(m) {
        if (m.type === 'dv.fetch') return ok({ status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(answer(m.request)), durationMs: 84, via: 'tab-proxy' });
        if (m.type === 'page.context') return ok(context);
        if (m.type === 'rail.state') return ok({ hasForm: true, userName: 'Alex Morgan', orgName: 'contoso', version: '9.2.26121', entityName: 'account', recordId: g(1), dirty: fields.filter((f) => f[5]).map(([name, label]) => ({ name, label, control: name })) });
        if (m.type === 'page.exec' && onPage(m.op)) return ok(onPage(m.op));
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
  window.$pick = (label, value) => { const e = $vis('select').find((x) => (x.getAttribute('aria-label') ?? x.labels?.[0]?.textContent ?? x.parentElement.textContent).startsWith(label)); const o = [...(e?.options ?? [])].find((x) => x.text.includes(value)); if (!o) throw new Error('No option ' + value + ' in ' + label); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(e, o.value); e.dispatchEvent(new Event('change', { bubbles: true })); };
  window.$row = (t) => $vis('tr').find((r) => r.innerText.includes(t));
  window.$box = (e) => { const r = [].concat(e).map((x) => { if (!x) throw new Error('Marker target missing'); return x.getBoundingClientRect(); }); const x = Math.min(...r.map((b) => b.left)), y = Math.min(...r.map((b) => b.top)); return { x, y, w: Math.max(...r.map((b) => b.right)) - x, h: Math.max(...r.map((b) => b.bottom)) - y }; };`;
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
const SQL = 'SELECT name, address1_city, revenue, numberofemployees, primarycontactid\nFROM account\nWHERE revenue > 1000000\nORDER BY revenue DESC';

/** `points[].at` is a page expression for the element (or list of elements) the numbered marker belongs to. */
const scenes = [
  {
    file: '01-console', title: 'Everything Power Platform. Built for everyone. Right inside your browser.',
    points: [
      { t: 'Find any tool fast', d: 'Search or browse by category. Each tool opens in its own tab.', at: `$vis('input[placeholder="Find a tool"]')[0]` },
      { t: 'Know where you are', d: 'The environment name, type and colour are always in view.', at: `$vis('select[aria-label="Active environment"]')[0]` },
      { t: 'Built for daily work', d: 'Records, metadata, security, solutions, plug-ins and Power Pages.', at: `$vis('main button, section button').find((b) => b.innerText.includes('Impersonation Manager'))` },
    ],
    run: async () => { await open('console.html', APP.w, APP.h); await has('Impersonation Manager'); },
  },
  {
    file: '11-record-workbench', title: 'Inspect and edit every column of a record',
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
    file: '12-impersonation', title: 'Test what another user can see',
    points: [
      { t: 'Search users', d: 'Find a person by name, email or ID and check their status.', at: `$vis('input').find((i) => i.placeholder.startsWith('Name, email'))` },
      { t: 'Check before you switch', d: 'Review the business unit, security roles and teams first.', at: `$vis('body *').find((e) => e.childElementCount === 0 && e.textContent.includes('Salesperson'))`, right: true },
      { t: 'Uses the Dataverse privilege', d: 'Needs “Act on Behalf of Another User”. PPSC verifies the switch.', at: `$btn('Activate impersonation')` },
    ],
    run: async () => { await tool('impersonation'); await has('Sam Rivera'); await js(`($row('Sam Rivera') ?? $vis('button').find((b) => b.innerText.includes('Sam Rivera'))).click()`); await has('Salesperson'); await js(`$btn('Activate impersonation').scrollIntoView({ block: 'end' })`); },
  },
  {
    file: '07-document-templates', title: 'Move Word and Excel templates between environments',
    points: [
      { t: 'Everything in one list', d: 'Organization and personal templates, with table and status.', at: `$row('Account Summary')` },
      { t: 'Back up in one click', d: 'Download the selected templates together as a ZIP file.', at: `$btn('Download ZIP')` },
      { t: 'Copy without breaking', d: 'The table code inside Word files is corrected for the target.', at: `$btn('Copy to environment')`, right: true },
    ],
    run: async () => { await tool('document-templates'); await has('Inspection Report'); await js(`['Inspection Report','Permit Certificate','Work Order'].forEach((t) => $row(t).querySelector('input').click())`); await sleep(200); },
  },
  {
    file: '08-table-icons', zoom: 0.88, title: 'Give your custom tables clear icons',
    points: [
      { t: 'Pick from the gallery', d: '60 ready-made icons. Search by name and check the preview.', at: `$btn('clipboard')` },
      { t: 'Or bring your own', d: 'Upload an SVG file or reuse an existing web resource.', at: `$btn('Upload SVG')` },
      { t: 'Assign and publish', d: 'PPSC creates the web resource, checks the table and publishes.', at: `$btn('Assign')` },
    ],
    run: async () => { await tool('table-icons', {}, 0.88); await has('new_workorder'); await js(`$row('new_workorder').querySelector('input').click()`); await sleep(150); await click('Choose icon'); await click('clipboard'); },
  },
  {
    file: '10-modern-theme', zoom: 0.88, title: 'Design a modern theme and preview it live',
    points: [
      { t: 'Start from your colour', d: 'Set the base colour, font, logo and app header.', at: `(() => { const c = $vis('input[type=color]')[0]; let e = c; while (e.getBoundingClientRect().width < 150) e = e.parentElement; return [e, c.labels?.[0] ?? c]; })()`, right: true },
      { t: 'Preview as you edit', d: 'See an approximate header, form and full colour palette.', at: `$vis('body *').find((e) => e.childElementCount === 0 && e.textContent.startsWith('Preview (approximate'))` },
      { t: 'Apply where you want', d: 'Use it for the whole environment or only one app.', at: `$vis('select').find((e) => e.innerText.includes('Whole environment'))` },
    ],
    run: async () => { await tool('modern-theme', {}, 0.88); await has('new_/themes/contoso_green.xml'); await click('open'); await until(`document.body.innerText.includes('Editing new_/themes')`, 'theme opened'); },
  },
  {
    file: '09-power-pages-code-studio', title: 'Edit Power Pages code in a real code editor',
    points: [
      { t: 'All site code in one place', d: 'Templates, pages, files, snippets, scripts and site settings.', at: `$vis('select[aria-label="Component type"]')[0]`, right: true },
      { t: 'Find and open', d: 'Search the list, or add a new item to the website.', at: `$vis('button').find((b) => b.textContent.startsWith('Permit List')).parentElement`, right: true },
      { t: 'Write Liquid with help', d: 'Highlighting and IntelliSense for Liquid, FetchXML and your site.', at: `$vis('.monaco-editor')[0]`, right: true },
    ],
    run: async () => { await tool('portal-editor'); await has('Permit List'); await js(`$vis('button').find((b) => b.textContent.startsWith('Permit List')).click()`); await until(`$vis('.monaco-editor .view-line').length > 10`, 'template editor'); await js(`$vis('button').find((b) => b.textContent.startsWith('Permit List')).scrollIntoView({ block: 'center' })`); await sleep(800); },
  },
  {
    file: '05-power-pages-site-transfer', zoom: 0.8, title: 'Move a Power Pages site between environments',
    points: [
      { t: 'Choose what to move', d: 'Tick tables by group. Each one shows its record count.', at: `$vis('[data-testid="table-list"]')[0]` },
      { t: 'Review every record', d: 'Filter by date or name and untick what should stay behind.', at: `$vis('[data-testid="record-list"]')[0]`, right: true },
      { t: 'Move with the same ids', d: 'Known problems are shown first. Nothing in the target is deleted.', at: `$btn('Move ~')` },
    ],
    run: async () => {
      await tool('portal-mover', {}, 0.8); await has('Saved environment');
      await js(`$pick('Source environment', 'Current')`); await js(`$pick('Target environment', 'Contoso UAT')`);
      await until(`!$btn('Continue').disabled`, 'both connections'); await click('Continue'); await has('Web templates');
      await until(`!$vis('[data-testid="table-list"] .animate-spin').length`, 'record counts');
      await js(`$vis('[data-testid="table-list"] button').find((b) => b.textContent === 'Web templates').click()`); await has('Permit Card');
    },
  },
  {
    file: '02-plugin-registration-manager', zoom: 0.9, title: 'Register and manage plug-ins in the browser',
    points: [
      { t: 'Register or update a DLL', d: 'Its plug-in classes are read on your computer first.', at: `$btn('Register assembly')`, right: true },
      { t: 'See what runs and when', d: 'Message, table, stage, order, filtering columns and images.', at: `$vis('section[aria-label="Contoso.Core.Plugins.AccountValidation"]')[0]` },
      { t: 'Manage every step', d: 'Add, edit, copy, enable, disable or unregister it.', at: `['Add image', 'Unregister step'].map((t) => $vis('button[aria-label="' + t + '"]')[0])`, right: true },
    ],
    run: async () => { await tool('plugin-registration', {}, 0.9); await has('Contoso.Core.Plugins'); await js(`$vis('button').find((b) => b.innerText.startsWith('Contoso.Core.Plugins')).click()`); await has('AccountValidation'); },
  },
  {
    file: '06-data-migrator', zoom: 0.9, title: 'Migrate records and keep their relationships',
    points: [
      { t: 'Eleven guided steps', d: 'From connections and columns to a dry run and a full report.', at: `$vis('nav[aria-label="Migration steps"]')[0]` },
      { t: 'Direct or through JSON', d: 'Copy between environments, or export a file and import it later.', at: `$vis('body *').findLast((e) => e.childElementCount === 0 && e.textContent === 'Direct migration').parentElement` },
      { t: 'Lookups that still match', d: 'Match by ID, name, column or alternate key, for each lookup.', at: `$row('new_sitecontact').closest('table')`, right: true },
    ],
    run: async () => {
      await tool('data-migrator', {}, 0.9); await has('Source & target');
      await js(`$pick('Saved environment', 'Contoso UAT')`); await until(`$vis('body *').filter((e) => e.textContent === 'Connected').length >= 2`, 'both connections');
      await click('3Tables'); await has('new_project');
      for (const t of ['account', 'contact', 'new_project']) { await js(`$vis('label').find((l) => l.querySelector('code')?.textContent === '${t}').querySelector('input').click()`); await sleep(150); }
      await click('Add (3)'); await has('Migration plan (3)');
      await click('6Lookup mapping'); await js(`$vis('button').find((b) => b.textContent.startsWith('3.')).click()`); await has('new_sitecontact');
    },
  },
  {
    file: '04-table-dependency-explorer', zoom: 0.8, title: 'See everything that runs on a table',
    points: [
      { t: 'Every kind of automation', d: 'Plug-ins, processes, flows, form scripts and Custom APIs.', at: `['All 18', 'Relationship'].map((t) => $vis('button').findLast((b) => b.textContent.trim() === t))` },
      { t: 'All in one list', d: 'Search, open, copy or export what acts on the table.', at: `$row('SendAccountToErp')` },
      { t: 'Follow the dependencies', d: 'Trace a column, or see how the components connect in a graph.', at: `['Field dependencies', 'Graph'].map($btn)`, right: true },
    ],
    run: async () => { await tool('table-automation', { entity: 'account' }, 0.8); await click('Explore'); await has('Loaded sources:'); await click('Load all remaining'); await has('SendAccountToErp'); await sleep(500); },
  },
  {
    file: '16-command-bar-inspector', zoom: 0.8, title: 'Find out why a button is missing',
    points: [
      { t: 'Compare with the page', d: 'See which buttons show on the open form and which do not.', at: `[...$vis('[role=tablist]').at(-1).querySelectorAll('[role=tab]')]` },
      { t: 'Get the reason', d: 'Form state, privileges and column values are checked for you.', at: `$vis('button[aria-expanded]').find((b) => b.innerText.includes('Approve Credit'))` },
      { t: 'Know where to look', d: 'Scripts are named with function and library, never guessed.', at: `$vis('button[aria-expanded]').find((b) => b.innerText.includes('Create Project'))` },
    ],
    run: async () => { await tool('command-bar', { entity: 'account' }, 0.8); await has('Mscrm.'); await js(`$vis('[role=tab]').find((b) => b.textContent.startsWith('Not shown')).click()`); await has('Approve Credit'); await js(`$vis('button[aria-expanded]').find((b) => b.innerText.includes('Approve Credit')).click()`); await sleep(200); },
  },
  {
    file: '17-column-metadata', zoom: 0.8, title: 'Know everything about a column',
    points: [
      { t: 'Only what matters', d: 'Hide the companion columns that Dataverse adds by itself.', at: `[$vis('label').find((l) => l.textContent.includes('Logical columns only')), $vis('[role=status]').find((e) => e.textContent.includes('hidden'))]`, right: true },
      { t: 'All facts in one place', d: 'Type, limits, security, auditing, origin and choices.', at: `['General', 'What it allows'].map((t) => $vis('section[aria-label="' + t + '"]')[0])` },
      { t: 'Copy or export', d: 'One section, the whole column, or the full list as CSV.', at: `$btn('Copy all')`, right: true },
    ],
    run: async () => { await tool('column-metadata', { entity: 'account', column: 'industrycode' }, 0.8); await has('Consulting'); },
  },
  {
    file: '18-compare-records', title: 'Compare two records side by side',
    points: [
      { t: 'Pick two records', d: 'Search by name or paste an ID. Users can be compared as well.', at: `$vis('label').filter((l) => /^Record [AB]/.test(l.textContent)).map((l) => l.parentElement)` },
      { t: 'See only differences', d: 'Or show every column and search in names and values.', at: `$vis('label').find((l) => l.textContent.includes('Only differences'))` },
      { t: 'Values side by side', d: 'Formatted values, with money and lookups in readable form.', at: `$row('revenue') ?? $row('Annual Revenue')`, right: true },
    ],
    run: async () => {
      await tool('compare', { entity: 'account', id: RECORD }); await has('Record B');
      await js(`(() => { const l = $vis('label').find((x) => x.textContent.startsWith('Record B')); const e = document.getElementById(l.htmlFor) ?? l.querySelector('input') ?? l.parentElement.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(`${RECORD.slice(0, -1)}2`)}); e.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await sleep(200); await js(`$vis('button').find((b) => b.textContent.trim() === 'Compare' && b.getAttribute('role') !== 'tab' && b.querySelector('svg') && !b.closest('nav,aside')).click()`); await has('different');
    },
  },
];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const LOGO = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><rect width="100" height="100" rx="20" fill="#1c1c1f"/><g fill="none" stroke-width="15" stroke-linecap="round" stroke-linejoin="round"><path d="M26 30 48 50 26 70" stroke="#ededed"/><path d="M56 70h20" stroke="#4f9bf5"/></g></svg>';
const CSS = `*{box-sizing:border-box;margin:0}body{background:#d9e7fb;color:#12151b;font-family:"Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;overflow:hidden;position:relative}
h1{font-weight:650;letter-spacing:-.015em}.brand{white-space:nowrap;display:flex;align-items:center;gap:10px;font-size:15px;font-weight:600}.brand svg{width:30px;height:30px}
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol === 'http:') (${sample})(${JSON.stringify(zipOf('RibbonXml.xml', ribbonXml))})` });
  const shots = {};
  for (const s of scenes.filter((x) => !only.length || only.some((o) => x.file.startsWith(o)))) {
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
      await page(1280, 800, `<div style="position:absolute;left:40px;right:40px;top:24px;display:flex;justify-content:space-between;align-items:center"><h1 style="font-size:${s.title.length > 60 ? 27 : 34}px;line-height:42px;white-space:nowrap">${esc(s.title)}</h1>${BRAND}</div>
        <div style="position:absolute;left:40px;right:40px;top:88px;display:grid;grid-template-columns:repeat(3,1fr);gap:32px">${s.points.map(point).join('')}</div>
        <div class="shot" style="left:40px;top:190px;width:${APP.w}px;height:${APP.h}px;border-radius:10px 10px 0 0"><img src="data:image/png;base64,${shots[s.file]}">${marks.map(mark).join('')}</div>`);
      save(s.file, await capture());
    } catch (e) { throw new Error(`${s.file}: ${e.message}`); }
  }

  const want = (name) => !only.length || only.some((o) => name.startsWith(o));
  const P = { w: 400, h: 700 };
  const side = (title, points) => `<div style="position:absolute;left:40px;top:50px;width:350px;height:700px;display:flex;flex-direction:column">${BRAND}
      <h1 style="font-size:38px;line-height:46px;margin:56px 0 36px">${esc(title)}</h1><div style="display:grid;gap:26px">${points.map(point).join('')}</div></div>`;
  const pop = (img, left, w = P.w) => `<div class="shot" style="left:${left}px;top:50px;width:${w}px;height:${P.h}px;border-radius:10px"><img src="data:image/png;base64,${img}"></div>`;
  if (want('13-panel')) {
    // Side panel (the popup shows the same): the main view next to one of its quick tools.
    await open('sidepanel.html', P.w, P.h);
    await has('Alex Morgan');
    const popup = await capture();
    await click('All IDs');
    await sleep(500);
    const panel = await capture();
    await page(1280, 800, `${side('Quick actions on the record you have open', [
      { t: 'Context first', d: 'Environment, signed-in user and current record at a glance.' },
      { t: 'The right tools first', d: 'Tools for this record, then your favourites. Or filter by name.' },
      { t: 'Copy what you need', d: 'Record ID, table names and URLs without leaving the page.' }])}${pop(popup, 420)}${pop(panel, 840)}`);
    save('13-panel', await capture());
  }
  if (want('14-rail')) {
    // The real rail (content.js) on a neutral sample form.
    const F = { w: 820, h: 700 };
    await open('popup.html?detached=1', F.w, F.h);
    const box = (label, value, unsaved) => `<div style="padding:9px 0"><div style="font-size:13px;color:#555;margin-bottom:5px">${label}</div><div style="height:34px;line-height:34px;padding:0 10px;border-radius:4px;background:${unsaved ? 'rgba(245,158,11,.14)' : '#f3f4f6'};${unsaved ? 'outline:2px solid #d97706;outline-offset:-1px' : ''}">${value}</div></div>`;
    const card = (title, rows) => `<section style="background:#fff;border:1px solid #e1e4e8;border-radius:8px;padding:16px 18px"><h2 style="font-size:16px;font-weight:600;margin:0 0 6px">${title}</h2>${rows.join('')}</section>`;
    const form = `<div style="height:700px;width:820px;background:#f7f8fa;color:#1b1f24;font:14px 'Segoe UI',system-ui,sans-serif;padding:26px 28px;box-sizing:border-box"><div style="font-size:13px;color:#555">Account</div><h1 style="font-size:24px;font-weight:600;margin:2px 0 20px">Fabrikam Construction</h1><div style="display:grid;grid-template-columns:350px;gap:16px">${card('Account details', [box('Account Name', 'Fabrikam Construction', true), box('Account Number', 'ACC-1041'), box('Industry', 'Construction')])}${card('Billing', [box('Annual Revenue', '$8,400,000.00', true), box('City', 'Seattle')])}</div></div>`;
    await js(`(async () => {
      document.documentElement.style.cssText = 'background:#f7f8fa;height:auto'; document.body.style.cssText = 'margin:0;background:#f7f8fa;width:820px'; document.body.innerHTML = ${JSON.stringify(form)};
      const e = (await chrome.storage.local.get(['ppsc.environments']))['ppsc.environments'][0];
      await chrome.storage.local.set({ 'ppsc.environments': [{ ...e, id: location.origin, url: location.origin }] });
      const attach = Element.prototype.attachShadow; Element.prototype.attachShadow = function () { return attach.call(this, { mode: 'open' }); };
      await new Promise((r) => { const s = document.createElement('script'); s.src = '/content.js'; s.onload = r; document.body.append(s); });
    })()`);
    await until(`!!document.getElementById('ppsc-rail')?.shadowRoot?.querySelector('.count')`, 'rail');
    await js(`document.getElementById('ppsc-rail').shadowRoot.querySelector('[data-key=toggles]').click()`);
    await sleep(500);
    const rail = await capture();
    await page(1280, 800, `${side('Your tools, right next to the form', [
      { t: 'Always know where you are', d: 'The rail shows the environment type in its own colour.' },
      { t: 'See what is not saved', d: 'It counts unsaved fields. Select one to jump to it.' },
      { t: 'Switch things on and off', d: 'Blur values, highlight unsaved fields, show logical names and more.' }])}${pop(rail, 420, F.w)}`);
    save('14-rail', await capture());
  }
  if (want('15-find-on-form')) {
    await open('sidepanel.html', P.w, P.h);
    await has('Alex Morgan');
    await click('Find on Form');
    await has('Credit Hold');
    await sleep(600);
    const all = await capture();
    await click('Hidden');
    await sleep(300);
    const hidden = await capture();
    await page(1280, 800, `${side('Learn why a field is hidden or locked', [
      { t: 'Find any field', d: 'Search by label or column name and jump straight to it.' },
      { t: 'Design or script?', d: 'PPSC compares the open form with its published design.' },
      { t: 'Show it for a moment', d: 'Reveal a hidden field in this tab only. Nothing is saved.' }])}${pop(all, 420)}${pop(hidden, 840)}`);
    save('15-find-on-form', await capture());
  }
  if (shots['01-console'] && want('promo')) {

    await page(440, 280, `<div style="height:280px;padding:36px 32px;display:flex;flex-direction:column;justify-content:space-between"><div style="width:76px">${LOGO}</div><div><h1 style="font-size:31px;line-height:36px">Power Platform<br>Super Console</h1><p style="font-size:17px;margin-top:8px;color:#36404f">The Dataverse toolkit for your browser</p></div></div>`);
    save('promo-small-440x280', await capture());
    await page(1400, 560, `<div style="position:absolute;left:72px;top:0;width:470px;height:560px;display:flex;flex-direction:column;justify-content:center"><div style="width:92px">${LOGO}</div><h1 style="font-size:50px;line-height:56px;margin:32px 0 16px">Power Platform Super Console</h1><p style="font-size:22px;line-height:31px;color:#36404f">Everything Dataverse and Dynamics 365 developers and admins need, in one place</p></div>
      <div class="shot" style="left:600px;top:64px;width:${APP.w}px;height:${APP.h}px;border-radius:10px"><img src="data:image/png;base64,${shots['01-console']}"></div>`);
    save('promo-large-1400x560', await capture());
    await page(300, 300, `<style>body{background:transparent}</style><div style="width:300px;height:300px">${LOGO}</div>`);
    await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    save('logo-300x300', await capture());
  }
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
