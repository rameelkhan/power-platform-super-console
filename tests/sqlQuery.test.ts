import { beforeEach, describe, expect, it } from 'vitest';
import { parseSql } from '../src/shared/services/sql/parser';
import { translateSql, type SelectPlan, type SqlPlan, type UpdatePlan, type DeletePlan, type InsertPlan, type MetadataPlan } from '../src/shared/services/sql/translator';
import type { SqlSchema, SqlTable } from '../src/shared/services/sql/schema';
import { dataverseSchema, clearSqlSchemaCache } from '../src/shared/services/sql/schema';
import { describeWebApi, previewDml, projectRow, queryRows, runDml, runSelect } from '../src/shared/services/sql/engine';
import { csvRecord, presentCell } from '../src/shared/services/sql/cells';
import { flattenRow } from '../src/shared/services/fetchxml/FetchXmlQueryService';
import { formatSql } from '../src/shared/services/sql/format';
import { completeSql } from '../src/shared/services/sql/completion';
import { validateXml, parseFetchXml, buildFetchXml } from '../src/shared/services/fetchxml/FetchXmlModel';
import type { EditorAttribute, EditorKind } from '../src/shared/services/recordEditor/types';
import type { EntityMetadataSummary } from '../src/shared/types/dataverse';
import { MockTransport, dvError, json, makeClient, makeContext, makeEnv } from './helpers';

const TYPE: Partial<Record<EditorKind, string>> = { text: 'String', integer: 'Integer', money: 'Money', datetime: 'DateTime', date: 'DateTime', boolean: 'Boolean', choice: 'Picklist', state: 'State', lookup: 'Lookup', customer: 'Customer', multichoice: 'Virtual', readonly: 'Uniqueidentifier' };

function attr(logicalName: string, valueKind: EditorKind, extra: Partial<EditorAttribute> = {}): EditorAttribute {
  return {
    logicalName, schemaName: logicalName, displayName: logicalName, attributeType: TYPE[valueKind] ?? 'String', typeName: TYPE[valueKind] ?? 'String',
    valueKind, kind: valueKind, editable: true, createEditable: true, requiredLevel: 'None', isSecured: false, isPrimaryId: false, isPrimaryName: false, isCustom: false, ...extra,
  };
}

const entity = (logicalName: string, set: string, pk: string, name: string): EntityMetadataSummary =>
  ({ MetadataId: logicalName, LogicalName: logicalName, EntitySetName: set, PrimaryIdAttribute: pk, PrimaryNameAttribute: name, ObjectTypeCode: 1 });

const pkAttr = (n: string) => attr(n, 'readonly', { isPrimaryId: true, editable: false, createEditable: false, kind: 'readonly', readOnlyReason: 'Primary key' });
const lookup = (n: string, targets: string[], kind: EditorKind = 'lookup') =>
  attr(n, kind, { targets, navigationProperties: Object.fromEntries(targets.map((t) => [t, targets.length > 1 ? `${n}_${t}` : n])) });

const TABLES: Record<string, SqlTable> = Object.fromEntries(
  ([
    [entity('account', 'accounts', 'accountid', 'name'), [
      pkAttr('accountid'), attr('name', 'text', { maxLength: 160 }), attr('accountnumber', 'text'), attr('telephone1', 'text'),
      attr('statecode', 'state', { options: [{ value: 0, label: 'Active' }, { value: 1, label: 'Inactive' }] }),
      attr('createdon', 'datetime', { editable: false, createEditable: false, readOnlyReason: 'System-managed column' }),
      attr('numberofemployees', 'integer', { minValue: 0, maxValue: 1000 }), attr('revenue', 'money'), attr('donotemail', 'boolean'),
      lookup('primarycontactid', ['contact']), lookup('parentcustomerid', ['account', 'contact'], 'customer'),
      attr('primarycontactidname', 'text', { attributeOf: 'primarycontactid' }),
    ]],
    [entity('contact', 'contacts', 'contactid', 'fullname'), [
      pkAttr('contactid'), attr('fullname', 'text'), attr('emailaddress1', 'text'), lookup('parentcustomerid', ['account', 'contact'], 'customer'), attr('statecode', 'state'),
    ]],
  ] as [EntityMetadataSummary, EditorAttribute[]][]).map(([e, list]) => [e.LogicalName, { entity: e, attributes: new Map(list.map((a) => [a.logicalName, a])) }]),
);

const schema: SqlSchema = {
  tables: async () => Object.values(TABLES).map((t) => t.entity),
  table: async (name) => {
    if (!TABLES[name]) throw new Error(`Table "${name}" was not found in this environment.`);
    return TABLES[name];
  },
};

const plan = <T extends SqlPlan = SelectPlan>(sql: string) => translateSql(sql, schema) as Promise<T>;
/** FetchXML body on one line, for compact assertions. */
const flat = (xml: string) => xml.replace(/\n\s*/g, '');
const fx = async (sql: string) => flat((await plan(sql)).fetchXml);
const G = '11111111-1111-1111-1111-111111111111';

describe('SQL → FetchXML', () => {
  it('translates the basic SELECT with WHERE and ORDER BY', async () => {
    const p = await plan('SELECT name, accountnumber FROM account WHERE statecode = 0 ORDER BY createdon DESC');
    expect(flat(p.fetchXml)).toBe('<fetch version="1.0" mapping="logical"><entity name="account"><attribute name="name" /><attribute name="accountnumber" /><order attribute="createdon" descending="true" /><filter type="and"><condition attribute="statecode" operator="eq" value="0" /></filter></entity></fetch>');
    expect(p.columns).toMatchObject([{ header: 'name', key: 'name' }, { header: 'accountnumber', key: 'accountnumber' }]);
    expect(validateXml(p.fetchXml).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('handles nested AND / OR, NOT and multiple conditions', async () => {
    const x = await fx("SELECT name FROM account WHERE statecode = 'Active' AND (name LIKE 'A%' OR NOT (revenue > 10 AND donotemail = TRUE))");
    expect(x).toContain('<filter type="and"><condition attribute="statecode" operator="eq" value="0" /><filter type="or"><condition attribute="name" operator="like" value="A%" /><condition attribute="revenue" operator="le" value="10" />');
    // NOT (donotemail = TRUE) keeps SQL's NULL semantics.
    expect(x).toContain('<condition attribute="donotemail" operator="ne" value="1" /><condition attribute="donotemail" operator="not-null" />');
  });

  it('translates NULL, IN, NOT IN, BETWEEN and NOT LIKE', async () => {
    const x = await fx("SELECT name FROM account WHERE accountnumber IS NULL AND telephone1 IS NOT NULL AND statecode IN (0, 'Inactive') AND name NOT IN ('a','b') AND numberofemployees BETWEEN 1 AND 5 AND name NOT LIKE '%x%'");
    expect(x).toContain('operator="null"');
    expect(x).toContain('attribute="telephone1" operator="not-null"');
    expect(x).toContain('<condition attribute="statecode" operator="in"><value>0</value><value>1</value></condition>');
    expect(x).toContain('operator="not-in"><value>a</value><value>b</value>');
    expect(x).toContain('operator="between"><value>1</value><value>5</value>');
    expect(x).toContain('operator="not-like" value="%x%"');
  });

  it('treats a date without time as the whole day', async () => {
    expect(await fx("SELECT name FROM account WHERE createdon = '2026-03-01'")).toContain('operator="on" value="2026-03-01"');
    const x = await fx("SELECT name FROM account WHERE createdon <> '2026-03-01'");
    expect(x).toContain('operator="on-or-before" value="2026-02-28"');
    expect(x).toContain('operator="on-or-after" value="2026-03-02"');
  });

  it('translates INNER and LEFT JOIN, with cross-table WHERE and ORDER BY', async () => {
    const p = await plan("SELECT a.name, c.fullname AS contact FROM account a LEFT JOIN contact c ON c.parentcustomerid = a.accountid AND c.statecode = 0 WHERE c.contactid IS NULL ORDER BY c.fullname, a.name");
    const x = flat(p.fetchXml);
    expect(x).toContain('<link-entity name="contact" from="parentcustomerid" to="accountid" link-type="outer" alias="c">');
    expect(x).toContain('<condition attribute="contactid" operator="null" entityname="c" />');
    expect(x).toContain('<order entityname="c" attribute="fullname" descending="false" /><order attribute="name" descending="false" />');
    expect(x).toContain('<attribute name="fullname" alias="c_fullname" />');
    expect(p.columns).toMatchObject([{ header: 'name', key: 'name' }, { header: 'contact', key: 'c_fullname' }]);
    const again = parseFetchXml(p.fetchXml);
    expect(flat(buildFetchXml(again.model!))).toContain('<order entityname="c"');
    expect(await fx('SELECT a.name FROM account a JOIN contact c ON a.primarycontactid = c.contactid')).toContain('from="contactid" to="primarycontactid" link-type="inner"');
  });

  it('expands SELECT * without virtual companions', async () => {
    const p = await plan('SELECT * FROM account');
    expect(p.fetchXml).toContain('<all-attributes />');
    expect(p.columns.map((c) => c.header)).toContain('revenue');
    expect(p.columns.map((c) => c.header)).not.toContain('primarycontactidname');
  });

  it('translates DISTINCT, TOP and LIMIT', async () => {
    expect(await fx('SELECT DISTINCT TOP 5 name FROM account')).toContain('distinct="true" top="5"');
    expect((await plan('SELECT name FROM account LIMIT 7')).limit).toBe(7);
    expect(await fx('SELECT TOP 6000 name FROM account')).not.toContain('top=');
  });

  it('translates aggregates, GROUP BY and date parts', async () => {
    const p = await plan('SELECT statecode, YEAR(createdon) AS y, COUNT(*) AS n, SUM(revenue), COUNT(DISTINCT name) FROM account GROUP BY statecode, YEAR(createdon) ORDER BY n DESC');
    const x = flat(p.fetchXml);
    expect(x).toContain('aggregate="true"');
    expect(x).toContain('<attribute name="statecode" alias="statecode" groupby="true" />');
    expect(x).toContain('<attribute name="createdon" alias="y" groupby="true" dategrouping="year" />');
    expect(x).toContain('<attribute name="accountid" alias="n" aggregate="count" />');
    expect(x).toContain('aggregate="countcolumn" distinct="true"');
    expect(x).toContain('<order alias="n" descending="true" />');
    expect(p.columns.map((c) => c.header)).toEqual(['statecode', 'y', 'n', 'sum_revenue', 'count_name']);
    expect(validateXml(p.fetchXml).filter((i) => i.level === 'error')).toEqual([]);
  });

  it('escapes values so they cannot alter the query', async () => {
    const x = (await plan(`SELECT name FROM account WHERE name = 'x" /><condition attribute="y'' <'`)).fetchXml;
    expect(x.match(/<condition /g)).toHaveLength(1);
    expect(parseFetchXml(x).model!.filter.conditions[0].value).toBe('x" /><condition attribute="y\' <');
  });

  it.each([
    ['SELECT name FROM account UNION SELECT fullname FROM contact', /UNION/],
    ['SELECT name FROM account WHERE accountid IN (SELECT accountid FROM account)', /Subqueries/],
    ['SELECT UPPER(name) FROM account', /Functions/],
    ['SELECT revenue + 1 FROM account', /Arithmetic/],
    ['SELECT name FROM account a RIGHT JOIN contact c ON c.parentcustomerid = a.accountid', /RIGHT JOIN/],
    ['SELECT statecode, COUNT(*) FROM account GROUP BY statecode HAVING COUNT(*) > 1', /HAVING/],
    ['SELECT name FROM account ORDER BY name OFFSET 10', /OFFSET/],
    ['TRUNCATE TABLE account', /Schema statements/],
    ['DECLARE @x int', /Scripting/],
    ['SELECT name FROM account; DELETE FROM account', /one statement/],
    ['UPDATE account SET revenue = revenue + 1 WHERE name = \'a\'', /Arithmetic/],
    ['DELETE FROM account FROM contact', /UPDATE \/ DELETE with FROM/],
    ['SELECT name FROM account WHERE name = accountnumber', /two columns/],
    ['SELECT name, COUNT(*) FROM account', /GROUP BY/],
    ['SELECT name FROM account WHERE name = NULL', /IS NULL/],
    ['SELECT nmae FROM account', /does not exist/],
    ['SELECT name FROM acount', /not found/],
    ['SELECT primarycontactidname FROM account', /virtual companion/],
    ["SELECT name FROM account WHERE primarycontactid = 'Bob'", /record GUID/],
    ['SELECT name FROM account WHERE numberofemployees = \'many\'', /whole number/],
  ])('rejects %s', async (sql, message) => {
    await expect(plan(sql)).rejects.toThrow(message);
  });

  it('gives a position and a suggestion', async () => {
    await expect(plan('SELECT nmae FROM account')).rejects.toMatchObject({ pos: 7, hint: expect.stringContaining('name') });
    expect(() => parseSql("SELECT name FROM account WHERE name = 'x")).toThrow(/Unterminated/);
  });
});

describe('SQL → Web API (DML)', () => {
  it('builds INSERT bodies with lookups, choices and multiple rows', async () => {
    const p = await plan<InsertPlan>(`INSERT INTO account (name, telephone1, statecode, primarycontactid, parentcustomerid, parentcustomeridtype) VALUES ('Test Account', '12345678', 'Inactive', '${G}', '${G}', 'contact'), ('B', NULL, 0, NULL, NULL, NULL)`);
    expect(p.entitySet).toBe('accounts');
    expect(p.records[0].payload).toEqual({ name: 'Test Account', telephone1: '12345678', statecode: 1, 'primarycontactid@odata.bind': `/contacts(${G})`, 'parentcustomerid_contact@odata.bind': `/contacts(${G})` });
    expect(p.records[1].payload).toEqual({ name: 'B', statecode: 0 });
  });

  it('requires the target table of a polymorphic lookup', async () => {
    await expect(plan(`INSERT INTO account (parentcustomerid) VALUES ('${G}')`)).rejects.toThrow(/parentcustomeridtype/);
    await expect(plan("INSERT INTO account (createdon) VALUES ('2026-01-01')")).rejects.toThrow(/System-managed/);
    await expect(plan('UPDATE account SET numberofemployees = 5000 WHERE statecode = 0')).rejects.toThrow(/between 0 and 1000/);
  });

  it('plans UPDATE and DELETE as a match query', async () => {
    const u = await plan<UpdatePlan>("UPDATE account SET telephone1 = '98765432' WHERE name = 'Test Account'");
    expect(flat(u.matchFetchXml)).toContain('<condition attribute="name" operator="eq" value="Test Account" />');
    expect(u.hasWhere).toBe(true);
    const d = await plan<DeletePlan>('DELETE FROM account');
    expect(d.hasWhere).toBe(false);
  });

  it('reads and filters metadata', async () => {
    const p = await plan<MetadataPlan>("SELECT logicalname AS col FROM metadata.attribute WHERE entitylogicalname = 'account' AND logicalname LIKE 'a%' ORDER BY logicalname DESC");
    const r = queryRows(p.statement, ['entitylogicalname', 'logicalname'], [
      { entitylogicalname: 'account', logicalname: 'accountid' }, { entitylogicalname: 'account', logicalname: 'name' }, { entitylogicalname: 'account', logicalname: 'accountnumber' },
    ]);
    expect(r).toEqual({ columns: ['col'], rows: [{ col: 'accountnumber' }, { col: 'accountid' }] });
    await expect(plan('SELECT * FROM metadata.attribute')).rejects.toThrow(/entitylogicalname/);
    await expect(plan('DELETE FROM metadata.entity')).rejects.toThrow(/read-only/);
  });
});

describe('execution', () => {
  let n = 0;
  const writes: string[] = [];
  beforeEach(() => { writes.length = 0; });

  function client(handler: (url: string, method: string) => ReturnType<typeof json> | undefined, settings = {}) {
    const url = `https://sql${++n}.crm.dynamics.com`;
    const transport = new MockTransport((r) => {
      const path = decodeURIComponent(r.url.split('/api/data/v9.2/')[1]);
      if (r.method !== 'GET') writes.push(`${r.method} ${path} ${r.bodyText ?? ''}`);
      if (path.startsWith('EntityDefinitions?')) return json({ value: Object.values(TABLES).map((t) => t.entity) });
      return handler(path, r.method) ?? json({ value: [] });
    });
    return { c: makeClient(makeEnv({ url }), transport, { settings }), transport };
  }
  const cookie = '<cookie pagenumber="2" pagingcookie="%253ccookie%2520page%253d%25221%2522%253e%253c%252fcookie%253e" />';

  it('follows the paging cookie and honours max rows', async () => {
    const { c, transport } = client((path) => {
      if (!path.startsWith('accounts?')) return undefined;
      return path.includes('page="1"')
        ? json({ value: [{ name: 'A', accountid: G }], '@Microsoft.Dynamics.CRM.morerecords': true, '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': cookie })
        : json({ value: [{ name: 'B', accountid: G }] });
    });
    const p = await plan('SELECT name, accountnumber FROM account');
    const r = await runSelect(c, p, { maxRows: 10 });
    expect(r.rows.map((x) => x.name.text)).toEqual(['A', 'B']);
    expect(r.rows[0].accountnumber.raw).toBeNull();
    expect(r.pages).toBe(2);
    expect(decodeURIComponent(transport.last.url)).toContain('paging-cookie=');
    expect((await runSelect(c, p, { maxRows: 1 })).truncated).toBe(true);
  });

  it('refuses UPDATE / DELETE without WHERE unless overridden', async () => {
    const { c } = client(() => undefined);
    const d = await plan<DeletePlan>('DELETE FROM account');
    await expect(previewDml(c, d)).rejects.toThrow(/every record/);
    expect((await previewDml(c, d, { allowWithoutWhere: true })).count).toBe(0);
    expect(writes).toEqual([]);
  });

  it('refuses to change a partial set of records', async () => {
    const many = Array.from({ length: 5001 }, () => ({ accountid: G }));
    const { c } = client(() => json({ value: many }));
    await expect(previewDml(c, await plan<DeletePlan>('DELETE FROM account WHERE statecode = 0'))).rejects.toThrow(/Nothing was changed/);
  });

  it('updates exactly the previewed records and reports partial failure', async () => {
    const ids = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-0000-0000-000000000000`);
    const { c } = client((path, method) => {
      if (method === 'GET') return json({ value: ids.map((accountid) => ({ accountid, name: accountid[0] })) });
      return path.includes(ids[1]) ? dvError(403, 'No write privilege') : { status: 204 };
    });
    const preview = await previewDml(c, await plan<UpdatePlan>("UPDATE account SET telephone1 = '9' WHERE statecode = 0"));
    expect(preview.count).toBe(3);
    expect(writes).toEqual([]); // the preview never writes
    const all = await runDml(c, preview, { stopOnError: false });
    expect(all).toMatchObject({ total: 3, succeeded: 2, notAttempted: 0 });
    expect(all.failed[0].error).toBe('No write privilege');
    expect(writes[0]).toBe(`PATCH accounts(${ids[0]}) {"telephone1":"9"}`);
    const stopped = await runDml(c, preview, { stopOnError: true });
    expect(stopped).toMatchObject({ succeeded: 1, notAttempted: 1 });
  });

  it('creates and deletes records', async () => {
    const { c } = client((_path, method) => {
      if (method === 'POST') return { status: 204, headers: { 'odata-entityid': `https://x/api/data/v9.2/accounts(${G})` } };
      if (method === 'DELETE') return { status: 204 };
      return json({ value: [{ accountid: G, name: 'Test Account' }] });
    });
    const ins = await runDml(c, await previewDml(c, await plan<InsertPlan>("INSERT INTO account (name) VALUES ('Test Account')")));
    expect(ins.createdIds).toEqual([G]);
    const del = await runDml(c, await previewDml(c, await plan<DeletePlan>("DELETE FROM account WHERE name = 'Test Account'")));
    expect(del.succeeded).toBe(1);
    expect(writes.map((w) => w.split(' ')[0])).toEqual(['POST', 'DELETE']);
  });

  it('blocks writes in read-only mode', async () => {
    const { c } = client(() => undefined, { readOnlyMode: true });
    const out = await runDml(c, await previewDml(c, await plan<InsertPlan>("INSERT INTO account (name) VALUES ('x'), ('y')")));
    expect(out).toMatchObject({ succeeded: 0, notAttempted: 1 });
    expect(writes).toEqual([]);
  });

  describe('skipping business logic', () => {
    const execution = { bypassBusinessLogicExecution: { customSync: true, customAsync: true }, suppressCallbackRegistrationExpanderJob: true };
    const BYPASS = 'MSCRM.BypassBusinessLogicExecution';
    const FLOWS = 'MSCRM.SuppressCallbackRegistrationExpanderJob';
    const statements = ["INSERT INTO account (name) VALUES ('x')", "UPDATE account SET telephone1 = '9' WHERE statecode = 0", 'DELETE FROM account WHERE statecode = 0'];

    const run = async (sql: string, options: Parameters<typeof runDml>[2]) => {
      const made = client((path, method) => {
        if (method === 'GET') return json({ value: [{ accountid: G, name: 'A' }] });
        if (path === '$batch') return { status: 200, bodyText: '' };
        return { status: 204, headers: { 'odata-entityid': `https://x/api/data/v9.2/accounts(${G})` } };
      });
      await runDml(made.c, await previewDml(made.c, await plan<InsertPlan>(sql)), options);
      return made.transport.last;
    };

    it.each(statements)('sends the headers only when asked: %s', async (sql) => {
      const on = await run(sql, { execution });
      expect(on.headers[BYPASS]).toBe('CustomSync,CustomAsync');
      expect(on.headers[FLOWS]).toBe('true');
      const off = await run(sql, {});
      expect(off.headers[BYPASS]).toBeUndefined();
      expect(off.headers[FLOWS]).toBeUndefined();
    });

    it.each(statements)('puts them on the requests inside a transaction: %s', async (sql) => {
      const sent = await run(sql, { execution, transactional: true });
      expect(sent.bodyText).toContain(`${BYPASS}: CustomSync,CustomAsync`);
      expect(sent.bodyText).toContain(`${FLOWS}: true`);
    });
  });

  describe('one transaction', () => {
    const ids = ['a', 'b'].map((x) => `${x.repeat(8)}-0000-0000-0000-000000000000`);
    const multipart = (...parts: string[]) => ({
      status: 200,
      headers: { 'content-type': 'multipart/mixed; boundary=batchresponse_1' },
      bodyText: ['--batchresponse_1', 'Content-Type: multipart/mixed; boundary=changesetresponse_2', '', ...parts.flatMap((p) => ['--changesetresponse_2', 'Content-Type: application/http', '', p]), '--changesetresponse_2--', '--batchresponse_1--', ''].join('\r\n'),
    });
    const ok = 'HTTP/1.1 204 No Content\r\nOData-Version: 4.0\r\n';
    const records = () => json({ value: ids.map((accountid) => ({ accountid, name: accountid[0] })) });
    const updatePreview = async (batch: () => ReturnType<typeof json>) => {
      const made = client((path, method) => (method === 'GET' ? records() : path === '$batch' ? batch() : dvError(500, 'unexpected')));
      return { ...made, preview: await previewDml(made.c, await plan<UpdatePlan>("UPDATE account SET telephone1 = '9' WHERE statecode = 0")) };
    };

    it('sends one change set and reports every record committed', async () => {
      const { c, preview, transport } = await updatePreview(() => multipart(ok, ok));
      const out = await runDml(c, preview, { transactional: true });
      expect(out).toMatchObject({ transactional: true, succeeded: 2, failed: [] });
      expect(writes).toHaveLength(1);
      const sent = transport.last;
      expect(sent.headers['Content-Type']).toMatch(/^multipart\/mixed; boundary="batch_/);
      expect(sent.bodyText).toContain(`Content-ID: 1\r\n\r\nPATCH ${c.apiRoot}accounts(${ids[0]}) HTTP/1.1`);
      expect(sent.bodyText).toContain('If-Match: *\r\n\r\n{"telephone1":"9"}');
    });

    it('reports a rollback: nothing succeeded', async () => {
      const error = 'HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\n\r\n{"error":{"code":"0x1","message":"No write privilege"}}';
      const { c, preview } = await updatePreview(() => multipart(error));
      const out = await runDml(c, preview, { transactional: true });
      expect(out).toMatchObject({ succeeded: 0, failed: [{ error: 'No write privilege' }], stoppedReason: expect.stringContaining('rolled back') });
      expect(out.unknown).toBeUndefined();
    });

    it('reports an unknown outcome when no answer arrives', async () => {
      const { c, preview } = await updatePreview(() => ({ status: 0, networkError: 'reset' } as ReturnType<typeof json>));
      expect(await runDml(c, preview, { transactional: true })).toMatchObject({ succeeded: 0, unknown: true });
    });

    it('carries impersonation on every request inside the batch', async () => {
      const env = makeEnv({ url: 'https://batch-imp.crm.dynamics.com' });
      const transport = new MockTransport(() => multipart(ok));
      const impersonated = makeClient(env, transport, { impersonation: makeContext(env) });
      const del = await plan<DeletePlan>("DELETE FROM account WHERE name = 'x'");
      await runDml(impersonated, { plan: del, count: 1, targets: [{ id: ids[0], name: '', lookups: {} }], sample: [], sampleColumns: [] }, { transactional: true });
      const oid = makeContext(env).target.azureactivedirectoryobjectid;
      expect(transport.last.headers.CallerObjectId).toBe(oid);
      expect(transport.last.bodyText).toContain(`DELETE ${impersonated.apiRoot}accounts(${ids[0]}) HTTP/1.1\r\nCallerObjectId: ${oid}`);
    });

    it('refuses more than a transaction can hold, sending nothing', async () => {
      const { c } = client(() => undefined);
      const del = await plan<DeletePlan>('DELETE FROM account WHERE statecode = 0');
      const targets = Array.from({ length: 1001 }, () => ({ id: ids[0], name: '', lookups: {} }));
      await expect(runDml(c, { plan: del, count: 1001, targets, sample: [], sampleColumns: [] }, { transactional: true })).rejects.toThrow(/at most 1000/);
      expect(writes).toEqual([]);
    });
  });

  it('shows the Web API request with an OData equivalent', async () => {
    const { c } = client(() => undefined);
    const text = await describeWebApi(c, await plan('SELECT name FROM account WHERE statecode = 0'));
    expect(text).toContain('accounts?fetchXml=<fetch');
    expect(text).toContain('# Equivalent OData query');
    expect(await describeWebApi(c, await plan("INSERT INTO account (name) VALUES ('x')"))).toContain('POST https://');
  });

  it('resolves tables and columns from real metadata responses', async () => {
    const { c } = client((path) => {
      if (/\/Attributes\?\$select=MetadataId/.test(path)) return json({ value: [{ LogicalName: 'name', AttributeType: 'String', IsValidForRead: true, IsValidForCreate: true, IsValidForUpdate: true }] });
      return undefined;
    });
    clearSqlSchemaCache();
    const p = (await translateSql('SELECT name FROM account', dataverseSchema(c))) as SelectPlan;
    expect(p.entitySet).toBe('accounts');
    await expect(translateSql('SELECT name FROM accounts', dataverseSchema(c))).rejects.toMatchObject({ hint: expect.stringContaining('logical name: account') });
  });
});

describe('result values', () => {
  const F = '@OData.Community.Display.V1.FormattedValue';
  const L = '@Microsoft.Dynamics.CRM.lookuplogicalname';
  const show = (raw: Record<string, unknown>, key: string, kind?: EditorKind, targets?: string[]) => {
    const row = projectRow(flattenRow(raw), [{ header: 'x', key, kind, targets }]);
    return { view: presentCell(row.x, kind), csv: csvRecord(['x'], row, { x: kind }) };
  };

  it('shows label and number for choices, Yes/No and multi-select', () => {
    expect(show({ statecode: 0, [`statecode${F}`]: 'Active' }, 'statecode', 'state').view!.text).toBe('Active (0)');
    expect(show({ donotemail: true, [`donotemail${F}`]: 'Do Not Allow' }, 'donotemail', 'boolean').view!.text).toBe('Do Not Allow (1)');
    const multi = show({ tags: '1,3', [`tags${F}`]: 'Red; Blue' }, 'tags', 'multichoice');
    expect(multi.view!.text).toBe('Red (1); Blue (3)');
    expect(multi.csv).toEqual({ x: 'Red; Blue', x__value: '1,3' });
    // A choice whose label looks like its value still shows both.
    expect(show({ y: 2026, [`y${F}`]: '2026' }, 'y', 'choice').view!.text).toBe('2026 (2026)');
  });

  it('shows name, table and GUID for every kind of lookup', () => {
    const plain = show({ _regardingobjectid_value: G, [`_regardingobjectid_value${F}`]: 'Contoso', [`_regardingobjectid_value${L}`]: 'account' }, 'regardingobjectid', 'lookup', ['account', 'contact']);
    expect(plain.view).toMatchObject({ text: 'Contoso', detail: `account · ${G}` });
    expect(plain.csv).toEqual({ x: 'Contoso', x__id: G, x__table: 'account' });
    // Aliased (joined / grouped) lookups carry the annotations on the alias.
    const aliased = show({ c_parentcustomerid: G, [`c_parentcustomerid${F}`]: 'Li', [`c_parentcustomerid${L}`]: 'contact' }, 'c_parentcustomerid', 'customer', ['account', 'contact']);
    expect(aliased.view).toMatchObject({ text: 'Li', detail: `contact · ${G}` });
    expect(show({ c_owner: G }, 'c_owner', 'lookup', ['contact']).view).toMatchObject({ text: '(no name)', detail: `contact · ${G}` });
  });

  it('shows the stored value beside formatted money and dates, not beside plain numbers', () => {
    expect(show({ revenue: 1000, [`revenue${F}`]: '$1,000.00' }, 'revenue', 'money').view!.text).toBe('$1,000.00 (1000)');
    expect(show({ n: 12000, [`n${F}`]: '12,000' }, 'n', 'integer').view!.text).toBe('12,000');
    const date = show({ createdon: '2026-01-02T03:04:05Z', [`createdon${F}`]: '1/2/2026 6:04 AM' }, 'createdon', 'datetime');
    expect(date.view).toMatchObject({ text: '1/2/2026 6:04 AM', detail: '2026-01-02T03:04:05Z' });
    expect(date.csv).toEqual({ x: '1/2/2026 6:04 AM', x__value: '2026-01-02T03:04:05Z' });
    expect(show({ entityimage: 'AAAA' }, 'entityimage', 'image').view!.text).toBe('(image)');
    expect(show({}, 'name', 'text').view).toBeNull();
  });

  it('carries column types from the query to the result', async () => {
    const p = await plan('SELECT statecode, primarycontactid, COUNT(*) AS n FROM account GROUP BY statecode, primarycontactid');
    expect(p.columns.map((c) => c.kind)).toEqual(['state', 'lookup', undefined]);
  });
});

describe('editor helpers', () => {
  it('formats without changing the meaning', () => {
    const sql = "select a.name, count(*) from account a left join contact c on c.parentcustomerid=a.accountid where a.revenue between 1 and 2 and a.name<>'x' -- note\ngroup by a.name";
    const out = formatSql(sql);
    expect(out).toContain("SELECT a.name,\n  COUNT(*)\nFROM account a\nLEFT JOIN contact c ON c.parentcustomerid = a.accountid\nWHERE a.revenue BETWEEN 1 AND 2\n  AND a.name <> 'x' -- note\nGROUP BY a.name");
    expect(parseSql(out)).toBeTruthy();
    expect(formatSql(out)).toBe(out);
  });

  it('suggests tables and columns', async () => {
    const provider = { tables: async () => ['account', 'contact'], columns: async (t: string) => [{ name: `${t}col`, type: 'String', label: '' }] };
    expect((await completeSql('SELECT * FROM ac', 16, provider)).map((s) => s.label)).toEqual(['account', 'contact']);
    const sql = 'SELECT c. FROM contact c';
    expect((await completeSql(sql, 9, provider)).map((s) => s.label)).toEqual(['contactcol']);
  });
});
