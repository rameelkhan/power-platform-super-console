import { describe, expect, it } from 'vitest';
import { fetchXmlToSql } from '../src/shared/services/sql/fetchToSql';
import { convertQuery, type QueryFormat } from '../src/shared/services/sql/convert';
import { translateSql, type SelectPlan } from '../src/shared/services/sql/translator';
import { dataverseSchema, clearSqlSchemaCache } from '../src/shared/services/sql/schema';
import { MockTransport, json, makeClient, makeEnv } from './helpers';

const COLUMNS: Record<string, [string, string][]> = {
  account: [['accountid', 'Uniqueidentifier'], ['name', 'String'], ['accountnumber', 'String'], ['statecode', 'State'], ['revenue', 'Money'], ['createdon', 'DateTime'], ['ownerid', 'Owner'], ['primarycontactid', 'Lookup']],
  contact: [['contactid', 'Uniqueidentifier'], ['fullname', 'String'], ['parentcustomerid', 'Customer'], ['statecode', 'State']],
};
const SETS: Record<string, string> = { account: 'accounts', contact: 'contacts' };

function client() {
  const transport = new MockTransport((r) => {
    const path = decodeURIComponent(r.url.split('/api/data/v9.2/')[1]);
    if (path.startsWith('EntityDefinitions?')) {
      return json({ value: Object.keys(COLUMNS).map((n) => ({ LogicalName: n, EntitySetName: SETS[n], PrimaryIdAttribute: `${n}id`, PrimaryNameAttribute: COLUMNS[n][1][0] })) });
    }
    const m = path.match(/LogicalName='(\w+)'\)\/Attributes\?\$select=MetadataId/);
    if (m) return json({ value: COLUMNS[m[1]].map(([LogicalName, AttributeType]) => ({ LogicalName, AttributeType, IsValidForRead: true, IsValidForCreate: true, IsValidForUpdate: true })) });
    return json({ value: [] });
  });
  clearSqlSchemaCache();
  return { c: makeClient(makeEnv({ url: 'https://conv.crm.dynamics.com' }), transport), transport };
}

const flat = (s: string) => s.replace(/\n\s*/g, '');
const fetchOf = (body: string, attrs = '') => `<fetch${attrs}><entity name="account"><attribute name="name" />${body}</entity></fetch>`;
const where = (conditions: string) => fetchXmlToSql(fetchOf(`<filter>${conditions}</filter>`));
const cond = (attribute: string, operator: string, value?: string) => `<condition attribute="${attribute}" operator="${operator}"${value === undefined ? '' : ` value="${value}"`} />`;

describe('FetchXML → SQL', () => {
  it('writes columns, filters, order and TOP', () => {
    const r = fetchXmlToSql(fetchOf('<order attribute="name" descending="true" /><filter><condition attribute="statecode" operator="eq" value="0" /><filter type="or"><condition attribute="name" operator="like" value="%O\'Brien%" /><condition attribute="revenue" operator="between"><value>1</value><value>5</value></condition></filter></filter>', ' top="5"'));
    expect(r.output).toBe("SELECT TOP 5 name\nFROM account\nWHERE statecode = 0 AND (name LIKE '%O''Brien%' OR revenue BETWEEN 1 AND 5)\nORDER BY name DESC");
    expect(r.warnings).toEqual([]);
  });

  it('maps the text and date operators', () => {
    expect(where(cond('name', 'begins-with', 'A') + cond('name', 'not-end-with', 'z') + cond('createdon', 'on-or-before', '2026-03-31')).output)
      .toContain("WHERE name LIKE 'A%' AND name NOT LIKE '%z' AND createdon < '2026-04-01'");
  });

  it('keeps operators without a SQL word as FETCH_OP instead of dropping them', () => {
    const r = where(cond('createdon', 'last-x-days', '7') + cond('ownerid', 'eq-userid'));
    expect(r.output).toContain("FETCH_OP(createdon, 'last-x-days', 7) AND FETCH_OP(ownerid, 'eq-userid')");
    expect(r.warnings.join()).toContain('PPSC extension');
  });

  it('warns that <> may differ for empty values, and not when not-null is present', () => {
    expect(where(cond('name', 'ne', 'x')).warnings.join()).toContain('empty values');
    const both = where(cond('name', 'ne', 'x') + cond('name', 'not-null'));
    expect(both.output).toMatch(/WHERE name <> 'x'$/);
    expect(both.warnings).toEqual([]);
  });

  it.each([
    ['<link-entity name="contact" from="contactid" to="primarycontactid" link-type="exists" />', /link-type "exists"/],
    ['<filter><link-entity name="contact" from="contactid" to="primarycontactid" link-type="any" /></filter>', /link-entity/],
    ['<filter><condition attribute="name" operator="eq" valueof="accountnumber" /></filter>', /valueof/],
  ])('refuses %s rather than changing the meaning', (body, message) => {
    const r = fetchXmlToSql(fetchOf(body));
    expect(r.output).toBe('');
    expect(r.error).toMatch(message);
  });
});

describe('SQL → FetchXML → SQL round trip', () => {
  it.each([
    'SELECT name, accountnumber FROM account WHERE statecode = 0 ORDER BY createdon DESC',
    "SELECT TOP 3 name FROM account WHERE name <> 'a' AND (revenue > 5 OR accountnumber IS NULL)",
    "SELECT name FROM account WHERE statecode IN (0, 1) AND name NOT LIKE 'x%' AND createdon = '2026-01-01'",
    "SELECT DISTINCT name FROM account WHERE FETCH_OP(createdon, 'last-x-days', 7) AND FETCH_OP(ownerid, 'eq-userid')",
    "SELECT a.name, c.fullname AS who FROM account a LEFT JOIN contact c ON c.parentcustomerid = a.accountid AND c.statecode = 0 WHERE c.contactid IS NULL ORDER BY c.fullname, a.name",
    'SELECT account.name, contact.fullname FROM account JOIN contact ON account.primarycontactid = contact.contactid',
    'SELECT statecode, YEAR(createdon) AS y, COUNT(*) AS n, SUM(revenue) AS total FROM account GROUP BY statecode, YEAR(createdon) ORDER BY n DESC',
    'SELECT * FROM account',
  ])('is stable for %s', async (sql) => {
    const { c } = client();
    const first = (await translateSql(sql, dataverseSchema(c))) as SelectPlan;
    const back = fetchXmlToSql(first.fetchXml);
    expect(back.error).toBeUndefined();
    const second = (await translateSql(back.output, dataverseSchema(c))) as SelectPlan;
    expect(flat(second.fetchXml)).toBe(flat(first.fetchXml));
  });
});

describe('convertQuery', () => {
  const INPUT: Record<QueryFormat, string> = {
    sql: 'SELECT name FROM account WHERE statecode = 0',
    fetchxml: fetchOf('<filter><condition attribute="statecode" operator="eq" value="0" /></filter>'),
    odata: 'accounts?$select=name&$filter=statecode eq 0',
  };
  const EXPECTED: Record<QueryFormat, RegExp> = { sql: /FROM account\nWHERE statecode = 0/, fetchxml: /<condition attribute="statecode" operator="eq" value="0"/, odata: /^accounts\?\$select=name&\$filter=statecode eq 0/ };

  it.each([['sql', 'fetchxml'], ['sql', 'odata'], ['fetchxml', 'sql'], ['fetchxml', 'odata'], ['odata', 'sql'], ['odata', 'fetchxml']] as [QueryFormat, QueryFormat][])('converts %s → %s', async (from, to) => {
    const { c, transport } = client();
    const r = await convertQuery(c, from, to, INPUT[from]);
    expect(r.error).toBeUndefined();
    expect(r.output).toMatch(EXPECTED[to]);
    expect(r.fetchXml).toContain('<entity name="account">');
    expect(transport.calls.every((x) => x.method === 'GET')).toBe(true);
  });

  it('describes data changes without running or offering to run them', async () => {
    const { c, transport } = client();
    const sql = "UPDATE account SET accountnumber = '1' WHERE statecode = 0";
    const odata = await convertQuery(c, 'sql', 'odata', sql);
    expect(odata).toMatchObject({ notRunnable: true });
    expect(odata.output).toContain('PATCH https://conv');
    const fetch = await convertQuery(c, 'sql', 'fetchxml', sql);
    expect(fetch.notRunnable).toBe(true);
    expect(fetch.warnings.join()).toContain('only the query that finds');
    expect((await convertQuery(c, 'sql', 'fetchxml', "INSERT INTO account (name) VALUES ('x')")).error).toMatch(/no FetchXML/);
    expect(transport.calls.every((x) => x.method === 'GET')).toBe(true);
  });

  it('writes "older than" with Dataverse’s operator name both ways', async () => {
    const { c } = client();
    const odata = await convertQuery(c, 'sql', 'odata', "SELECT name FROM account WHERE FETCH_OP(createdon, 'olderthan-x-days', 30)");
    expect(odata.output).toContain('Microsoft.Dynamics.CRM.OlderThanXDays(');
    const back = await convertQuery(c, 'odata', 'fetchxml', odata.output);
    expect(back.output).toContain('operator="olderthan-x-days"');
  });
});
