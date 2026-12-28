import type { TransportRequest, TransportResponse } from '../src/shared/types/dataverse';
import { MockTransport, json, dvError, makeClient, makeEnv } from './helpers';

/**
 * MOCKED in-memory Dataverse environment for migration tests.
 * Implements just enough of the Web API: metadata, FetchXML paging,
 * $filter eq / In(), GET by id, POST create, PATCH create/update/upsert.
 */

export interface FakeEntity {
  logicalName: string;
  set: string;
  pk: string;
  name: string;
  attributes: { LogicalName: string; AttributeType: string; Targets?: string[]; IsValidForCreate?: boolean; IsValidForUpdate?: boolean; IsPrimaryId?: boolean; IsPrimaryName?: boolean; AttributeTypeName?: { Value: string }; RequiredLevel?: { Value: string }; SourceType?: number }[];
  m1?: { ReferencingAttribute: string; ReferencedEntity: string; ReferencingEntityNavigationPropertyName: string }[];
  keys?: { LogicalName: string; KeyAttributes: string[]; EntityKeyIndexStatus?: string }[];
}

export type Row = Record<string, any>;

let seq = 0;
export function guid(n?: number) {
  const x = (n ?? ++seq).toString(16).padStart(12, '0');
  return `00000000-0000-0000-0000-${x}`;
}

export class FakeDataverse {
  data = new Map<string, Map<string, Row>>();
  writes: { method: string; url: string; body?: any; headers: Record<string, string> }[] = [];
  failOn?: (method: string, set: string, body: any) => string | null;
  transport: MockTransport;
  constructor(public url: string, public entities: FakeEntity[]) {
    for (const e of entities) this.data.set(e.logicalName, new Map());
    this.transport = new MockTransport((r) => this.handle(r));
  }
  client(partial: Record<string, unknown> = {}) {
    return makeClient(makeEnv({ url: this.url, name: this.url.split('//')[1].split('.')[0], ...partial }), this.transport);
  }
  ent(name: string) {
    return this.entities.find((e) => e.logicalName === name)!;
  }
  bySet(set: string) {
    return this.entities.find((e) => e.set === set);
  }
  insert(entity: string, row: Row) {
    const e = this.ent(entity);
    this.data.get(entity)!.set(String(row[e.pk]).toLowerCase(), { ...row });
  }
  rows(entity: string) {
    return Array.from(this.data.get(entity)!.values());
  }

  private annotate(e: FakeEntity, row: Row, attrs?: string[]): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(row)) {
      const m = k.match(/^_(.+)_value$/);
      const name = m ? m[1] : k;
      if (attrs && !attrs.includes(name) && name !== e.pk) continue;
      out[k] = v;
    }
    for (const [k, v] of Object.entries(row)) if (k.includes('@') && (!attrs || attrs.some((a) => k.startsWith(`_${a}_value@`)))) out[k] = v;
    return out;
  }

  private matches(_e: FakeEntity, row: Row, filter: string): boolean {
    if (!filter) return true;
    const inM = filter.match(/^Microsoft\.Dynamics\.CRM\.In\(PropertyName='(\w+)',PropertyValues=\[(.*)\]\)$/);
    if (inM) {
      const vals = inM[2].split(',').map((v) => v.replace(/^'|'$/g, '').toLowerCase());
      return vals.includes(String(row[inM[1]] ?? '').toLowerCase());
    }
    let f = filter;
    if (f.includes('(teamtype eq 0 or teamtype eq 2)')) {
      if (![0, 2].includes(row.teamtype ?? 0)) return false;
      f = f.replace(/ and \(teamtype eq 0 or teamtype eq 2\)/, '');
    }
    return f.split(' and ').every((c) => {
      if (c.startsWith('(') && c.includes(' or ')) return c.slice(1, -1).split(' or ').some((x) => this.matches(_e, row, x));
      const m = c.match(/^(\w+) eq (.+)$/);
      if (!m) throw new Error(`fake: unsupported filter ${c}`);
      const raw = m[2];
      const v = raw.startsWith("'") ? raw.slice(1, -1).replace(/''/g, "'") : raw === 'null' ? null : raw === 'true' ? true : raw === 'false' ? false : /^[0-9a-f-]{36}$/i.test(raw) ? raw : Number(raw);
      const actual = row[m[1]] ?? row[`_${m[1]}_value`] ?? null;
      return actual === v || String(actual).toLowerCase() === String(v).toLowerCase();
    });
  }

  private handle(r: TransportRequest): Partial<TransportResponse> {
    const u = new URL(r.url);
    const path = decodeURIComponent(u.pathname.replace(/^\/api\/data\/v9\.2\//, ''));
    const q = u.searchParams;
    // ---------- metadata
    if (path === 'EntityDefinitions') {
      return json({ value: this.entities.map((e, i) => ({ MetadataId: guid(1000 + i), LogicalName: e.logicalName, EntitySetName: e.set, PrimaryIdAttribute: e.pk, PrimaryNameAttribute: e.name, ObjectTypeCode: 10000 + i, DisplayName: { UserLocalizedLabel: { Label: e.logicalName } } })) });
    }
    const md = path.match(/^EntityDefinitions\(LogicalName='(\w+)'\)\/(\w+)(?:\/Microsoft\.Dynamics\.CRM\.(\w+))?$/);
    if (md) {
      const e = this.ent(md[1]);
      if (!e) return dvError(404, 'not found');
      if (md[2] === 'Attributes') {
        if (md[3] === 'LookupAttributeMetadata') return json({ value: e.attributes.filter((a) => a.Targets).map((a) => ({ LogicalName: a.LogicalName, Targets: a.Targets })) });
        if (md[3]) return json({ value: [] });
        return json({ value: e.attributes.map((a) => ({ IsValidForRead: true, IsValidForCreate: true, IsValidForUpdate: true, MetadataId: guid(), SchemaName: a.LogicalName, ...a, IsPrimaryId: a.IsPrimaryId ?? a.LogicalName === e.pk, IsPrimaryName: a.IsPrimaryName ?? a.LogicalName === e.name })) });
      }
      if (md[2] === 'ManyToOneRelationships') return json({ value: (e.m1 ?? []).map((x) => ({ MetadataId: guid(), SchemaName: `${x.ReferencingAttribute}_${x.ReferencedEntity}`, ReferencingEntity: e.logicalName, ...x })) });
      if (md[2] === 'Keys') return json({ value: e.keys ?? [] });
    }
    // ---------- data
    const byId = path.match(/^(\w+)\(([^)]+)\)$/);
    const e = this.bySet(byId ? byId[1] : path);
    if (!e) return dvError(404, `fake: unknown path ${path}`);
    const store = this.data.get(e.logicalName)!;
    if (r.method === 'GET' && !byId) {
      const fetchXml = q.get('fetchXml');
      if (fetchXml) {
        const doc = new DOMParser().parseFromString(fetchXml, 'application/xml');
        const fetch = doc.documentElement;
        const attrs = Array.from(doc.getElementsByTagName('attribute')).map((a) => a.getAttribute('name')!);
        const all = Array.from(store.values()).sort((a, b) => String(a[e.pk]).localeCompare(String(b[e.pk])));
        if (fetch.getAttribute('aggregate') === 'true') return json({ value: [{ ppsc_count: all.length }] });
        const count = Number(fetch.getAttribute('count') ?? 5000);
        const page = Number(fetch.getAttribute('page') ?? 1);
        const cookie = fetch.getAttribute('paging-cookie');
        const start = (page - 1) * count;
        if (page > 1 && !cookie) throw new Error('fake: missing paging cookie');
        const rows = all.slice(start, start + count).map((x) => this.annotate(e, x, attrs));
        const more = start + count < all.length;
        const inner = encodeURIComponent(encodeURIComponent(`<cookie page="${page}"><${e.pk} last="${rows.at(-1)?.[e.pk]}" /></cookie>`));
        return json({ value: rows, '@Microsoft.Dynamics.CRM.morerecords': more, ...(more ? { '@Microsoft.Dynamics.CRM.fetchxmlpagingcookie': `<cookie pagenumber="${page + 1}" pagingcookie="${inner}" istracking="False" />` } : {}) });
      }
      const filter = q.get('$filter') ?? '';
      let rows = Array.from(store.values()).filter((x) => this.matches(e, x, filter));
      if (q.get('$top')) rows = rows.slice(0, Number(q.get('$top')));
      return json({ value: rows.map((x) => this.annotate(e, x)) });
    }
    if (r.method === 'GET' && byId) {
      const row = store.get(byId[2].toLowerCase());
      return row ? json(this.annotate(e, row)) : dvError(404, 'Does not exist', '0x80040217');
    }
    const body = r.bodyText ? JSON.parse(r.bodyText) : {};
    this.writes.push({ method: r.method, url: r.url, body, headers: r.headers });
    const fail = this.failOn?.(r.method, e.set, body);
    if (fail) return dvError(400, fail);
    const apply = (row: Row) => {
      for (const [k, v] of Object.entries(body)) {
        const nav = k.match(/^(\w+)@odata\.bind$/);
        if (nav) {
          const rel = e.m1?.find((m) => m.ReferencingEntityNavigationPropertyName === nav[1]);
          const attr = rel?.ReferencingAttribute ?? nav[1];
          if (v === null) row[`_${attr}_value`] = null;
          else {
            const m = String(v).match(/^\/(\w+)\(([^)]+)\)$/)!;
            row[`_${attr}_value`] = m[2];
            row[`_${attr}_value@Microsoft.Dynamics.CRM.lookuplogicalname`] = this.bySet(m[1])!.logicalName;
          }
        } else row[k] = v;
      }
      return row;
    };
    const header = (n: string) => Object.entries(r.headers).find(([k]) => k.toLowerCase() === n)?.[1];
    if (r.method === 'DELETE' && byId) {
      return store.delete(byId[2].toLowerCase()) ? { status: 204, headers: {} } : dvError(404, 'Does not exist');
    }
    if (r.method === 'POST') {
      const id = guid();
      store.set(id, apply({ [e.pk]: id }));
      return { status: 204, headers: { 'OData-EntityId': `${this.url}/api/data/v9.2/${e.set}(${id})` } };
    }
    if (r.method === 'PATCH' && byId) {
      let key = byId[2].toLowerCase();
      if (key.includes('=')) {
        const cond = key.split(',').map((p) => p.replace('=', ' eq ')).join(' and ');
        const hit = Array.from(store.values()).find((x) => this.matches(e, x, cond));
        if (hit) key = hit[e.pk];
        else {
          const id = guid();
          const row: Row = { [e.pk]: id };
          for (const p of byId[2].split(',')) {
            const [k, v] = p.split('=');
            row[k] = v.startsWith("'") ? v.slice(1, -1) : Number(v);
          }
          store.set(id, apply(row));
          return { status: 204, headers: { 'OData-EntityId': `${this.url}/api/data/v9.2/${e.set}(${id})` } };
        }
      }
      const exists = store.has(key);
      if (header('if-none-match') === '*' && exists) return dvError(412, 'A record with matching key values already exists.');
      if (header('if-match') === '*' && !exists) return dvError(404, 'Does not exist');
      const row = store.get(key) ?? { [e.pk]: key };
      store.set(key, apply(row));
      return { status: 204, headers: { 'OData-EntityId': `${this.url}/api/data/v9.2/${e.set}(${key})` } };
    }
    return dvError(400, `fake: unsupported ${r.method} ${path}`);
  }
}

/** account / contact / systemuser / team model used by most tests. */
export function crmModel(): FakeEntity[] {
  return [
    {
      logicalName: 'account', set: 'accounts', pk: 'accountid', name: 'name',
      attributes: [
        { LogicalName: 'accountid', AttributeType: 'Uniqueidentifier' },
        { LogicalName: 'name', AttributeType: 'String' },
        { LogicalName: 'accountnumber', AttributeType: 'String' },
        { LogicalName: 'parentaccountid', AttributeType: 'Lookup', Targets: ['account'] },
        { LogicalName: 'primarycontactid', AttributeType: 'Lookup', Targets: ['contact'] },
        { LogicalName: 'ownerid', AttributeType: 'Owner', Targets: ['systemuser', 'team'] },
        { LogicalName: 'statecode', AttributeType: 'State' },
        { LogicalName: 'statuscode', AttributeType: 'Status' },
        { LogicalName: 'createdon', AttributeType: 'DateTime', IsValidForCreate: false, IsValidForUpdate: false },
        { LogicalName: 'overriddencreatedon', AttributeType: 'DateTime', IsValidForUpdate: false },
        { LogicalName: 'revenue_calc', AttributeType: 'Money', SourceType: 1 },
      ],
      m1: [
        { ReferencingAttribute: 'parentaccountid', ReferencedEntity: 'account', ReferencingEntityNavigationPropertyName: 'parentaccountid' },
        { ReferencingAttribute: 'primarycontactid', ReferencedEntity: 'contact', ReferencingEntityNavigationPropertyName: 'primarycontactid' },
        { ReferencingAttribute: 'ownerid', ReferencedEntity: 'owner', ReferencingEntityNavigationPropertyName: 'ownerid' },
      ],
      keys: [{ LogicalName: 'ak_accountnumber', KeyAttributes: ['accountnumber'], EntityKeyIndexStatus: 'Active' }],
    },
    {
      logicalName: 'contact', set: 'contacts', pk: 'contactid', name: 'fullname',
      attributes: [
        { LogicalName: 'contactid', AttributeType: 'Uniqueidentifier' },
        { LogicalName: 'fullname', AttributeType: 'String', IsValidForCreate: false, IsValidForUpdate: false },
        { LogicalName: 'lastname', AttributeType: 'String' },
        { LogicalName: 'emailaddress1', AttributeType: 'String' },
        { LogicalName: 'parentcustomerid', AttributeType: 'Customer', Targets: ['account', 'contact'] },
        { LogicalName: 'new_tags', AttributeType: 'Virtual', AttributeTypeName: { Value: 'MultiSelectPicklistType' } },
      ],
      m1: [
        { ReferencingAttribute: 'parentcustomerid', ReferencedEntity: 'account', ReferencingEntityNavigationPropertyName: 'parentcustomerid_account' },
        { ReferencingAttribute: 'parentcustomerid', ReferencedEntity: 'contact', ReferencingEntityNavigationPropertyName: 'parentcustomerid_contact' },
      ],
    },
    { logicalName: 'systemuser', set: 'systemusers', pk: 'systemuserid', name: 'fullname', attributes: [{ LogicalName: 'systemuserid', AttributeType: 'Uniqueidentifier' }, { LogicalName: 'fullname', AttributeType: 'String' }, { LogicalName: 'domainname', AttributeType: 'String' }, { LogicalName: 'internalemailaddress', AttributeType: 'String' }] },
    { logicalName: 'team', set: 'teams', pk: 'teamid', name: 'name', attributes: [{ LogicalName: 'teamid', AttributeType: 'Uniqueidentifier' }, { LogicalName: 'name', AttributeType: 'String' }, { LogicalName: 'teamtype', AttributeType: 'Picklist' }] },
  ];
}

export function lookup(attr: string, entity: string, id: string, name?: string): Row {
  return { [`_${attr}_value`]: id, [`_${attr}_value@Microsoft.Dynamics.CRM.lookuplogicalname`]: entity, ...(name ? { [`_${attr}_value@OData.Community.Display.V1.FormattedValue`]: name } : {}) };
}
