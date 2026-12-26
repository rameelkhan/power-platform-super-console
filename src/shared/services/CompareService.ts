import type { DataverseClient } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import { RecordEditorService, columnValue, displayValue, toEditorValue, type InspectedRecord } from './recordEditor/RecordEditorService';
import type { EditorAttribute } from './recordEditor/types';
import { DEPTH_LABEL, PRIV_VERBS, SecurityRoleService, VERB_LABEL, type Depth, type RoleInfo, type RoleMatrix, type TablePermission } from './security/SecurityRoleService';
import { UserSecurityService, type MergedTableRow, type UserRoleGrant } from './security/UserSecurityService';

export interface CompareRow {
  key: string;
  group: string;
  label: string;
  detail?: string;
  /** Null = nothing on that side. */
  a: string | null;
  b: string | null;
  same: boolean;
  /** Always different or set by Dataverse (ids, dates, versions): hidden unless asked for. */
  system?: boolean;
}

export interface Comparison { a: string; b: string; rows: CompareRow[]; notes: string[] }

const SYSTEM = new Set(['createdon', 'createdby', 'createdonbehalfby', 'modifiedon', 'modifiedby', 'modifiedonbehalfby', 'versionnumber', 'overriddencreatedon', 'importsequencenumber', 'timezoneruleversionnumber', 'utcconversiontimezonecode', 'owningbusinessunit', 'owningteam', 'owninguser']);
const LOOKUPS = new Set(['lookup', 'customer', 'owner']);

const row = (group: string, key: string, label: string, a: string | null, b: string | null, more: Partial<CompareRow> = {}): CompareRow => ({ key: `${group}|${key}`, group, label, a, b, same: a === b, ...more });
const sortRows = (rows: CompareRow[]) => rows.sort((x, y) => x.group.localeCompare(y.group) || x.label.localeCompare(y.label));

function shown(a: EditorAttribute, r: Record<string, any>): string | null {
  const { raw, formatted } = columnValue(a, r);
  if (raw === null || raw === undefined || raw === '') return null;
  if (LOOKUPS.has(a.valueKind)) return formatted ?? String(raw);
  if (a.valueKind === 'money' && formatted) return formatted;
  const v = toEditorValue(a, r);
  return v === null ? formatted ?? String(raw) : displayValue(a, v);
}

/** Two records of one table, column by column. Compares stored values, so two lookups with the same name still differ. Pure. */
export function compareRecords(a: InspectedRecord, b: InspectedRecord): CompareRow[] {
  const out: CompareRow[] = [];
  for (const c of a.attributes) {
    if (c.attributeOf || c.valueKind === 'file' || c.valueKind === 'image') continue;
    const ra = columnValue(c, a.record).raw ?? null;
    const rb = columnValue(c, b.record).raw ?? null;
    out.push(row('Columns', c.logicalName, c.displayName || c.logicalName, shown(c, a.record), shown(c, b.record), {
      detail: c.logicalName, same: JSON.stringify(ra === '' ? null : ra) === JSON.stringify(rb === '' ? null : rb), system: c.isPrimaryId || SYSTEM.has(c.logicalName),
    }));
  }
  return sortRows(out);
}

interface TableRow { table: string; displayName: string; perms: TablePermission }
/** One row per table privilege that at least one side has. Pure. */
export function comparePermissions(a: TableRow[], b: TableRow[]): CompareRow[] {
  const left = new Map(a.map((t) => [t.table, t]));
  const right = new Map(b.map((t) => [t.table, t]));
  const level = (d: Depth | undefined) => (d && d !== 'None' ? DEPTH_LABEL[d] : null);
  const out: CompareRow[] = [];
  for (const table of new Set([...left.keys(), ...right.keys()])) {
    const l = left.get(table);
    const r = right.get(table);
    for (const v of PRIV_VERBS) {
      const x = level(l?.perms[v]);
      const y = level(r?.perms[v]);
      if (x || y) out.push(row('Table privileges', `${table}|${v}`, `${(l ?? r)!.displayName || table}: ${VERB_LABEL[v]}`, x, y, { detail: table }));
    }
  }
  return out;
}

export function compareRoles(a: RoleMatrix, b: RoleMatrix): CompareRow[] {
  const x = new Map(a.others.map((p) => [p.name, DEPTH_LABEL[p.depth]]));
  const y = new Map(b.others.map((p) => [p.name, DEPTH_LABEL[p.depth]]));
  const others = [...new Set([...x.keys(), ...y.keys()])].map((n) => row('Other privileges', n, n.replace(/^prv/, ''), x.get(n) ?? null, y.get(n) ?? null, { detail: n }));
  return sortRows([...comparePermissions(a.tables, b.tables), ...others]);
}

export interface UserSide { name: string; businessUnit?: string; disabled?: boolean; grants: UserRoleGrant[]; tables: MergedTableRow[] }
/** Roles match by name and root role: each business unit has its own copy of a role. Pure. */
export function compareUsers(a: UserSide, b: UserSide): CompareRow[] {
  const held = (u: UserSide) => {
    const m = new Map<string, { name: string; via: Set<string> }>();
    for (const g of u.grants) {
      const e = m.get(g.role.rootId) ?? { name: g.role.name, via: new Set<string>() };
      e.via.add(g.via === 'direct' ? 'Direct' : `Team ${g.via.team.name}`);
      m.set(g.role.rootId, e);
    }
    return m;
  };
  const x = held(a);
  const y = held(b);
  const via = (e: { via: Set<string> } | undefined) => (e ? [...e.via].sort().join(', ') : null);
  const roles = [...new Set([...x.keys(), ...y.keys()])].map((id) => row('Security roles', id, (x.get(id) ?? y.get(id))!.name, via(x.get(id)), via(y.get(id))));
  return sortRows([
    row('Account', 'bu', 'Business unit', a.businessUnit ?? null, b.businessUnit ?? null),
    row('Account', 'status', 'Status', a.disabled ? 'Disabled' : 'Enabled', b.disabled ? 'Disabled' : 'Enabled'),
    ...roles, ...comparePermissions(a.tables, b.tables),
  ]);
}

export const CompareService = {
  async records(client: DataverseClient, entity: string, idA: string, idB: string): Promise<Comparison> {
    if (normalizeGuid(idA) === normalizeGuid(idB)) throw new Error('Both sides are the same record.');
    const [a, b] = await Promise.all([RecordEditorService.load(client, entity, idA), RecordEditorService.load(client, entity, idB)]);
    const secured = a.attributes.filter((c) => c.isSecured).length;
    return {
      a: a.primaryName || a.id, b: b.primaryName || b.id, rows: compareRecords(a, b),
      notes: ['Files and images are not compared.', ...(secured ? [`${secured} column(s) have column security: a value you may not read looks empty.`] : [])],
    };
  },
  async roles(client: DataverseClient, a: RoleInfo, b: RoleInfo): Promise<Comparison> {
    const [x, y] = await Promise.all([SecurityRoleService.roleMatrix(client, a), SecurityRoleService.roleMatrix(client, b)]);
    return { a: a.name, b: b.name, rows: compareRoles(x, y), notes: [] };
  },
  async users(client: DataverseClient, a: { id: string; name: string; businessUnitName?: string; disabled?: boolean }, b: typeof a, onProgress?: (m: string) => void): Promise<Comparison> {
    // One after the other: each already reads several roles at a time.
    const x = await UserSecurityService.userAccess(client, a, onProgress);
    const y = await UserSecurityService.userAccess(client, b, onProgress);
    const side = (p: typeof a, u: typeof x): UserSide => ({ name: p.name, businessUnit: p.businessUnitName, disabled: p.disabled, ...u });
    return { a: a.name, b: b.name, rows: compareUsers(side(a, x), side(b, y)), notes: ['Table privileges are the highest level of all roles, held directly or through a team. Records shared with a user are not included.'] };
  },
};
