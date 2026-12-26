/**
 * Runs SQL4CDS-Lite plans through the application's DataverseClient, so session,
 * impersonation, read-only mode, throttling retries and logging apply unchanged.
 */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError, describeError } from '../../dataverse/errors';
import { buildExecutionHeaders } from '../../dataverse/executionHeaders';
import type { DataverseUpdateExecutionOptions, HttpMethod } from '../../types/dataverse';
import { labelText } from '../../utils/format';
import { fetchXmlToOData, loadODataContext } from '../fetchxml/FetchXmlODataConverter';
import { FetchXmlQueryService, type FxCell, type FxRow } from '../fetchxml/FetchXmlQueryService';
import { MetadataService } from '../MetadataService';
import { LOOKUP_LOGICAL } from '../RecordService';
import type { Expr, Literal, SelectStatement } from './parser';
import { SqlError } from './lexer';
import { MAX_BATCH_REQUESTS, buildBatchBody, createBoundaries, parseBatchResponse, type ChangeRequest } from './batch';
import { recordPayload, type DeletePlan, type InsertPlan, type MetadataPlan, type OutputColumn, type SelectPlan, type SqlPlan, type UpdatePlan } from './translator';

export const DEFAULT_MAX_ROWS = 5000;
/** Hard ceiling for one UPDATE / DELETE statement. */
export const MAX_DML_RECORDS = 5000;
/** Web API GET URLs are limited to 32 KB. */
const MAX_URL = 30_000;

export interface SqlResultSet {
  columns: string[];
  /** Column types by header, for display and export. */
  kinds?: Record<string, OutputColumn['kind']>;
  rows: Record<string, FxCell>[];
  durationMs: number;
  truncated: boolean;
  pages: number;
}

const EMPTY_CELL: FxCell = { raw: null, text: '' };

/** Pick a plan's columns out of a flattened Web API row (null values are omitted by the API). */
export function projectRow(row: FxRow, columns: OutputColumn[]): Record<string, FxCell> {
  return Object.fromEntries(columns.map((c) => [c.header, withLookup(row.cells[c.key] ?? EMPTY_CELL, row, c)]));
}

/** Lookups that come back under an alias (joins, GROUP BY) are not shaped `_x_value`; recognise them too. */
function withLookup(cell: FxCell, row: FxRow, c: OutputColumn): FxCell {
  if (cell.raw === null || cell.raw === undefined) return cell;
  const annotated = row.raw[`${c.key}${LOOKUP_LOGICAL}`] as string | undefined;
  const isLookup = !!cell.lookup || !!annotated || c.kind === 'lookup' || c.kind === 'customer' || c.kind === 'owner';
  if (!isLookup) return cell;
  // Without the annotation the table is certain only when the column has a single target.
  const entity = cell.lookup?.entity || annotated || (c.targets?.length === 1 ? c.targets[0] : '');
  const name = cell.lookup ? cell.lookup.name : cell.text !== String(cell.raw) ? cell.text : undefined;
  return { ...cell, lookup: { id: String(cell.raw), entity, name } };
}

function assertUrlLength(fetchXml: string) {
  if (encodeURIComponent(fetchXml).length > MAX_URL) throw new SqlError('The query is too long for one Web API request (32 KB). Shorten the IN (…) list or select fewer columns.');
}

export async function runSelect(client: DataverseClient, plan: SelectPlan, opts: { maxRows?: number; signal?: AbortSignal; onProgress?: (rows: number) => void } = {}): Promise<SqlResultSet> {
  assertUrlLength(plan.fetchXml);
  const max = Math.min(opts.maxRows ?? DEFAULT_MAX_ROWS, plan.limit ?? Infinity);
  const r = await FetchXmlQueryService.all(client, plan.fetchXml, { pageSize: Math.min(5000, Math.max(1, max)), maxRecords: max, signal: opts.signal, onProgress: (n) => opts.onProgress?.(n) });
  return {
    columns: plan.columns.map((c) => c.header),
    kinds: Object.fromEntries(plan.columns.map((c) => [c.header, c.kind])),
    rows: r.rows.slice(0, max).map((row) => projectRow(row, plan.columns)),
    durationMs: r.durationMs,
    pages: r.pages,
    // Reaching TOP is what was asked for, not a truncation.
    truncated: r.truncated && !(plan.limit !== undefined && plan.limit <= max),
  };
}

/** The Web API requests a plan stands for, for the viewer. */
export async function describeWebApi(client: DataverseClient, plan: SqlPlan, execution?: DataverseUpdateExecutionOptions): Promise<string> {
  const api = client.apiRoot;
  /** Suppression headers a write will carry, one per line. */
  const extra = (method: HttpMethod) => Object.entries(buildExecutionHeaders(method, execution)).map(([k, v]) => `\n${k}: ${v}`).join('');
  if (plan.kind === 'metadata') return plan.requests.map((r) => r.replace('GET ', `GET ${api}`)).join('\n');
  if (plan.kind === 'insert') {
    return plan.records.map((r) => `POST ${api}${plan.entitySet}${extra('POST')}\n${JSON.stringify(r.payload, null, 2)}`).join('\n\n');
  }
  if (plan.kind === 'update') {
    const body = JSON.stringify(recordPayload(plan.assignments, plan.entitySets), null, 2);
    return `# 1. Find the matching records\nGET ${api}${plan.entitySet}?fetchXml=…  (see Generated FetchXML)\n\n# 2. Once per matching record\nPATCH ${api}${plan.entitySet}(<${plan.primaryId}>)\nIf-Match: *${extra('PATCH')}\n${body}`;
  }
  if (plan.kind === 'delete') {
    return `# 1. Find the matching records\nGET ${api}${plan.entitySet}?fetchXml=…  (see Generated FetchXML)\n\n# 2. Once per matching record\nDELETE ${api}${plan.entitySet}(<${plan.primaryId}>)${extra('DELETE')}`;
  }
  const request = `# Request PPSC sends (URL-encoded)\nGET ${api}${plan.entitySet}?fetchXml=${plan.fetchXml.replace(/\n\s*/g, '')}\nPrefer: odata.include-annotations="*"`;
  try {
    const ctx = await loadODataContext(client, plan.entities);
    const odata = fetchXmlToOData(plan.fetchXml, ctx);
    const warnings = odata.warnings.length ? `\n# Differences: \n${odata.warnings.map((w: string) => `#  - ${w}`).join('\n')}` : '';
    return `${request}\n\n# Equivalent OData query (for reference)\nGET ${api}${odata.output}${warnings}`;
  } catch (e) {
    return `${request}\n\n# No OData equivalent: ${describeError(e).message}`;
  }
}

// ---------------------------------------------------------------- metadata

type MetaRow = Record<string, string | number | boolean | null>;

async function metadataRows(client: DataverseClient, plan: MetadataPlan): Promise<{ columns: string[]; rows: MetaRow[] }> {
  if (plan.source === 'entity') {
    const columns = ['logicalname', 'displayname', 'schemaname', 'entitysetname', 'primaryidattribute', 'primarynameattribute', 'objecttypecode', 'iscustomentity', 'ownershiptype'];
    const rows = (await MetadataService.listEntities(client)).map((e) => ({
      logicalname: e.LogicalName, displayname: labelText(e.DisplayName), schemaname: e.SchemaName ?? null, entitysetname: e.EntitySetName,
      primaryidattribute: e.PrimaryIdAttribute, primarynameattribute: e.PrimaryNameAttribute ?? null, objecttypecode: e.ObjectTypeCode,
      iscustomentity: !!e.IsCustomEntity, ownershiptype: e.OwnershipType ?? null,
    }));
    return { columns, rows };
  }
  const table = plan.table!;
  if (plan.source === 'attribute') {
    const columns = ['entitylogicalname', 'logicalname', 'displayname', 'attributetype', 'schemaname', 'targets', 'requiredlevel', 'iscustomattribute', 'isvalidforcreate', 'isvalidforupdate'];
    const rows = (await MetadataService.getAttributes(client, table)).map((a) => ({
      entitylogicalname: table, logicalname: a.LogicalName, displayname: labelText(a.DisplayName), attributetype: a.AttributeTypeName?.Value?.replace(/Type$/, '') ?? a.AttributeType,
      schemaname: a.SchemaName, targets: a.Targets?.join(', ') ?? null, requiredlevel: a.RequiredLevel?.Value ?? null,
      iscustomattribute: !!a.IsCustomAttribute, isvalidforcreate: !!a.IsValidForCreate, isvalidforupdate: !!a.IsValidForUpdate,
    }));
    return { columns, rows };
  }
  const columns = ['entitylogicalname', 'direction', 'referencingentity', 'referencingattribute', 'referencedentity', 'referencedattribute', 'schemaname', 'navigationproperty'];
  const [many, one] = await Promise.all([MetadataService.getManyToOne(client, table), MetadataService.getOneToMany(client, table)]);
  const map = (direction: string) => (r: (typeof many)[number]): MetaRow => ({
    entitylogicalname: table, direction, referencingentity: r.ReferencingEntity ?? null, referencingattribute: r.ReferencingAttribute ?? null,
    referencedentity: r.ReferencedEntity ?? null, referencedattribute: r.ReferencedAttribute ?? null, schemaname: r.SchemaName,
    navigationproperty: (direction === 'many-to-one' ? r.ReferencingEntityNavigationPropertyName : r.ReferencedEntityNavigationPropertyName) ?? null,
  });
  return { columns, rows: [...many.map(map('many-to-one')), ...one.map(map('one-to-many'))] };
}

function matches(expr: Expr, row: MetaRow): boolean {
  if (expr.type === 'and') return expr.items.every((e) => matches(e, row));
  if (expr.type === 'or') return expr.items.some((e) => matches(e, row));
  if (expr.type === 'not') return !matches(expr.item, row);
  const name = expr.column.name;
  if (!(name in row)) throw new SqlError(`Unknown metadata column "${name}". Columns: ${Object.keys(row).join(', ')}.`, { pos: expr.column.pos });
  const v = row[name] === null || row[name] === '' ? null : String(row[name]).toLowerCase();
  const text = (l: Literal) => (l.kind === 'boolean' ? (l.value === '1' ? 'true' : 'false') : l.value.toLowerCase());
  if (expr.type === 'null') return (v === null) !== expr.not;
  if (v === null) return false;
  if (expr.type === 'in') return expr.values.some((l) => text(l) === v) !== expr.not;
  if (expr.type === 'like') {
    const source = text(expr.pattern).replace(/[.*+?^${}()|\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
    return new RegExp(`^${source}$`).test(v) !== expr.not;
  }
  const numeric = typeof row[name] === 'number';
  const value = numeric ? Number(v) : v;
  const other = (l: Literal) => (numeric ? Number(l.value) : text(l));
  if (expr.type === 'between') return (value >= other(expr.from) && value <= other(expr.to)) !== expr.not;
  if (expr.type === 'fetchop') throw new SqlError('FETCH_OP does not apply to metadata queries.', { pos: expr.column.pos });
  if (expr.value.kind === 'column') throw new SqlError('Column-to-column comparison is not supported.', { pos: expr.value.pos });
  const x = other(expr.value);
  return { '=': value === x, '<>': value !== x, '<': value < x, '>': value > x, '<=': value <= x, '>=': value >= x }[expr.op];
}

/** Filter, sort and project metadata rows in memory. */
export function queryRows(s: SelectStatement, columns: string[], rows: MetaRow[]): { columns: string[]; rows: MetaRow[] } {
  const known = (name: string, pos: number) => {
    if (!columns.includes(name)) throw new SqlError(`Unknown metadata column "${name}". Columns: ${columns.join(', ')}.`, { pos });
    return name;
  };
  let out = s.where ? rows.filter((r) => matches(s.where!, r)) : [...rows];
  for (const o of [...s.orderBy].reverse()) {
    if (o.expr.type !== 'column') throw new SqlError('Metadata queries order by columns only.');
    const c = known(o.expr.ref.name, o.expr.ref.pos);
    out.sort((a, b) => String(a[c] ?? '').localeCompare(String(b[c] ?? ''), undefined, { numeric: true }) * (o.descending ? -1 : 1));
  }
  if (s.top) out = out.slice(0, s.top);
  const picked = s.items.flatMap((i) => (i.type === 'star' ? columns.map((c) => ({ from: c, as: c })) : i.type === 'column' ? [{ from: known(i.ref.name, i.ref.pos), as: i.alias ?? i.ref.name }] : []));
  return { columns: picked.map((p) => p.as), rows: out.map((r) => Object.fromEntries(picked.map((p) => [p.as, r[p.from]]))) };
}

export async function runMetadata(client: DataverseClient, plan: MetadataPlan): Promise<SqlResultSet> {
  const started = performance.now();
  const all = await metadataRows(client, plan);
  const r = queryRows(plan.statement, all.columns, all.rows);
  return {
    columns: r.columns,
    rows: r.rows.map((row) => Object.fromEntries(r.columns.map((c) => [c, { raw: row[c], text: row[c] === null ? '' : String(row[c]) }]))),
    durationMs: Math.round(performance.now() - started),
    pages: 1,
    truncated: false,
  };
}

// ---------------------------------------------------------------- DML

export interface DmlTarget {
  id: string;
  /** Primary name, for the preview and messages. */
  name: string;
  /** Current target table of the lookups being assigned (needed to clear them). */
  lookups: Record<string, string | undefined>;
}

export interface DmlPreview {
  plan: InsertPlan | UpdatePlan | DeletePlan;
  /** Records affected. For INSERT, the number of records that will be created. */
  count: number;
  targets: DmlTarget[];
  sample: Record<string, FxCell>[];
  sampleColumns: string[];
}

/** Run the read-only half of a data change: find exactly which records it would touch. */
export async function previewDml(client: DataverseClient, plan: InsertPlan | UpdatePlan | DeletePlan, opts: { allowWithoutWhere?: boolean; signal?: AbortSignal; onProgress?: (n: number) => void } = {}): Promise<DmlPreview> {
  if (plan.kind === 'insert') {
    const columns = [...new Set(plan.records.flatMap((r) => Object.keys(r.payload)))];
    return {
      plan, count: plan.records.length, targets: [], sampleColumns: columns,
      sample: plan.records.slice(0, 50).map((r) => Object.fromEntries(columns.map((c) => [c, { raw: r.payload[c], text: r.payload[c] == null ? '' : String(r.payload[c]) }]))),
    };
  }
  const verb = plan.kind.toUpperCase();
  if (!plan.hasWhere && !opts.allowWithoutWhere) {
    throw new SqlError(`${verb} without a WHERE clause would affect every record of ${plan.table}.`, { name: 'UnsafeStatement', hint: `Add a WHERE clause, or tick "Allow ${verb} without WHERE" to override.` });
  }
  assertUrlLength(plan.matchFetchXml);
  const found = await FetchXmlQueryService.all(client, plan.matchFetchXml, { pageSize: 5000, maxRecords: MAX_DML_RECORDS + 1, signal: opts.signal, onProgress: (n) => opts.onProgress?.(n) });
  if (found.truncated || found.rows.length > MAX_DML_RECORDS) {
    throw new SqlError(`More than ${MAX_DML_RECORDS} records match. Nothing was changed.`, { name: 'UnsafeStatement', hint: 'Narrow the filter and run in batches, or use a Dataverse bulk delete job for large clean-ups.' });
  }
  const nameColumn = plan.previewColumns[1]?.key;
  const targets = found.rows.map((r): DmlTarget => {
    if (!r.id) throw new SqlError('A matching row came back without its id; refusing to continue.');
    const lookups = plan.kind === 'update'
      ? Object.fromEntries(plan.assignments.map((a) => [a.attribute.logicalName, r.raw[`_${a.attribute.logicalName}_value${LOOKUP_LOGICAL}`] as string | undefined]))
      : {};
    return { id: r.id, name: nameColumn ? r.cells[nameColumn]?.text ?? '' : '', lookups };
  });
  return { plan, count: targets.length, targets, sampleColumns: plan.previewColumns.map((c) => c.header), sample: found.rows.slice(0, 50).map((r) => projectRow(r, plan.previewColumns)) };
}

export interface DmlOutcome {
  operation: 'insert' | 'update' | 'delete';
  total: number;
  succeeded: number;
  failed: { record: string; error: string }[];
  /** Ids of created records. */
  createdIds: string[];
  /** Records never attempted (cancelled or stopped after an error). */
  notAttempted: number;
  stoppedReason?: string;
  durationMs: number;
  /** Run as one change set: all records committed, or none. */
  transactional?: boolean;
  /** No answer came back for a transaction: it applied completely or not at all. */
  unknown?: boolean;
}

export function assertFitsTransaction(count: number) {
  if (count > MAX_BATCH_REQUESTS) {
    throw new SqlError(`A transaction holds at most ${MAX_BATCH_REQUESTS} records; this statement affects ${count}. Nothing was changed.`, { name: 'UnsafeStatement', hint: 'Narrow the WHERE clause, or turn off "One transaction" to run record by record.' });
  }
}

async function runTransaction(client: DataverseClient, preview: DmlPreview, out: DmlOutcome, operation: string, execution?: DataverseUpdateExecutionOptions): Promise<void> {
  const { plan } = preview;
  assertFitsTransaction(preview.count);
  const requests: ChangeRequest[] = Array.from({ length: preview.count }, (_, i) => {
    // Like impersonation, suppression headers must be on each request inside the batch.
    if (plan.kind === 'insert') return { method: 'POST', url: `${client.apiRoot}${plan.entitySet}`, headers: buildExecutionHeaders('POST', execution), body: plan.records[i].payload };
    const url = `${client.apiRoot}${plan.entitySet}(${preview.targets[i].id})`;
    return plan.kind === 'update'
      ? { method: 'PATCH', url, headers: { 'If-Match': '*', ...buildExecutionHeaders('PATCH', execution) }, body: recordPayload(plan.assignments, plan.entitySets, preview.targets[i].lookups) }
      : { method: 'DELETE', url, headers: buildExecutionHeaders('DELETE', execution) };
  });
  const label = (i: number) => (plan.kind === 'insert' ? `row ${i + 1}` : `${preview.targets[i].name || plan.table} (${preview.targets[i].id})`);
  const rolledBack = (record: string, error: string) => {
    out.failed.push({ record, error });
    out.notAttempted = 0;
    out.stoppedReason = 'The transaction was rolled back: no record was changed.';
  };
  const noAnswer = (why: string) => {
    out.unknown = true;
    out.failed.push({ record: 'transaction', error: why });
    out.stoppedReason = 'The outcome is unknown: Dataverse applied either every change or none. Check before running it again.';
  };
  const boundaries = createBoundaries();
  let text: string;
  try {
    const r = await client.request<string>({
      method: 'POST',
      path: '$batch',
      // continue-on-error keeps the answer readable (200 + the failing part) instead of a bare 400.
      headers: { 'Content-Type': `multipart/mixed; boundary="${boundaries.batch}"`, Prefer: 'odata.continue-on-error' },
      batchBody: (itemHeaders) => buildBatchBody(boundaries, requests, itemHeaders),
      operation: `${operation} (transaction)`,
      timeoutMs: 300_000,
    });
    text = r.rawText ?? '';
  } catch (e) {
    const d = describeError(e);
    const sentNoAnswer = (e as Error).name === 'TimeoutError' || (e as Error).name === 'AbortError' || (e instanceof DataverseError && (e.status === 0 || e.status >= 500));
    if (sentNoAnswer) noAnswer(d.message);
    else rolledBack('transaction', d.message);
    return;
  }
  const parts = parseBatchResponse(text);
  const failed = parts.find((p) => p.status >= 300);
  if (failed) {
    const i = failed.contentId ? failed.contentId - 1 : -1;
    rolledBack(i >= 0 && i < preview.count ? label(i) : 'transaction', failed.error ?? `HTTP ${failed.status}`);
  } else if (parts.length === preview.count) {
    out.succeeded = preview.count;
    out.createdIds = parts.flatMap((p) => (p.entityId ? [p.entityId] : []));
  } else noAnswer('The batch response could not be read.');
}

/**
 * Apply a previewed change. By default one request per record, each committed on
 * its own; with `transactional`, one all-or-nothing $batch change set.
 */
export async function runDml(client: DataverseClient, preview: DmlPreview, opts: { transactional?: boolean; stopOnError?: boolean; execution?: DataverseUpdateExecutionOptions; signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<DmlOutcome> {
  const started = performance.now();
  const { plan } = preview;
  const { execution } = opts;
  const out: DmlOutcome = { operation: plan.kind, total: preview.count, succeeded: 0, failed: [], createdIds: [], notAttempted: 0, durationMs: 0 };
  const operation = `${(plan.kind !== 'insert' && plan.source) || 'SQL'} ${plan.kind.toUpperCase()} ${plan.table}`;
  if (opts.transactional && preview.count > 0) {
    out.transactional = true;
    if (opts.signal?.aborted) {
      out.notAttempted = preview.count;
      out.stoppedReason = 'Cancelled by you.';
    } else await runTransaction(client, preview, out, operation, execution);
    out.durationMs = Math.round(performance.now() - started);
    return out;
  }
  for (let i = 0; i < preview.count; i++) {
    if (opts.signal?.aborted) {
      out.stoppedReason = 'Cancelled by you.';
      out.notAttempted = preview.count - i;
      break;
    }
    const target = preview.targets[i];
    const label = plan.kind === 'insert' ? `row ${i + 1}` : `${target.name || plan.table} (${target.id})`;
    try {
      // The signal is deliberately not passed to writes: aborting one in flight would leave its outcome unknown.
      if (plan.kind === 'insert') out.createdIds.push(await client.create(plan.entitySet, plan.records[i].payload, { operation, execution }));
      else if (plan.kind === 'update') await client.updateRecord(plan.entitySet, target.id, recordPayload(plan.assignments, plan.entitySets, target.lookups), execution, { operation });
      else await client.delete(`${plan.entitySet}(${target.id})`, { operation, execution });
      out.succeeded++;
    } catch (e) {
      const d = describeError(e);
      // No HTTP answer means the server may or may not have applied the change.
      const unknown = !(e instanceof DataverseError) || e.status === 0;
      out.failed.push({ record: label, error: unknown && (e as Error).name !== 'ReadOnlyModeError' ? `${d.message} — outcome unknown, verify this record.` : d.message });
      const fatal = (e instanceof DataverseError && (e.status === 401 || e.status === 0)) || (e as Error).name === 'ReadOnlyModeError';
      if (fatal || opts.stopOnError) {
        out.stoppedReason = fatal ? d.message : 'Stopped after the first error.';
        out.notAttempted = preview.count - i - 1;
        break;
      }
    }
    opts.onProgress?.(i + 1, preview.count);
  }
  out.durationMs = Math.round(performance.now() - started);
  return out;
}

/** Table logical names, for the editor's suggestions. */
export async function tableNames(client: DataverseClient): Promise<string[]> {
  return (await MetadataService.listEntities(client)).map((e) => e.LogicalName);
}

export async function columnNames(client: DataverseClient, table: string): Promise<{ name: string; type: string; label: string }[]> {
  // Only ask metadata about a real table: the name comes from editor text.
  if (!(await tableNames(client)).includes(table)) return [];
  return (await MetadataService.getAttributes(client, table)).filter((a) => !a.AttributeOf).map((a) => ({ name: a.LogicalName, type: a.AttributeType, label: labelText(a.DisplayName) }));
}
