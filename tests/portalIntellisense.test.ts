import { describe, expect, it } from 'vitest';
import { PORTAL_TYPINGS, currentFetchEntity, fetchXmlSuggestions, hoverFor, liquidSuggestions, webApiSuggestions, type PortalIntel } from '../src/shared/services/portal/PortalIntellisense';

const intel: PortalIntel = {
  async tables() { return [{ name: 'account', set: 'accounts', display: 'Account' }, { name: 'contact', set: 'contacts', display: 'Contact' }]; },
  async columns(t) {
    return t === 'account'
      ? [{ name: 'name', type: 'String' }, { name: 'primarycontactid', type: 'Lookup', lookup: true }]
      : t === 'contact' ? [{ name: 'fullname', type: 'String' }, { name: 'parentcustomerid', type: 'Lookup', lookup: true }] : [];
  },
  async names(kind) { return kind === 'snippet' ? ['Footer/Text', 'Header'] : kind === 'webtemplate' ? ['Layout', 'Nav'] : kind === 'sitesetting' ? ['Search/Enabled'] : []; },
};
const labels = (l: { label: string }[]) => l.map((x) => x.label);

describe('Liquid suggestions', () => {
  it('offers tags after {% and objects / filters in output', async () => {
    expect(labels(await liquidSuggestions('<div>{% fe', intel))).toContain('fetchxml');
    expect(labels(await liquidSuggestions('<div>{{ ', intel))).toEqual(expect.arrayContaining(['user', 'page', 'snippets']));
    expect(labels(await liquidSuggestions('{{ page.title | ', intel))).toEqual(expect.arrayContaining(['escape', 'default', 'date']));
    expect(labels(await liquidSuggestions('{{ user.', intel))).toEqual(expect.arrayContaining(['fullname', 'roles']));
  });

  it('is quiet in plain HTML', async () => {
    expect(await liquidSuggestions('<div class="a"> text ', intel)).toEqual([]);
  });

  it('suggests real record names inside snippets[], settings[] and include', async () => {
    expect(labels(await liquidSuggestions("{{ snippets['", intel))).toEqual(['Footer/Text', 'Header']);
    expect(labels(await liquidSuggestions("{{ settings['Se", intel))).toEqual(['Search/Enabled']);
    expect(labels(await liquidSuggestions("{% include '", intel))).toEqual(['Layout', 'Nav']);
  });

  it('knows the fetchxml block: tables, then the columns of the enclosing table', async () => {
    const open = "{% fetchxml q %}\n<fetch>\n  <entity name=\"";
    expect(labels(await liquidSuggestions(open, intel))).toEqual(['account', 'contact']);
    expect(labels(await liquidSuggestions(`${open}account">\n    <attribute name="`, intel))).toEqual(['name', 'primarycontactid']);
    const linked = `${open}account">\n  <link-entity name="contact" from="`;
    expect(labels(await liquidSuggestions(linked, intel))).toEqual(['fullname', 'parentcustomerid']);
    expect(labels(await liquidSuggestions(`${open}account">\n  <link-entity name="contact" from="contactid" to="`, intel))).toEqual(['name', 'primarycontactid']);
    expect(labels(await liquidSuggestions(`${open}account"><link-entity name="contact"><attribute name="`, intel))).toEqual(['fullname', 'parentcustomerid']);
    // after the block ends, Liquid is back
    expect(await liquidSuggestions(`${open}account"></entity></fetch>{% endfetchxml %}<p>`, intel)).toEqual([]);
  });

  it('tracks nesting', () => {
    expect(currentFetchEntity('<entity name="a"><link-entity name="b"><filter><condition attribute="x"')).toMatchObject({ entity: 'b', parent: 'a' });
    expect(currentFetchEntity('<entity name="a"><link-entity name="b"></link-entity><attr').entity).toBe('a');
  });

  it('explains Liquid words on hover', () => {
    expect(hoverFor('fetchxml')).toMatch(/FetchXML/);
    expect(hoverFor('nonsense')).toBeUndefined();
  });
});

describe('portal Web API suggestions', () => {
  it('lists entity sets after /_api/ and the table columns in $select / $filter', async () => {
    expect(labels(await webApiSuggestions("url: '/_api/", intel))).toEqual(['accounts', 'contacts']);
    expect(labels(await webApiSuggestions("url: '/_api/accounts?$select=name,", intel))).toEqual(['name', 'primarycontactid', '_primarycontactid_value']);
    expect(labels(await webApiSuggestions("`/_api/contacts?$filter=", intel))).toContain('fullname');
    expect(await webApiSuggestions("url: '/_api/nothing?$select=", intel)).toEqual([]);
    expect(await webApiSuggestions('var x = 1;', intel)).toEqual([]);
  });

  it('does nothing without environment knowledge', async () => {
    expect(await webApiSuggestions("'/_api/", undefined)).toEqual([]);
    expect(await fetchXmlSuggestions('<entity name="', undefined)).toEqual([]);
  });
});

describe('client API typings', () => {
  it('declare the portal helpers', () => {
    for (const w of ['webapi', 'safeAjax', 'shell', 'Page_Validators', 'Page_ClientValidate', 'ValidatorEnable', 'JQueryStatic']) expect(PORTAL_TYPINGS).toContain(w);
  });
});
