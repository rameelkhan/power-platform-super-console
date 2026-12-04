import { z } from 'zod';
import { DEFAULT_OPERATION, DEFAULT_OPTIONS, MIGRATION_FORMAT, MIGRATION_SCHEMA_VERSION, type MigrationFile } from './types';

/**
 * Versioned JSON schema for migration files.
 *
 *  - format "ppsc.datamigration", schemaVersion "MAJOR.MINOR"
 *  - same MAJOR → accepted (unknown fields ignored, missing optional fields defaulted)
 *  - higher MAJOR → rejected with a clear message
 *  - Files never contain tokens or credentials; any property that looks like
 *    one is rejected.
 */

const guid = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'must be a GUID');
const name = z.string().min(1).max(128).regex(/^[A-Za-z0-9_]+$/, 'must be a logical name');

const lookupRule = z.object({
  attribute: name,
  targetEntity: name,
  strategy: z.enum(['guid', 'name', 'attribute', 'alternateKey']),
  matchAttribute: z.string().optional(),
  alternateKey: z.string().optional(),
  tryGuidFirst: z.boolean().default(true),
  onUnresolved: z.enum(['omit', 'null', 'skip-record', 'fail']).default('omit'),
  onMultiple: z.enum(['fail', 'null', 'skip-record']).default('fail'),
  deferred: z.boolean().optional(),
});

const condition = z.object({
  id: z.string(),
  via: z.object({ lookup: name, entity: name }).optional(),
  attribute: z.string(),
  operator: z.string(),
  value: z.string().optional(),
});

const lookupRef = z.object({ id: guid, entity: name, name: z.string().optional(), match: z.record(z.unknown()).optional() });

const record = z.object({
  id: guid,
  values: z.record(z.unknown()),
  lookups: z.record(lookupRef.nullable()).default({}),
  state: z.object({ statecode: z.number().optional(), statuscode: z.number().optional() }).optional(),
});

const attributeInfo = z.object({
  logicalName: z.string(),
  displayName: z.string().default(''),
  type: z.string().default(''),
  attributeType: z.string(),
  targets: z.array(z.string()).optional(),
  isPrimaryId: z.boolean().optional(),
  isPrimaryName: z.boolean().optional(),
  required: z.string().optional(),
  validForCreate: z.boolean().optional(),
  validForUpdate: z.boolean().optional(),
  validForRead: z.boolean().optional(),
  sourceType: z.number().nullable().optional(),
  category: z.string(),
  note: z.string().optional(),
}).passthrough();

const table = z.object({
  logicalName: name,
  displayName: z.string().default(''),
  entitySetName: z.string().optional(),
  sourceEntitySetName: z.string().optional(),
  primaryIdAttribute: name,
  primaryNameAttribute: z.string().default(''),
  sequence: z.number().int(),
  skip: z.boolean().default(false),
  attributes: z.array(name),
  attributeInfo: z.array(attributeInfo).optional(),
  filter: z.object({
    mode: z.enum(['builder', 'fetchxml']).default('builder'),
    builder: z.object({ type: z.enum(['and', 'or']).default('and'), conditions: z.array(condition).default([]) }).default({ type: 'and', conditions: [] }),
    fetchXml: z.string().default(''),
  }),
  lookupRules: z.array(lookupRule).default([]),
  operation: z.object({
    identity: z.enum(['preserve', 'new', 'upsert']).default(DEFAULT_OPERATION.identity),
    onExisting: z.enum(['update', 'skip', 'conflict']).default(DEFAULT_OPERATION.onExisting),
    matchAttributes: z.array(z.string()).default([]),
    upsertKey: z.string().default('guid'),
    applyState: z.boolean().default(false),
    preserveCreatedOn: z.boolean().default(false),
    pageSize: z.number().int().min(1).max(5000).default(DEFAULT_OPERATION.pageSize),
    parallelism: z.number().int().min(1).max(16).default(DEFAULT_OPERATION.parallelism),
    maxRecords: z.number().int().min(0).default(0),
    bypassCustomLogic: z.boolean().default(false),
    suppressFlows: z.boolean().default(false),
  }).default({}),
  recordCount: z.number().optional(),
  records: z.array(record).optional(),
});

export const MigrationFileSchema = z.object({
  format: z.literal(MIGRATION_FORMAT),
  schemaVersion: z.string().regex(/^\d+\.\d+$/),
  migrationName: z.string().min(1).max(200),
  exportedOn: z.string(),
  exportedBy: z.string().optional(),
  tool: z.object({ name: z.string(), version: z.string() }).default({ name: 'PPSC', version: 'unknown' }),
  sourceEnvironment: z.object({ name: z.string(), url: z.string(), organizationId: z.string().optional() }).optional(),
  options: z.object({
    failFast: z.boolean().default(DEFAULT_OPTIONS.failFast),
    stagedLookups: z.boolean().default(DEFAULT_OPTIONS.stagedLookups),
    autoDeferForwardReferences: z.boolean().default(DEFAULT_OPTIONS.autoDeferForwardReferences),
  }).default(DEFAULT_OPTIONS),
  tables: z.array(table).min(1, 'the file contains no tables'),
});

export interface ValidationIssue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export interface FileValidation {
  ok: boolean;
  issues: ValidationIssue[];
  file?: MigrationFile;
  stats?: { tables: number; records: number; hasRecords: boolean };
}

const SECRET_KEY = /^(access_?token|refresh_?token|id_?token|authorization|bearer|password|client_?secret)$/i;

function findSecrets(v: unknown, path: string, out: string[], depth = 0) {
  if (depth > 6 || !v || typeof v !== 'object') return;
  if (Array.isArray(v)) {
    // records can be huge: sample the first few only
    v.slice(0, 20).forEach((x, i) => findSecrets(x, `${path}[${i}]`, out, depth + 1));
    return;
  }
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (SECRET_KEY.test(k)) out.push(`${path}.${k}`);
    findSecrets(x, `${path}.${k}`, out, depth + 1);
  }
}

/** Parse + validate a migration JSON document (text). */
export function validateMigrationFile(text: string): FileValidation {
  const issues: ValidationIssue[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, issues: [{ severity: 'error', path: '$', message: `Not valid JSON: ${(e as Error).message}` }] };
  }
  const r = raw as Record<string, unknown>;
  if (!r || typeof r !== 'object' || r.format !== MIGRATION_FORMAT) {
    return { ok: false, issues: [{ severity: 'error', path: '$.format', message: `Not a PPSC migration file (expected format "${MIGRATION_FORMAT}").` }] };
  }
  const version = String(r.schemaVersion ?? '');
  const [major] = version.split('.').map(Number);
  const [curMajor] = MIGRATION_SCHEMA_VERSION.split('.').map(Number);
  if (!Number.isFinite(major)) return { ok: false, issues: [{ severity: 'error', path: '$.schemaVersion', message: 'Missing or invalid schemaVersion.' }] };
  if (major > curMajor) return { ok: false, issues: [{ severity: 'error', path: '$.schemaVersion', message: `Schema ${version} is newer than this PPSC version supports (${MIGRATION_SCHEMA_VERSION}). Update PPSC.` }] };
  if (version !== MIGRATION_SCHEMA_VERSION) issues.push({ severity: 'warning', path: '$.schemaVersion', message: `Schema ${version} differs from ${MIGRATION_SCHEMA_VERSION}; it was upgraded in memory.` });

  const secrets: string[] = [];
  findSecrets(r, '$', secrets);
  if (secrets.length) return { ok: false, issues: secrets.map((p) => ({ severity: 'error' as const, path: p, message: 'Credential-like property found. Migration files must not contain tokens or secrets.' })) };

  const parsed = MigrationFileSchema.safeParse(raw);
  if (!parsed.success) {
    for (const i of parsed.error.issues.slice(0, 50)) issues.push({ severity: 'error', path: `$.${i.path.join('.')}`, message: i.message });
    return { ok: false, issues };
  }
  const file = parsed.data as unknown as MigrationFile;
  const names = new Set<string>();
  const seqs = new Set<number>();
  file.tables.forEach((t, i) => {
    if (names.has(t.logicalName)) issues.push({ severity: 'error', path: `$.tables[${i}]`, message: `Table ${t.logicalName} appears more than once.` });
    names.add(t.logicalName);
    if (seqs.has(t.sequence)) issues.push({ severity: 'warning', path: `$.tables[${i}].sequence`, message: `Duplicate sequence ${t.sequence}; ties are ordered by position.` });
    seqs.add(t.sequence);
    if (!t.attributes.length) issues.push({ severity: 'error', path: `$.tables[${i}].attributes`, message: `${t.logicalName}: no columns selected.` });
    const recIds = new Set<string>();
    (t.records ?? []).forEach((rec, j) => {
      const id = rec.id.toLowerCase();
      if (recIds.has(id)) issues.push({ severity: 'error', path: `$.tables[${i}].records[${j}].id`, message: `${t.logicalName}: duplicate record id ${rec.id}.` });
      recIds.add(id);
      for (const k of Object.keys(rec.values)) {
        if (!t.attributes.includes(k) && k !== 'createdon') issues.push({ severity: 'warning', path: `$.tables[${i}].records[${j}].values.${k}`, message: `${t.logicalName}: value for unselected column ${k} will be ignored.` });
      }
    });
    for (const rule of t.lookupRules) {
      if (!t.attributes.includes(rule.attribute)) issues.push({ severity: 'warning', path: `$.tables[${i}].lookupRules`, message: `${t.logicalName}: rule for unselected column ${rule.attribute}.` });
      if (rule.strategy === 'attribute' && !rule.matchAttribute) issues.push({ severity: 'error', path: `$.tables[${i}].lookupRules`, message: `${t.logicalName}.${rule.attribute}: 'attribute' strategy needs matchAttribute.` });
      if (rule.strategy === 'alternateKey' && !rule.alternateKey) issues.push({ severity: 'error', path: `$.tables[${i}].lookupRules`, message: `${t.logicalName}.${rule.attribute}: 'alternateKey' strategy needs alternateKey.` });
    }
  });
  const records = file.tables.reduce((n, t) => n + (t.records?.length ?? 0), 0);
  for (const t of file.tables) for (const rec of t.records ?? []) rec.id = rec.id.toLowerCase();
  return { ok: !issues.some((i) => i.severity === 'error'), issues, file, stats: { tables: file.tables.length, records, hasRecords: file.tables.some((t) => !!t.records) } };
}
