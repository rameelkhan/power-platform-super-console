import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { normalizeGuid } from '../../utils/guid';
import { MetadataService } from '../MetadataService';
import { resolveNavigation } from '../CloneService';
import { isRootPageContent, type LookupOption } from './PortalAuthoring';
import { enhancedComponentType, parseComponentContent, prefixed, type EditorModel, type FormKind, type PortalModel, type PortalRecord } from './PortalService';
import { pick } from './PortalSecurityService';

/**
 * Create, read and update site markers, table permissions and web roles. Deleting is deliberately not offered here.
 *
 * Classic (adx_) and standard (mspp_) sites keep them in their own tables (`<prefix>_sitemarker`, `<prefix>_entitypermission`,
 * `<prefix>_webrole`) and link permissions to web roles with an N:N relationship. Enhanced-model sites keep every component in
 * `powerpagecomponent`: the settings are a JSON `content` and the roles of a permission are listed inside it
 * (`adx_entitypermission_webrole`), which is where the Power Pages runtime and design studio read them.
 */

export type FieldKind = 'text' | 'textarea' | 'bool' | 'choice' | 'lookup' | 'table';
export type LinkTarget = 'webpage' | 'entitypermission' | 'webrole';

export interface FormField {
  /** Column suffix without prefix (also the key in the enhanced JSON content). */
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  hint?: string;
  options?: { value: string; label: string }[];
  /** Lookup target. */
  target?: LinkTarget;
  /** Fields with the same group are shown together. */
  group?: string;
}

export interface LinkField { key: string; label: string; target: LinkTarget; hint?: string }

export interface FormSpec {
  noun: string;
  /** The field that is also the record's name. */
  nameKey: string;
  fields: FormField[];
  links: LinkField[];
}

export const SCOPE_OPTIONS = [
  { value: '756150000', label: 'Global' }, { value: '756150001', label: 'Contact' }, { value: '756150002', label: 'Account' },
  { value: '756150003', label: 'Parent' }, { value: '756150004', label: 'Self' }, { value: '756150005', label: 'Custom' },
];

const PRIV = (key: string, label: string): FormField => ({ key, label, kind: 'bool', group: 'Privileges' });

export const FORM_SPECS: Record<FormKind, FormSpec> = {
  sitemarker: {
    noun: 'site marker', nameKey: 'name',
    fields: [
      { key: 'name', label: 'Name', kind: 'text', required: true, hint: 'Used in Liquid: sitemarkers["Name"]' },
      { key: 'pageid', label: 'Page', kind: 'lookup', target: 'webpage', required: true, hint: 'The web page the marker points to (root pages only).' },
    ],
    links: [],
  },
  webrole: {
    noun: 'web role', nameKey: 'name',
    fields: [
      { key: 'name', label: 'Name', kind: 'text', required: true },
      { key: 'description', label: 'Description', kind: 'textarea' },
      { key: 'authenticatedusersrole', label: 'Authenticated Users role', kind: 'bool', hint: 'Every signed-in user gets this role. A site should have only one.', group: 'Default roles' },
      { key: 'anonymoususersrole', label: 'Anonymous Users role', kind: 'bool', hint: 'Every visitor who is not signed in gets this role (table permissions only). A site should have only one.', group: 'Default roles' },
    ],
    links: [{ key: 'permissions', label: 'Table permissions', target: 'entitypermission', hint: 'The permissions this role carries.' }],
  },
  entitypermission: {
    noun: 'table permission', nameKey: 'entityname',
    fields: [
      { key: 'entityname', label: 'Name', kind: 'text', required: true },
      { key: 'entitylogicalname', label: 'Table', kind: 'table', required: true, hint: 'Logical name of the table, e.g. contact' },
      { key: 'scope', label: 'Access type (scope)', kind: 'choice', required: true, options: SCOPE_OPTIONS, hint: 'Global = all records · Contact / Account = records related to the signed-in contact or account · Parent = child records of a parent permission · Self = the contact’s own record' },
      PRIV('create', 'Create'), PRIV('read', 'Read'), PRIV('write', 'Write'), PRIV('delete', 'Delete'), PRIV('append', 'Append'), PRIV('appendto', 'Append To'),
      { key: 'contactrelationship', label: 'Contact relationship', kind: 'text', group: 'Relationships', hint: 'For Contact scope: the relationship from the table to contact.' },
      { key: 'accountrelationship', label: 'Account relationship', kind: 'text', group: 'Relationships', hint: 'For Account scope: the relationship from the table to account.' },
      { key: 'parententitypermission', label: 'Parent permission', kind: 'lookup', target: 'entitypermission', group: 'Relationships', hint: 'For Parent scope: the permission whose records are the parents.' },
      { key: 'parentrelationship', label: 'Parent relationship', kind: 'text', group: 'Relationships', hint: 'For Parent scope: the relationship from this table to the parent table.' },
    ],
    links: [{ key: 'roles', label: 'Web roles', target: 'webrole', hint: 'The roles that get this permission.' }],
  },
};

export interface FormDescription { spec: FormSpec; fields: FormField[]; links: LinkField[] }

export interface FormData {
  id?: string;
  values: Record<string, string>;
  /** Linked record ids per link key. */
  links: Record<string, string[]>;
  etag?: string;
  /** Enhanced model: the content the record had when it was read (unknown settings are kept on save). */
  content?: Record<string, any>;
}

const BOOL = (v: unknown) => v === true || v === 1 || v === '1' || /^true$/i.test(String(v));
const clean = (g: unknown) => String(g ?? '').replace(/[{}]/g, '').toLowerCase();

// ---------------- enhanced content mapping (pure) ----------------

const LINK_KEYS = ['adx_entitypermission_webrole', 'mspp_entitypermission_webrole', 'entitypermission_webrole'];
const linkKeyOf = (content: Record<string, any>) => LINK_KEYS.find((k) => k in content) ?? LINK_KEYS[0];

export function roleIdsOfContent(content: Record<string, any>): string[] {
  const v = content[linkKeyOf(content)];
  const list = Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : [];
  return Array.from(new Set(list.map((x) => clean(typeof x === 'object' && x ? (x as any).id : x)).filter(Boolean)));
}

/** Form values from a component's name and JSON content. */
export function valuesFromContent(kind: FormKind, name: string, content: Record<string, any>): Record<string, string> {
  const spec = FORM_SPECS[kind];
  const out: Record<string, string> = {};
  for (const f of spec.fields) {
    const raw = pick(content, f.key);
    if (f.key === spec.nameKey) out[f.key] = String(name || raw || '');
    else if (f.kind === 'bool') out[f.key] = String(BOOL(raw));
    else out[f.key] = raw === undefined || raw === null ? '' : String(typeof raw === 'object' ? ((raw as any).id ?? '') : raw);
  }
  return out;
}

const spell = (content: Record<string, any>, key: string) => [key, `mspp_${key}`, `adx_${key}`].find((k) => k in content) ?? key;

/** The content to store: the existing content with the form's values written over it (settings the form doesn't know are kept). */
export function contentFromValues(kind: FormKind, values: Record<string, string>, links: Record<string, string[]> | undefined, existing: Record<string, any> = {}): Record<string, any> {
  const spec = FORM_SPECS[kind];
  const c: Record<string, any> = { ...existing };
  for (const f of spec.fields) {
    if (f.key === 'name') continue;
    const k = spell(c, f.key);
    const v = (values[f.key] ?? '').trim();
    if (f.kind === 'bool') c[k] = BOOL(values[f.key]);
    else if (f.kind === 'choice') { if (v) c[k] = Number(v); else delete c[k]; }
    else if (!v) delete c[k];
    else c[k] = f.kind === 'lookup' ? normalizeGuid(v) : v;
  }
  if (kind === 'entitypermission' && links?.roles) c[linkKeyOf(c)] = links.roles.map(clean);
  return c;
}

// ---------------- helpers ----------------

/** Label and the value seen on a real site, used only if the table's metadata can't be read (9 is Site Setting, so a wrong value here would be harmful). */
export const ENHANCED_TYPE: Record<FormKind, [string, number]> = { sitemarker: ['Site Marker', 13], webrole: ['Web Role', 11], entitypermission: ['Table Permission', 18] };
const typeOf = (client: DataverseClient, kind: FormKind) => enhancedComponentType(client, ENHANCED_TYPE[kind][0], ENHANCED_TYPE[kind][1]);
const SET = 'powerpagecomponents';
const ID = 'powerpagecomponentid';

const prefixOf = (model: EditorModel): PortalModel => (model === 'adx' ? 'adx' : 'mspp');
const tableOf = (model: EditorModel, kind: FormKind) => prefixed(prefixOf(model), kind);
const nameCol = (model: EditorModel, kind: FormKind) => prefixed(prefixOf(model), FORM_SPECS[kind].nameKey);
const colOf = (model: EditorModel, f: FormField) => prefixed(prefixOf(model), f.key);
const REL = (model: EditorModel) => `${prefixOf(model)}_entitypermission_webrole`;

export const PortalFormService = {
  /** The fields this environment really has (a column the table lacks is not offered), and the links the kind supports. */
  async describe(client: DataverseClient, model: EditorModel, kind: FormKind): Promise<FormDescription> {
    const spec = FORM_SPECS[kind];
    if (model === 'enhanced') return { spec, fields: spec.fields, links: spec.links };
    const have = new Set((await MetadataService.getAttributes(client, tableOf(model, kind))).map((a) => a.LogicalName));
    return { spec, fields: spec.fields.filter((f) => have.has(colOf(model, f))), links: spec.links };
  },

  async list(client: DataverseClient, model: EditorModel, kind: FormKind, websiteId: string | undefined, search: string): Promise<PortalRecord[]> {
    const spec = FORM_SPECS[kind];
    if (model === 'enhanced') {
      const f = [`powerpagecomponenttype eq ${await typeOf(client, kind)}`, ...(websiteId ? [`_powerpagesiteid_value eq ${normalizeGuid(websiteId)}`] : []), ...(search.trim() ? [`contains(name,${odataString(search.trim())})`] : [])];
      const rows = await client.getAll<Record<string, any>>(`${SET}?$select=${ID},name,content,modifiedon&$filter=${encodeURIComponent(f.join(' and '))}&$orderby=name`, { pageSize: 500, maxRecords: 3000 });
      return rows.map((r) => {
        const c = parseComponentContent(r.content);
        return { id: clean(r[ID]), name: r.name ?? '(unnamed)', values: r, modifiedOn: r.modifiedon, model, extra: summary(kind, valuesFromContent(kind, r.name ?? '', c)) };
      });
    }
    const table = tableOf(model, kind);
    const set = await MetadataService.entitySetName(client, table);
    const have = new Set((await MetadataService.getAttributes(client, table)).map((a) => a.LogicalName));
    const nc = nameCol(model, kind);
    const cols = [`${table}id`, nc, ...(have.has('modifiedon') ? ['modifiedon'] : []), ...spec.fields.filter((f) => f.kind !== 'lookup' && f.key !== spec.nameKey && have.has(colOf(model, f))).map((f) => colOf(model, f))];
    const filters = [
      ...(websiteId && have.has(prefixed(prefixOf(model), 'websiteid')) ? [`_${prefixed(prefixOf(model), 'websiteid')}_value eq ${normalizeGuid(websiteId)}`] : []),
      ...(search.trim() ? [`contains(${nc},${odataString(search.trim())})`] : []),
    ];
    const rows = await client.getAll<Record<string, any>>(`${set}?$select=${cols.join(',')}${filters.length ? `&$filter=${encodeURIComponent(filters.join(' and '))}` : ''}&$orderby=${nc}`, { pageSize: 500, maxRecords: 3000 });
    return rows.map((r) => {
      const vals: Record<string, string> = {};
      for (const f of spec.fields) if (f.kind !== 'lookup') vals[f.key] = f.kind === 'bool' ? String(BOOL(r[colOf(model, f)])) : f.kind === 'choice' ? String(r[`${colOf(model, f)}@OData.Community.Display.V1.FormattedValue`] ?? r[colOf(model, f)] ?? '') : String(r[colOf(model, f)] ?? '');
      return { id: clean(r[`${table}id`]), name: r[nc] ?? '(unnamed)', values: r, modifiedOn: r.modifiedon, model, extra: summary(kind, vals) };
    });
  },

  async load(client: DataverseClient, model: EditorModel, kind: FormKind, id: string): Promise<FormData> {
    const rid = normalizeGuid(id);
    if (model === 'enhanced') {
      const r = await client.get<Record<string, any>>(`${SET}(${rid})?$select=${ID},name,content`);
      const content = parseComponentContent(r.content);
      return { id: rid, values: valuesFromContent(kind, r.name ?? '', content), links: kind === 'entitypermission' ? { roles: roleIdsOfContent(content) } : kind === 'webrole' ? { permissions: await enhancedPermissionsOfRole(client, rid) } : {}, etag: r['@odata.etag'], content };
    }
    const d = await PortalFormService.describe(client, model, kind);
    const table = tableOf(model, kind);
    const set = await MetadataService.entitySetName(client, table);
    const cols = d.fields.map((f) => (f.kind === 'lookup' ? `_${colOf(model, f)}_value` : colOf(model, f)));
    const r = await client.get<Record<string, any>>(`${set}(${rid})?$select=${Array.from(new Set([`${table}id`, ...cols])).join(',')}`);
    const values: Record<string, string> = {};
    for (const f of d.fields) {
      const raw = f.kind === 'lookup' ? r[`_${colOf(model, f)}_value`] : r[colOf(model, f)];
      values[f.key] = f.kind === 'bool' ? String(BOOL(raw)) : raw === null || raw === undefined ? '' : String(raw);
    }
    const links: Record<string, string[]> = {};
    for (const l of d.links) {
      const other = tableOf(model, l.target as FormKind);
      links[l.key] = (await client.getAll<Record<string, any>>(`${set}(${rid})/${REL(model)}?$select=${other}id`, { pageSize: 500, maxRecords: 5000 }).catch(() => [])).map((x) => clean(x[`${other}id`]));
    }
    return { id: rid, values, links, etag: r['@odata.etag'] };
  },

  /** Create (no `data.id`) or update. Returns the record's id. */
  async save(client: DataverseClient, model: EditorModel, kind: FormKind, websiteId: string | undefined, data: FormData, original?: FormData): Promise<string> {
    const spec = FORM_SPECS[kind];
    const name = (data.values[spec.nameKey] ?? '').trim();
    if (!name) throw new Error('Name is required.');
    const d = await PortalFormService.describe(client, model, kind);
    for (const f of d.fields) if (f.required && !(data.values[f.key] ?? '').trim()) throw new Error(`${f.label} is required.`);

    if (model === 'enhanced') {
      const content = contentFromValues(kind, data.values, data.links, original?.content ?? data.content ?? {});
      let id = data.id;
      if (id) {
        await client.request({ method: 'PATCH', path: `${SET}(${normalizeGuid(id)})`, body: { name, content: JSON.stringify(content) }, headers: { 'If-Match': '*' }, operation: `Save ${spec.noun}` });
      } else {
        if (!websiteId) throw new Error('Choose a site first.');
        const rels = await MetadataService.getManyToOne(client, 'powerpagecomponent');
        const nav = resolveNavigation('powerpagesiteid', 'powerpagesite', rels) ?? 'powerpagesiteid';
        id = await client.create(SET, { name, powerpagecomponenttype: await typeOf(client, kind), content: JSON.stringify(content), [`${nav}@odata.bind`]: `/powerpagesites(${normalizeGuid(websiteId)})` }, { operation: `Create ${spec.noun}` });
      }
      if (kind === 'webrole') await setRolePermissionsEnhanced(client, id, original?.links.permissions ?? [], data.links.permissions ?? []);
      return id;
    }

    const table = tableOf(model, kind);
    const set = await MetadataService.entitySetName(client, table);
    const rels = await MetadataService.getManyToOne(client, table);
    const body: Record<string, unknown> = {};
    const clear: string[] = [];
    for (const f of d.fields) {
      const v = (data.values[f.key] ?? '').trim();
      const col = colOf(model, f);
      if (f.kind === 'lookup') {
        const target = prefixed(prefixOf(model), f.target!);
        const nav = resolveNavigation(col, target, rels);
        if (!nav) throw new Error(`Cannot find the relationship for ${f.label}.`);
        if (v) body[`${nav}@odata.bind`] = `/${await MetadataService.entitySetName(client, target)}(${normalizeGuid(v)})`;
        else if (data.id) clear.push(nav);
      } else if (f.kind === 'bool') body[col] = BOOL(data.values[f.key]);
      else if (f.kind === 'choice') { if (v) body[col] = Number(v); }
      else body[col] = f.key === spec.nameKey ? name : v;
    }
    let id = data.id;
    if (id) {
      await client.request({ method: 'PATCH', path: `${set}(${normalizeGuid(id)})`, body, headers: { 'If-Match': '*' }, operation: `Save ${spec.noun}` });
      for (const nav of clear) await client.delete(`${set}(${normalizeGuid(id)})/${nav}/$ref`, { operation: `Clear ${nav}` }).catch(() => undefined);
    } else {
      if (websiteId) {
        const wt = prefixed(prefixOf(model), 'website');
        const nav = resolveNavigation(prefixed(prefixOf(model), 'websiteid'), wt, rels);
        if (!nav) throw new Error('Cannot find the website relationship for this component.');
        body[`${nav}@odata.bind`] = `/${await MetadataService.entitySetName(client, wt)}(${normalizeGuid(websiteId)})`;
      }
      id = await client.create(set, body, { operation: `Create ${spec.noun}` });
    }
    for (const l of d.links) await setLinks(client, model, kind, id, l, original?.links[l.key] ?? [], data.links[l.key] ?? []);
    return id;
  },

  /** What a lookup or link field can point to. */
  async options(client: DataverseClient, model: EditorModel, target: LinkTarget, websiteId: string | undefined): Promise<LookupOption[]> {
    if (model === 'enhanced') {
      const kind = target === 'webpage' ? undefined : (target as FormKind);
      const type = kind ? await typeOf(client, kind) : await enhancedComponentType(client, 'Web Page', 2);
      const f = [`powerpagecomponenttype eq ${type}`, ...(websiteId ? [`_powerpagesiteid_value eq ${normalizeGuid(websiteId)}`] : [])];
      const rows = await client.getAll<Record<string, any>>(`${SET}?$select=${ID},name,content&$filter=${encodeURIComponent(f.join(' and '))}&$orderby=name`, { pageSize: 500, maxRecords: 5000 });
      return rows.filter((r) => target !== 'webpage' || isRootPageContent(parseComponentContent(r.content))).map((r) => ({ id: clean(r[ID]), name: String(r.name ?? '(unnamed)') }));
    }
    const p = prefixOf(model);
    const table = prefixed(p, target);
    const set = await MetadataService.entitySetName(client, table);
    const have = new Set((await MetadataService.getAttributes(client, table)).map((a) => a.LogicalName));
    const nc = target === 'entitypermission' ? prefixed(p, 'entityname') : prefixed(p, 'name');
    const conds = [
      ...(websiteId && have.has(prefixed(p, 'websiteid')) ? [`_${prefixed(p, 'websiteid')}_value eq ${normalizeGuid(websiteId)}`] : []),
      ...(target === 'webpage' && have.has(prefixed(p, 'isroot')) ? [`${prefixed(p, 'isroot')} eq true`] : []),
    ];
    const rows = await client.getAll<Record<string, any>>(`${set}?$select=${table}id,${nc}${conds.length ? `&$filter=${encodeURIComponent(conds.join(' and '))}` : ''}&$orderby=${nc}`, { pageSize: 500, maxRecords: 5000 });
    return rows.map((r) => ({ id: clean(r[`${table}id`]), name: String(r[nc] ?? '(unnamed)') }));
  },
};

/** One line under the name in the list. */
function summary(kind: FormKind, v: Record<string, string>): { label: string; value: string }[] {
  if (kind === 'entitypermission') return [{ label: 'table', value: v.entitylogicalname ?? '' }, { label: 'scope', value: SCOPE_OPTIONS.find((o) => o.value === v.scope)?.label ?? v.scope ?? '' }].filter((e) => e.value);
  if (kind === 'webrole') return [{ label: 'default', value: v.authenticatedusersrole === 'true' ? 'authenticated users' : v.anonymoususersrole === 'true' ? 'anonymous users' : '' }].filter((e) => e.value);
  return [];
}

// ---------------- links ----------------

async function setLinks(client: DataverseClient, model: EditorModel, kind: FormKind, id: string, link: LinkField, before: string[], after: string[]) {
  const add = after.filter((x) => !before.includes(x));
  const del = before.filter((x) => !after.includes(x));
  if (!add.length && !del.length) return;
  const set = await MetadataService.entitySetName(client, tableOf(model, kind));
  const otherSet = await MetadataService.entitySetName(client, tableOf(model, link.target as FormKind));
  for (const o of add) await client.post(`${set}(${normalizeGuid(id)})/${REL(model)}/$ref`, { '@odata.id': `${client.apiRoot}${otherSet}(${normalizeGuid(o)})` }, { noRetry: true, operation: `Link ${link.label}` });
  for (const o of del) await client.delete(`${set}(${normalizeGuid(id)})/${REL(model)}/$ref?$id=${encodeURIComponent(`${client.apiRoot}${otherSet}(${normalizeGuid(o)})`)}`, { noRetry: true, operation: `Unlink ${link.label}` });
}

/** Permissions that list this role (enhanced model: read from the permissions' content). */
async function enhancedPermissionsOfRole(client: DataverseClient, roleId: string): Promise<string[]> {
  const f = [`powerpagecomponenttype eq ${await typeOf(client, 'entitypermission')}`];
  const rows = await client.getAll<Record<string, any>>(`${SET}?$select=${ID},content&$filter=${encodeURIComponent(f.join(' and '))}`, { pageSize: 500, maxRecords: 5000 });
  return rows.filter((r) => roleIdsOfContent(parseComponentContent(r.content)).includes(clean(roleId))).map((r) => clean(r[ID]));
}

/** Enhanced model: add or remove a role in the content of the permissions that changed. */
async function setRolePermissionsEnhanced(client: DataverseClient, roleId: string, before: string[], after: string[]) {
  const add = after.filter((x) => !before.includes(x));
  const del = before.filter((x) => !after.includes(x));
  const role = clean(roleId);
  for (const [permId, adding] of [...add.map((p) => [p, true] as const), ...del.map((p) => [p, false] as const)]) {
    const r = await client.get<Record<string, any>>(`${SET}(${normalizeGuid(permId)})?$select=${ID},content`).catch(() => undefined);
    if (!r) continue;
    const c = parseComponentContent(r.content);
    const ids = roleIdsOfContent(c);
    const next = adding ? (ids.includes(role) ? ids : [...ids, role]) : ids.filter((x) => x !== role);
    if (next.length === ids.length && (adding ? ids.includes(role) : true)) continue;
    c[linkKeyOf(c)] = next;
    await client.request({ method: 'PATCH', path: `${SET}(${normalizeGuid(permId)})`, body: { content: JSON.stringify(c) }, headers: { 'If-Match': '*' }, operation: 'Update table permission roles' });
  }
}
