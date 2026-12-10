import { describe, expect, it } from 'vitest';
import { MockTransport, json, makeClient, makeEnv } from './helpers';
import { buildFetchXml, emptyFilter, emptyModel, formatXml, parseFetchXml, validateModel, validateXml, type FxModel } from '../src/shared/services/fetchxml/FetchXmlModel';
import { FetchXmlQueryService, SavedFetchQueries, flattenRow, prepareFetch, rowsToRecords } from '../src/shared/services/fetchxml/FetchXmlQueryService';
import { MetadataService } from '../src/shared/services/MetadataService';

const ENT = { MetadataId: 'e1', LogicalName: 'account', EntitySetName: 'accounts', PrimaryIdAttribute: 'accountid', PrimaryNameAttribute: 'name', ObjectTypeCode: 1 };

describe('FetchXML model', () => {
  const m: FxModel = {
    ...emptyModel('account'), distinct: true, noLock: true, returnTotal: true, count: 50,
    attributes: [{ name: 'name' }, { name: 'revenue', alias: 'rev' }],
    orders: [{ attribute: 'name', descending: true }],
    filter: { type: 'and', conditions: [{ attribute: 'statecode', operator: 'eq', value: '0' }, { attribute: 'createdon', operator: 'last-x-days', value: '30' }, { attribute: 'industrycode', operator: 'in', values: ['1', '2'] }, { attribute: 'name', operator: 'not-null' }],
      filters: [{ type: 'or', conditions: [{ attribute: 'name', operator: 'like', value: 'A&B%' }, { attribute: 'name', operator: 'not-like', value: 'x' }], filters: [] }] },
    links: [{ name: 'contact', from: 'parentcustomerid', to: 'accountid', alias: 'c', linkType: 'outer', allAttributes: false, attributes: [{ name: 'fullname' }], filter: { ...emptyFilter(), conditions: [{ attribute: 'statecode', operator: 'eq', value: '0' }] }, orders: [], links: [] }],
  };

  it('round-trips build → parse → build without loss', () => {
    const xml = buildFetchXml(m);
    const p = parseFetchXml(xml);
    expect(p.unsupported).toEqual([]);
    expect(buildFetchXml(p.model!)).toBe(xml);
    expect(xml).toContain('link-type="outer"');
    expect(xml).toContain('A&amp;B%');
    expect(xml).toContain('<value>1</value>');
  });

  it('never silently drops unsupported XML', () => {
    const p = parseFetchXml('<fetch version="1.0" latematerialize="true" foo="1"><entity name="account"><attribute name="name"/><weird/><filter><condition attribute="a" operator="eq" value="1" extra="x"/></filter></entity></fetch>');
    expect(p.unsupported.join('|')).toMatch(/fetch attribute "foo"/);
    expect(p.unsupported.join('|')).toMatch(/entity <weird>/);
    expect(p.unsupported.join('|')).toMatch(/condition attribute "extra"/);
  });

  it('reports malformed XML and wrong roots', () => {
    expect(parseFetchXml('<fetch><entity name="a"></fetch>').error).toBeTruthy();
    expect(parseFetchXml('<foo/>').error).toMatch(/Root element/);
    expect(parseFetchXml('<fetch/>').error).toMatch(/Missing <entity/);
  });

  it('builds aggregate and date-grouped queries and validates their rules', () => {
    const agg: FxModel = { ...emptyModel('opportunity'), aggregate: true, attributes: [{ name: 'estimatedvalue', alias: 'total', aggregate: 'sum' }, { name: 'createdon', alias: 'month', groupby: true, dategrouping: 'month' }] };
    const xml = buildFetchXml(agg);
    expect(xml).toContain('aggregate="true"');
    expect(xml).toContain('dategrouping="month"');
    expect(validateModel(agg)).toEqual([]);
    expect(validateModel({ ...agg, attributes: [{ name: 'a' }] }).some((i) => /aggregate function or groupby/.test(i.message))).toBe(true);
    expect(validateModel({ ...agg, top: 5 }).some((i) => /top/.test(i.message))).toBe(true);
    expect(validateModel({ ...agg, allAttributes: true }).some((i) => /all-attributes/.test(i.message))).toBe(true);
  });

  it('validates operators and values', () => {
    const bad = { ...emptyModel('account'), filter: { ...emptyFilter(), conditions: [{ attribute: 'name', operator: 'eq' }, { attribute: 'a', operator: 'in' }, { attribute: 'd', operator: 'last-x-days', value: 'abc' }, { attribute: 'x', operator: 'between', values: ['1'] }] } };
    expect(validateModel(bad).filter((i) => i.level === 'error')).toHaveLength(4);
    expect(validateModel({ ...emptyModel('') }).some((i) => /Choose a table/.test(i.message))).toBe(true);
    expect(validateXml('<fetch><entity name="a"><attribute name="x"/></entity></fetch>')).toEqual([]);
    expect(validateXml('nope')[0].level).toBe('error');
  });

  it('formats XML', () => {
    expect(formatXml('<fetch><entity name="a"><attribute name="x"/></entity></fetch>')).toBe('<fetch>\n  <entity name="a">\n    <attribute name="x" />\n  </entity>\n</fetch>');
    expect(() => formatXml('<a>')).toThrow();
  });
});

describe('FetchXML execution', () => {
  const xml = '<fetch top="3"><entity name="account"><attribute name="name"/></entity></fetch>';
  it('manages paging attributes and leaves top/aggregate alone', () => {
    const p = prepareFetch('<fetch count="9" page="4" paging-cookie="x"><entity name="account"/></fetch>', { page: 2, count: 10, cookie: '<cookie page="1"/>' });
    expect(p).toContain('page="2"');
    expect(p).toContain('count="10"');
    expect(p).toContain('paging-cookie=');
    expect(prepareFetch(xml, { page: 2, count: 10 })).not.toContain('page=');
    expect(prepareFetch('<fetch aggregate="true"><entity name="account"/></fetch>', { page: 1, count: 10 })).not.toContain('count=');
    expect(prepareFetch('<fetch><entity name="a"/></fetch>', { page: 1, count: 99999 })).toContain('count="5000"');
  });

  it('flattens lookups, formatted values and aliased link columns', () => {
    const r = flattenRow({ accountid: 'a1', name: 'X', '_primarycontactid_value': 'c1', '_primarycontactid_value@Microsoft.Dynamics.CRM.lookuplogicalname': 'contact', '_primarycontactid_value@OData.Community.Display.V1.FormattedValue': 'Jo', statecode: 0, 'statecode@OData.Community.Display.V1.FormattedValue': 'Active', 'c.fullname': 'Al', '@odata.etag': 'e' }, 'accountid');
    expect(r.id).toBe('a1');
    expect(r.cells.primarycontactid.lookup).toEqual({ id: 'c1', entity: 'contact', name: 'Jo' });
    expect(r.cells.statecode.text).toBe('Active');
    expect(r.cells['c.fullname'].text).toBe('Al');
    expect(r.cells['@odata.etag']).toBeUndefined();
    const rows = [r];
    expect(rowsToRecords(rows, ['primarycontactid', 'statecode'], 'json')[0]).toEqual({ primarycontactid: { id: 'c1', entity: 'contact', name: 'Jo' }, statecode: 0 });
    expect(rowsToRecords(rows, ['primarycontactid'], 'csv')[0]).toEqual({ primarycontactid: 'Jo', primarycontactid__id: 'c1', primarycontactid__entity: 'contact' });
  });

  it('retrieves all records across pages with the paging cookie, and reports truncation', async () => {
    MetadataService.clearCache();
    const pagesSeen: string[] = [];
    const t = new MockTransport((r) => {
      if (r.url.includes('EntityDefinitions')) return json({ value: [ENT] });
      const fx = new DOMParser().parseFromString(decodeURIComponent(r.url.split('fetchXml=')[1]), 'text/xml').documentElement;
      const page = Number(fx.getAttribute('page'));
      pagesSeen.push(`${page}:${fx.getAttribute('paging-cookie') ? 'cookie' : 'none'}`);
      const rows = Array.from({ length: 2 }, (_, i) => ({ accountid: `id${page}${i}`, name: `n${page}${i}` }));
      return json({ value: rows, '@Microsoft.Dynamics.CRM.morerecords': page < 3, '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': '<cookie pagenumber="2" pagingcookie="%253ccookie%253e" />', '@Microsoft.Dynamics.CRM.totalrecordcount': 6 });
    });
    const c = makeClient(makeEnv(), t);
    const q = '<fetch><entity name="account"><attribute name="name"/></entity></fetch>';
    const all = await FetchXmlQueryService.all(c, q, { pageSize: 2, maxRecords: 100 });
    expect(all.rows).toHaveLength(6);
    expect(all.pages).toBe(3);
    expect(all.truncated).toBe(false);
    expect(pagesSeen).toEqual(['1:none', '2:cookie', '3:cookie']);
    const cut = await FetchXmlQueryService.all(c, q, { pageSize: 2, maxRecords: 3 });
    expect(cut.rows).toHaveLength(3);
    expect(cut.truncated).toBe(true);
    const one = await FetchXmlQueryService.page(c, q, { page: 1, count: 2 });
    expect(one).toMatchObject({ more: true, totalCount: 6, entitySet: 'accounts' });
    expect(one.columns).toEqual(['accountid', 'name']);
  });

  it('refuses to send invalid FetchXML and surfaces server errors', async () => {
    MetadataService.clearCache();
    const t = new MockTransport(() => json({ value: [ENT] }));
    const c = makeClient(makeEnv(), t);
    await expect(FetchXmlQueryService.page(c, '<fetch><entity name="account"><filter><condition attribute="a" operator="eq"/></filter></entity></fetch>', { page: 1, count: 5 })).rejects.toThrow(/needs a value/);
    expect(t.calls).toHaveLength(0);
  });
});

describe('Saved queries', () => {
  it('saves, renames, duplicates, moves and deletes', async () => {
    const a = await SavedFetchQueries.save({ name: 'Active accounts', folder: 'Sales', xml: '<fetch/>' });
    await SavedFetchQueries.rename(a.id, 'Active');
    const d = await SavedFetchQueries.duplicate(a.id);
    await SavedFetchQueries.move(d!.id, 'Archive');
    let all = await SavedFetchQueries.list();
    expect(all.map((x) => [x.name, x.folder]).sort()).toEqual([['Active (copy)', 'Archive'], ['Active', 'Sales']]);
    await SavedFetchQueries.save({ id: a.id, name: 'Active', xml: '<fetch version="1.0"/>' });
    expect((await SavedFetchQueries.list()).find((x) => x.id === a.id)!.xml).toContain('1.0');
    await SavedFetchQueries.remove(a.id);
    all = await SavedFetchQueries.list();
    expect(all).toHaveLength(1);
  });
});
