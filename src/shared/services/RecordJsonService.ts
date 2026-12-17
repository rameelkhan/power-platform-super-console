import type { DataverseClient } from '../dataverse/DataverseClient';
import { DataverseError } from '../dataverse/errors';
import type { DataverseUpdateExecutionOptions } from '../types/dataverse';
import { isGuid, normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';

/**
 * Create or update records from a Web API (OData) JSON body, optionally with a caller-chosen record id.
 *
 *  - no id            → POST (Dataverse generates the id)
 *  - id + upsert      → PATCH entityset(id): updates when the record exists, otherwise creates it with that id
 *  - id + create      → POST with the primary key in the body: fails if the id is already taken
 *  - id + update      → PATCH with If-Match: *: fails if the record does not exist
 */

export type WriteMode = 'upsert' | 'create' | 'update';
export const WRITE_MODES: { value: WriteMode; label: string; hint: string }[] = [
  { value: 'upsert', label: 'Upsert (create or update)', hint: 'PATCH to entityset(id). Updates the record if it exists, otherwise creates it with exactly this id.' },
  { value: 'create', label: 'Create only', hint: 'POST with the id in the body. Fails if a record with this id already exists.' },
  { value: 'update', label: 'Update only', hint: 'PATCH with If-Match: *. Fails if no record has this id.' },
];

export interface ParsedBody { records: Record<string, unknown>[]; error?: string }

/** Accepts one object, an array of objects, or an OData response envelope ({ "value": [...] }). */
export function parseJsonBody(text: string): ParsedBody {
  const t = text.trim();
  if (!t) return { records: [], error: 'Paste the JSON body of the record (or an array of records).' };
  let v: unknown;
  try { v = JSON.parse(t); } catch (e) { return { records: [], error: `Invalid JSON: ${(e as Error).message}` }; }
  const arr = Array.isArray(v) ? v : v && typeof v === 'object' && Array.isArray((v as { value?: unknown }).value) ? (v as { value: unknown[] }).value : [v];
  if (!arr.length) return { records: [], error: 'The JSON array is empty.' };
  if (arr.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) return { records: [], error: 'Every record must be a JSON object.' };
  return { records: arr as Record<string, unknown>[] };
}

/**
 * Drop everything the server would reject on write: annotations copied from a read response
 * (`@odata.etag`, `*@OData.Community…FormattedValue`, …). `@odata.bind` and `@odata.type` are kept.
 */
export function cleanBody(rec: Record<string, unknown>, primaryId: string, keepPrimaryId: boolean): { body: Record<string, unknown>; removed: string[] } {
  const body: Record<string, unknown> = {};
  const removed: string[] = [];
  for (const [k, v] of Object.entries(rec)) {
    if (k.includes('@') && !k.endsWith('@odata.bind') && k !== '@odata.type') { removed.push(k); continue; }
    if (/^_.+_value$/.test(k)) { removed.push(k); continue; } // read-only lookup projection: use "<nav>@odata.bind"
    if (k === primaryId && !keepPrimaryId) continue;
    body[k] = v;
  }
  return { body, removed };
}

export interface PlannedWrite {
  index: number;
  id?: string;
  method: 'POST' | 'PATCH';
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  /** What the user asked for, in words. */
  action: string;
  notes: string[];
  error?: string;
}

export interface PlanOptions {
  entitySet: string;
  primaryId: string;
  /** Id typed in the form; applies to the first (or only) record when the body has none. */
  id?: string;
  mode: WriteMode;
}

/** Work out the exact request for each record. Pure. */
export function planWrites(records: Record<string, unknown>[], o: PlanOptions): PlannedWrite[] {
  const formId = o.id ? normalizeGuid(o.id) : '';
  return records.map((rec, index): PlannedWrite => {
    const bodyId = typeof rec[o.primaryId] === 'string' ? normalizeGuid(rec[o.primaryId] as string) : '';
    const rawBodyId = typeof rec[o.primaryId] === 'string' ? (rec[o.primaryId] as string) : '';
    const notes: string[] = [];
    if (rawBodyId && !isGuid(rawBodyId)) return { index, method: 'POST', path: o.entitySet, headers: {}, body: {}, action: 'invalid', notes, error: `"${o.primaryId}" is not a valid GUID.` };
    if (o.id && !formId) return { index, method: 'POST', path: o.entitySet, headers: {}, body: {}, action: 'invalid', notes, error: `"${o.id}" is not a valid GUID.` };
    if (formId && bodyId && formId !== bodyId && index === 0) notes.push(`The id field (${formId}) overrides ${o.primaryId} in the body (${bodyId}).`);
    const id = (index === 0 && formId) || bodyId || '';
    const { body, removed } = cleanBody(rec, o.primaryId, false);
    if (removed.length) notes.push(`Removed read-only/annotation properties: ${removed.slice(0, 6).join(', ')}${removed.length > 6 ? '…' : ''}.`);
    if (!id) return { index, method: 'POST', path: o.entitySet, headers: {}, body, action: 'Create (new id)', notes };
    if (o.mode === 'create') return { index, id, method: 'POST', path: o.entitySet, headers: {}, body: { ...body, [o.primaryId]: id }, action: `Create with id ${id}`, notes };
    if (o.mode === 'update') return { index, id, method: 'PATCH', path: `${o.entitySet}(${id})`, headers: { 'If-Match': '*' }, body, action: `Update ${id} (must exist)`, notes };
    return { index, id, method: 'PATCH', path: `${o.entitySet}(${id})`, headers: {}, body, action: `Upsert ${id}`, notes };
  });
}

export interface WriteResult {
  index: number;
  ok: boolean;
  status?: number;
  /** created / updated / created-or-updated */
  outcome?: 'created' | 'updated' | 'saved';
  id?: string;
  error?: string;
  representation?: unknown;
  durationMs?: number;
}

function idFromEntityHeader(h: Record<string, string>): string | undefined {
  const raw = Object.entries(h).find(([k]) => k.toLowerCase() === 'odata-entityid')?.[1] ?? '';
  const m = raw.match(/\(([0-9a-f-]{36})\)\s*$/i);
  return m ? m[1].toLowerCase() : undefined;
}

export const RecordJsonService = {
  async resolveTable(client: DataverseClient, logicalName: string): Promise<{ entitySet: string; primaryId: string; logicalName: string }> {
    const e = await MetadataService.getEntity(client, logicalName.trim().toLowerCase());
    return { entitySet: e.EntitySetName, primaryId: e.PrimaryIdAttribute, logicalName: e.LogicalName };
  },

  async exists(client: DataverseClient, entitySet: string, primaryId: string, id: string): Promise<boolean> {
    try {
      await client.request({ method: 'GET', path: `${entitySet}(${id})?$select=${primaryId}`, operation: 'Check record exists' });
      return true;
    } catch (e) {
      if (e instanceof DataverseError && e.status === 404) return false;
      throw e;
    }
  },

  async execute(
    client: DataverseClient,
    plan: PlannedWrite[],
    o: { primaryId: string; entitySet: string; returnRepresentation: boolean; execution?: DataverseUpdateExecutionOptions; stopOnError: boolean },
    onProgress?: (done: number, total: number) => void,
  ): Promise<WriteResult[]> {
    const out: WriteResult[] = [];
    for (let i = 0; i < plan.length; i++) {
      const w = plan[i];
      if (w.error) { out.push({ index: w.index, ok: false, error: w.error }); onProgress?.(i + 1, plan.length); if (o.stopOnError) break; continue; }
      try {
        // For upserts, find out beforehand whether the record exists so the result can say created vs updated.
        const existed = w.id && w.method === 'PATCH' && !w.headers['If-Match'] ? await RecordJsonService.exists(client, o.entitySet, o.primaryId, w.id) : undefined;
        const headers: Record<string, string> = { ...w.headers };
        if (o.returnRepresentation) headers.Prefer = 'return=representation';
        const r = await client.request<Record<string, unknown>>({ method: w.method, path: w.path, body: w.body, headers, execution: o.execution, operation: `${w.method} ${o.entitySet}`, noRetry: true });
        const id = w.id ?? idFromEntityHeader(r.headers) ?? (typeof (r.data as Record<string, unknown> | null)?.[o.primaryId] === 'string' ? String((r.data as Record<string, unknown>)[o.primaryId]) : undefined);
        out.push({
          index: w.index, ok: true, status: r.status, id, durationMs: r.durationMs,
          outcome: w.method === 'POST' ? 'created' : existed === undefined ? 'updated' : existed ? 'updated' : 'created',
          representation: o.returnRepresentation ? r.data : undefined,
        });
      } catch (e) {
        out.push({ index: w.index, ok: false, id: w.id, error: (e as Error).message });
        if (o.stopOnError) { onProgress?.(i + 1, plan.length); break; }
      }
      onProgress?.(i + 1, plan.length);
    }
    return out;
  },
};
