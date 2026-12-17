import type { DataverseClient } from '../dataverse/DataverseClient';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';

/**
 * Custom API and custom process action tester.
 *
 * Both are Dataverse messages that can be called through the Web API:
 *   - Custom API: parameters and response properties are real metadata (customapirequestparameter / customapiresponseproperty).
 *   - Custom process action (workflow category "Action"): parameters are declared in the process XAML.
 * The request is built by pure functions (unit tested) and sent through the shared client, so read-only mode, production
 * confirmation, impersonation and the operation log all apply.
 */

export type ParamKind = 'Boolean' | 'DateTime' | 'Decimal' | 'Float' | 'Integer' | 'Money' | 'Picklist' | 'String' | 'StringArray' | 'Guid' | 'EntityReference' | 'Entity' | 'EntityCollection';

export interface OpParam { name: string; kind: ParamKind; optional: boolean; entity?: string }
export interface OpResponse { name: string; kind: string; entity?: string }
export type OpBinding = 'Global' | 'Entity' | 'EntityCollection';

export interface Operation {
  /** customapi | action */
  source: 'customapi' | 'action';
  id: string;
  /** The message name used in the URL (unique name). */
  name: string;
  display: string;
  binding: OpBinding;
  boundEntity?: string;
  isFunction: boolean;
  active: boolean;
  isPrivate?: boolean;
  description?: string;
  request: OpParam[];
  response: OpResponse[];
}

const API_BINDING: OpBinding[] = ['Global', 'Entity', 'EntityCollection'];
const API_TYPES: ParamKind[] = ['Boolean', 'DateTime', 'Decimal', 'Entity', 'EntityCollection', 'EntityReference', 'Float', 'Integer', 'Money', 'Picklist', 'String', 'StringArray', 'Guid'];

// ---------------- loading ----------------

const clean = (v: unknown) => String(v ?? '').replace(/[{}]/g, '').toLowerCase();

/** Map a workflow XAML argument type ("x:String", "mxs:EntityReference", …) to a parameter kind. */
export function kindFromXaml(t: string): ParamKind {
  const x = t.replace(/^[a-z]+:/i, '').toLowerCase();
  if (x.includes('entityreference')) return 'EntityReference';
  if (x.includes('entitycollection')) return 'EntityCollection';
  if (x === 'entity') return 'Entity';
  if (x.includes('money')) return 'Money';
  if (x.includes('optionsetvalue')) return 'Picklist';
  if (x === 'boolean') return 'Boolean';
  if (x === 'int32' || x === 'int64') return 'Integer';
  if (x === 'double' || x === 'single') return 'Float';
  if (x === 'decimal') return 'Decimal';
  if (x === 'datetime') return 'DateTime';
  if (x === 'guid') return 'Guid';
  return 'String';
}

/** Input / output arguments declared by a custom process action. */
export function parseActionXaml(xaml: string): { request: OpParam[]; response: OpResponse[] } {
  const request: OpParam[] = [];
  const response: OpResponse[] = [];
  for (const m of xaml.matchAll(/<x:Property\s+[^>]*?Name="([^"]+)"[^>]*?Type="(InArgument|OutArgument)\(([^"]*)\)"/g)) {
    const [, name, dir, type] = m;
    const entity = /\bEntityName="([^"]+)"/.exec(m[0])?.[1];
    if (dir === 'InArgument') request.push({ name, kind: kindFromXaml(type), optional: true, entity });
    else response.push({ name, kind: kindFromXaml(type), entity });
  }
  return { request, response };
}

export const ActionTesterService = {
  async list(client: DataverseClient): Promise<Operation[]> {
    const [apis, reqs, resps, actions] = await Promise.all([
      client.getAll<any>('customapis?$select=customapiid,uniquename,name,displayname,description,boundentitylogicalname,bindingtype,isfunction,isprivate,statecode&$orderby=uniquename', { pageSize: 500, maxRecords: 3000 }).catch(() => []),
      client.getAll<any>('customapirequestparameters?$select=uniquename,name,type,logicalentityname,isoptional,_customapiid_value', { pageSize: 1000, maxRecords: 20000 }).catch(() => []),
      client.getAll<any>('customapiresponseproperties?$select=uniquename,name,type,logicalentityname,_customapiid_value', { pageSize: 1000, maxRecords: 20000 }).catch(() => []),
      client.getAll<any>('workflows?$select=workflowid,name,uniquename,primaryentity,statecode,description,xaml&$filter=category eq 3 and type eq 1&$orderby=name', { pageSize: 200, maxRecords: 1000 }).catch(() => []),
    ]);
    const out: Operation[] = apis.map((a): Operation => {
      const id = clean(a.customapiid);
      return {
        source: 'customapi', id, name: a.uniquename, display: a.displayname || a.name || a.uniquename, binding: API_BINDING[a.bindingtype] ?? 'Global',
        boundEntity: a.boundentitylogicalname ?? undefined, isFunction: !!a.isfunction, active: a.statecode === 0, isPrivate: !!a.isprivate, description: a.description ?? undefined,
        request: reqs.filter((p) => clean(p._customapiid_value) === id).map((p) => ({ name: p.uniquename, kind: API_TYPES[p.type] ?? 'String', optional: !!p.isoptional, entity: p.logicalentityname ?? undefined })),
        response: resps.filter((p) => clean(p._customapiid_value) === id).map((p) => ({ name: p.uniquename, kind: API_TYPES[p.type] ?? 'String', entity: p.logicalentityname ?? undefined })),
      };
    });
    for (const w of actions) {
      if (!w.uniquename) continue;
      const bound = w.primaryentity && w.primaryentity !== 'none';
      const p = parseActionXaml(w.xaml ?? '');
      out.push({
        source: 'action', id: clean(w.workflowid), name: w.uniquename, display: w.name || w.uniquename, binding: bound ? 'Entity' : 'Global', boundEntity: bound ? w.primaryentity : undefined,
        isFunction: false, active: w.statecode === 1, description: w.description ?? undefined, request: p.request, response: p.response,
      });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  },

  /** Build the request for an operation, then send it. */
  async run(client: DataverseClient, req: BuiltRequest): Promise<{ status: number; ms: number; data: unknown; headers: Record<string, string> }> {
    const r = await client.request({ method: req.method, path: req.path, body: req.body, operation: `${req.method === 'GET' ? 'Call function' : 'Call action'} ${req.name}`, isWrite: req.method !== 'GET' ? true : false, timeoutMs: 120_000, noRetry: req.method !== 'GET' });
    return { status: r.status, ms: r.durationMs, data: r.data, headers: r.headers };
  },

  async resolveEntity(client: DataverseClient, logical: string): Promise<{ set: string; primaryId: string }> {
    const e = await MetadataService.getEntity(client, logical);
    return { set: e.EntitySetName, primaryId: e.PrimaryIdAttribute };
  },
};

// ---------------- request building (pure) ----------------

export interface BuiltRequest { name: string; method: 'GET' | 'POST'; path: string; body?: Record<string, unknown>; note?: string }

export interface BuildContext {
  /** Entity set and primary key for tables referenced by parameters or binding. */
  entity: (logical: string) => { set: string; primaryId: string };
  /** The record a bound operation runs on. */
  boundId?: string;
}

/** Turn what the user typed into the typed JSON value for a parameter. Empty string means "not provided". */
export function coerce(p: OpParam, raw: string, ctx: BuildContext): { ok: true; value: unknown } | { ok: true; skip: true } | { ok: false; error: string } {
  const v = raw.trim();
  if (v === '') return { ok: true, skip: true };
  try {
    switch (p.kind) {
      case 'Boolean':
        if (!/^(true|false)$/i.test(v)) return { ok: false, error: `${p.name}: enter true or false.` };
        return { ok: true, value: v.toLowerCase() === 'true' };
      case 'Integer':
      case 'Picklist':
        if (!/^-?\d+$/.test(v)) return { ok: false, error: `${p.name}: enter a whole number.` };
        return { ok: true, value: Number(v) };
      case 'Decimal':
      case 'Float':
      case 'Money':
        if (Number.isNaN(Number(v))) return { ok: false, error: `${p.name}: enter a number.` };
        return { ok: true, value: Number(v) };
      case 'Guid':
        if (!normalizeGuid(v)) return { ok: false, error: `${p.name}: enter a GUID.` };
        return { ok: true, value: normalizeGuid(v) };
      case 'DateTime': {
        const d = new Date(v);
        if (Number.isNaN(d.getTime())) return { ok: false, error: `${p.name}: enter a valid date and time.` };
        return { ok: true, value: d.toISOString() };
      }
      case 'StringArray':
        return { ok: true, value: v.split(',').map((x) => x.trim()).filter(Boolean) };
      case 'EntityReference': {
        // "table:guid" or just a GUID when the parameter names its table.
        const m = /^(?:([a-z0-9_]+)\s*[:/ ]\s*)?\{?([0-9a-f-]{36})\}?$/i.exec(v);
        const table = m?.[1] ?? p.entity;
        if (!m || !table) return { ok: false, error: `${p.name}: enter table:guid (for example account:${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}).` };
        const e = ctx.entity(table);
        return { ok: true, value: { '@odata.type': `Microsoft.Dynamics.CRM.${table}`, [e.primaryId]: normalizeGuid(m[2]) } };
      }
      case 'Entity': {
        const j = JSON.parse(v);
        if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: `${p.name}: enter a JSON object.` };
        return { ok: true, value: p.entity && !j['@odata.type'] ? { '@odata.type': `Microsoft.Dynamics.CRM.${p.entity}`, ...j } : j };
      }
      case 'EntityCollection': {
        const j = JSON.parse(v);
        if (!Array.isArray(j)) return { ok: false, error: `${p.name}: enter a JSON array of records.` };
        return { ok: true, value: j };
      }
      default:
        return { ok: true, value: v };
    }
  } catch (e) {
    return { ok: false, error: `${p.name}: ${(e as Error).message}` };
  }
}

/** Value as it appears in a function's query-string alias (@p1=…). */
function aliasValue(value: unknown): string {
  if (typeof value === 'string') return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) || /^\d{4}-\d{2}-\d{2}T/.test(value) ? value : `'${value.replace(/'/g, "''")}'`;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function buildRequest(op: Operation, inputs: Record<string, string>, ctx: BuildContext): { ok: true; request: BuiltRequest } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const values: Record<string, unknown> = {};
  for (const p of op.request) {
    const c = coerce(p, inputs[p.name] ?? '', ctx);
    if (!c.ok) { errors.push(c.error); continue; }
    if ('skip' in c) {
      if (!p.optional) errors.push(`${p.name} is required.`);
      continue;
    }
    values[p.name] = c.value;
  }
  let prefix = '';
  if (op.binding === 'Entity') {
    if (!op.boundEntity) errors.push('The bound table is unknown.');
    else if (!ctx.boundId || !normalizeGuid(ctx.boundId)) errors.push(`Enter the ${op.boundEntity} record id this runs on.`);
    else prefix = `${ctx.entity(op.boundEntity).set}(${normalizeGuid(ctx.boundId)})/Microsoft.Dynamics.CRM.`;
  } else if (op.binding === 'EntityCollection') {
    if (!op.boundEntity) errors.push('The bound table is unknown.');
    else prefix = `${ctx.entity(op.boundEntity).set}/Microsoft.Dynamics.CRM.`;
  }
  if (errors.length) return { ok: false, errors };
  if (op.isFunction) {
    const names = Object.keys(values);
    const sig = names.map((n, i) => `${n}=@p${i + 1}`).join(',');
    const query = names.map((n, i) => `@p${i + 1}=${encodeURIComponent(aliasValue(values[n]))}`).join('&');
    return { ok: true, request: { name: op.name, method: 'GET', path: `${prefix}${op.name}(${sig})${query ? `?${query}` : ''}` } };
  }
  return { ok: true, request: { name: op.name, method: 'POST', path: `${prefix}${op.name}`, body: values } };
}
