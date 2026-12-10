import type { DataverseClient } from '../../dataverse/DataverseClient';
import { StorageService } from '../../storage/StorageService';
import { newId } from '../../utils/guid';
import { AuditingManagerService } from '../AuditingManagerService';
import { AutomationDiscoveryService } from '../automation/AutomationDiscoveryService';
import { DependencyIntelligenceService, buildDependencyGraph, exportDependencies } from '../automation/DependencyIntelligenceService';
import { CodeGenerationService } from '../codegen/CodeGenerationService';
import { loadGenTable } from '../codegen/GenMetadataLoader';
import { MetadataService } from '../MetadataService';
import { PageService } from '../PageService';
import { RecordService } from '../RecordService';
import { readFormXml } from '../TranslationService';

/**
 * God Mode operation registry. Operations have STABLE ids; labels are display-only and
 * user-renamable, so renaming never breaks saved favourites, logs or other references.
 */
export type Access = 'read' | 'write';
export type Need = 'table' | 'record' | 'page';

export interface OpContext {
  client: DataverseClient;
  table?: string;
  recordId?: string;
  page?: { tabId?: number; envUrl?: string };
}
export interface OpResult {
  ok: boolean;
  summary: string;
  data?: unknown;
  download?: { name: string; content: string | Uint8Array; mime: string };
  /** Records or components touched (write operations). */
  affected?: string[];
}
export interface GodOperation {
  id: string;
  label: string;
  description: string;
  access: Access;
  destructive?: boolean;
  needs: Need[];
  /** Shown in the confirmation dialog: what will change. */
  preview?: (ctx: OpContext) => Promise<string[]>;
  run: (ctx: OpContext) => Promise<OpResult>;
}

export class ConfirmationRequiredError extends Error {
  constructor(opId: string) {
    super(`Operation "${opId}" changes data and must be confirmed before it runs.`);
    this.name = 'ConfirmationRequiredError';
  }
}

const need = <T,>(v: T | undefined, what: string): T => {
  if (v === undefined || v === '') throw new Error(`${what} is required for this operation.`);
  return v;
};
const json = (name: string, data: unknown) => ({ name, content: JSON.stringify(data, null, 2), mime: 'application/json' });

export const GOD_OPERATIONS: GodOperation[] = [
  {
    id: 'audit.enable', label: 'Enable auditing', description: 'Turn on auditing for the table and verify it by re-reading the setting.', access: 'write', needs: ['table'],
    preview: async (c) => [`Table ${need(c.table, 'Table')}: auditing is currently ${(await AuditingManagerService.readTableAudit(c.client, c.table!)) ? 'ON' : 'OFF'} → will be ON`, 'The table is published as part of the change.'],
    run: async (c) => {
      const r = await AuditingManagerService.setTableAudit(c.client, need(c.table, 'Table'), true);
      return { ok: r.ok, summary: r.ok ? (r.unchanged ? 'Auditing was already enabled.' : `Auditing enabled${r.verifiedValue === true ? ' and verified' : ''}.`) : r.error ?? 'Failed', affected: [c.table!] };
    },
  },
  {
    id: 'audit.disable', label: 'Disable auditing', description: 'Turn off auditing for the table (existing audit history is kept).', access: 'write', needs: ['table'],
    preview: async (c) => [`Table ${need(c.table, 'Table')}: auditing is currently ${(await AuditingManagerService.readTableAudit(c.client, c.table!)) ? 'ON' : 'OFF'} → will be OFF`, 'New changes will no longer be audited.'],
    run: async (c) => {
      const r = await AuditingManagerService.setTableAudit(c.client, need(c.table, 'Table'), false);
      return { ok: r.ok, summary: r.ok ? (r.unchanged ? 'Auditing was already disabled.' : `Auditing disabled${r.verifiedValue === false ? ' and verified' : ''}.`) : r.error ?? 'Failed', affected: [c.table!] };
    },
  },
  {
    id: 'metadata.table', label: 'Table metadata', description: 'Complete table definition (names, keys, ownership, audit, entity set).', access: 'read', needs: ['table'],
    run: async (c) => { const e = await MetadataService.getEntity(c.client, need(c.table, 'Table')); return { ok: true, summary: `${e.LogicalName}: entity set ${e.EntitySetName}, primary id ${e.PrimaryIdAttribute}, primary name ${e.PrimaryNameAttribute}.`, data: e, download: json(`${c.table}-table.json`, e) }; },
  },
  {
    id: 'metadata.attributes', label: 'All attributes', description: 'Every column with type, required level, audit and security flags.', access: 'read', needs: ['table'],
    run: async (c) => { const a = await MetadataService.getAttributes(c.client, need(c.table, 'Table')); return { ok: true, summary: `${a.length} attributes.`, data: a, download: json(`${c.table}-attributes.json`, a) }; },
  },
  {
    id: 'metadata.relationships', label: 'Relationships', description: 'One-to-many, many-to-one and many-to-many relationships.', access: 'read', needs: ['table'],
    run: async (c) => {
      const t = need(c.table, 'Table');
      const [om, mo, mm] = await Promise.all([MetadataService.getOneToMany(c.client, t), MetadataService.getManyToOne(c.client, t), MetadataService.getManyToMany(c.client, t)]);
      const data = { oneToMany: om, manyToOne: mo, manyToMany: mm };
      return { ok: true, summary: `${om.length} one-to-many, ${mo.length} many-to-one, ${mm.length} many-to-many.`, data, download: json(`${t}-relationships.json`, data) };
    },
  },
  {
    id: 'automation.plugins', label: 'Registered plug-ins', description: 'Plug-in steps (with images) registered on the table. Secure configuration is never read.', access: 'read', needs: ['table'],
    run: async (c) => { const d = await AutomationDiscoveryService.discover(c.client, need(c.table, 'Table')); const data = d.steps; return { ok: !d.steps.error, summary: d.steps.error ?? `${d.steps.items.length} plug-in step(s).`, data, download: json(`${c.table}-plugin-steps.json`, data) }; },
  },
  {
    id: 'automation.workflows', label: 'Workflows & automation', description: 'Processes, cloud flows (solution-aware) and Custom APIs touching the table.', access: 'read', needs: ['table'],
    run: async (c) => {
      const d = await AutomationDiscoveryService.discover(c.client, need(c.table, 'Table'));
      const data = { processes: d.processes, flows: d.flows, customApis: d.customApis };
      const errs = [d.processes.error, d.flows.error, d.customApis.error].filter(Boolean);
      return { ok: !errs.length, summary: `${d.processes.items.length} process(es), ${d.flows.items.length} flow(s), ${d.customApis.items.length} Custom API(s).${errs.length ? ` Unreadable: ${errs.join(' | ')}` : ''}`, data, download: json(`${c.table}-automation.json`, data) };
    },
  },
  {
    id: 'forms.definitions', label: 'Form definitions', description: 'Published form XML of every form of the table.', access: 'read', needs: ['table'],
    run: async (c) => {
      const forms = await MetadataService.getForms(c.client, need(c.table, 'Table'));
      const data = [] as { id: string; name: string; type: number; formxml: string }[];
      for (const f of forms) data.push({ id: f.formid, name: f.name, type: f.type, formxml: (await readFormXml(c.client, f.formid, { published: true })).formxml });
      return { ok: true, summary: `${data.length} form(s).`, data, download: json(`${c.table}-forms.json`, data) };
    },
  },
  {
    id: 'dependencies.table', label: 'Table dependencies', description: 'Dependency graph with confirmed vs inferred links (JSON).', access: 'read', needs: ['table'],
    run: async (c) => {
      const t = need(c.table, 'Table');
      const d = await AutomationDiscoveryService.discover(c.client, t);
      const dep = await DependencyIntelligenceService.loadDependencies(c.client, t);
      const g = buildDependencyGraph(d, { dependencies: dep.error ? undefined : dep.items });
      return { ok: true, summary: `${g.nodes.size} nodes, ${g.edges.length} links${dep.error ? ` (Dataverse dependency records unavailable: ${dep.error})` : ''}.`, download: json(`${t}-dependencies.json`, exportDependencies(g).json) };
    },
  },
  {
    id: 'codegen.constants', label: 'Generate table constants', description: 'JavaScript and C# constants for the table as a ZIP.', access: 'read', needs: ['table'],
    run: async (c) => {
      const t = await loadGenTable(c.client, need(c.table, 'Table'));
      const r = CodeGenerationService.generate([t], { timestamp: new Date().toISOString() });
      return { ok: true, summary: `${r.files.length} file(s), ${r.warnings.length} warning(s).`, download: { name: `${c.table}-constants.zip`, content: CodeGenerationService.toZip(r.files), mime: 'application/zip' } };
    },
  },
  {
    id: 'metadata.export', label: 'Export selected metadata', description: 'Table, attributes, relationships and choices in one JSON file.', access: 'read', needs: ['table'],
    run: async (c) => {
      const t = await loadGenTable(c.client, need(c.table, 'Table'));
      return { ok: true, summary: `${t.attributes.length} attributes, ${t.choices.length} choices, ${t.relationships.length} relationships.`, download: json(`${c.table}-metadata.json`, { generatedAt: new Date().toISOString(), ...t }) };
    },
  },
  {
    id: 'record.fetch', label: 'Retrieve record', description: 'Read one record with formatted values.', access: 'read', needs: ['table', 'record'],
    run: async (c) => {
      const t = need(c.table, 'Table'); const id = need(c.recordId, 'Record id');
      const r = await RecordService.retrieve(c.client, t, id);
      return { ok: true, summary: `Retrieved ${t} ${id}.`, data: r, download: json(`${t}-${id}.json`, r) };
    },
  },
  {
    id: 'record.delete', label: 'Delete record', description: 'Permanently delete one record. This cannot be undone.', access: 'write', destructive: true, needs: ['table', 'record'],
    preview: async (c) => {
      const t = need(c.table, 'Table'); const id = need(c.recordId, 'Record id');
      const meta = await MetadataService.getEntity(c.client, t);
      const r = await c.client.get<Record<string, unknown>>(`${meta.EntitySetName}(${id})?$select=${meta.PrimaryNameAttribute}`);
      return [`Will delete ${t} record “${String(r[meta.PrimaryNameAttribute] ?? '(no name)')}” (${id}).`, 'Child records may be cascade-deleted according to the table relationships.'];
    },
    run: async (c) => {
      const t = need(c.table, 'Table'); const id = need(c.recordId, 'Record id');
      const meta = await MetadataService.getEntity(c.client, t);
      await c.client.delete(`${meta.EntitySetName}(${id})`, { operation: `Delete ${t}` });
      return { ok: true, summary: `Deleted ${t} ${id}.`, affected: [`${t} ${id}`] };
    },
  },
  {
    id: 'form.unlock', label: 'Unlock current form', description: 'Show all fields, make them optional and editable on the open form (client-side, restorable).', access: 'write', needs: ['page'],
    preview: async () => ['Changes only the form open in the browser tab; nothing is saved to Dataverse.'],
    run: async (c) => {
      const r = await PageService.exec<{ enabled: boolean; counts: { shown: number; optional: number; enabled: number }; error?: string }>('godMode', [true, { showAll: true, optional: true, enableAll: true }], { tabId: c.page?.tabId, envUrl: c.page?.envUrl });
      if (r?.error) return { ok: false, summary: r.error };
      return { ok: true, summary: `${r.counts.shown} fields shown, ${r.counts.optional} made optional, ${r.counts.enabled} enabled.` };
    },
  },
];

export const OPERATION_MAP = new Map(GOD_OPERATIONS.map((o) => [o.id, o]));

// ---------------- configuration (labels, favourites, defaults) ----------------

export interface GodModeConfig {
  toolName: string;
  /** operation id → custom label. Ids are never changed. */
  labels: Record<string, string>;
  favourites: string[];
  oneClick: string[];
  defaultMode: 'form' | 'one-click' | 'quick' | 'advanced';
  defaultTable?: string;
}
export const GOD_CONFIG_KEY = 'ppsc.godMode.config';
export const GOD_LOG_KEY = 'ppsc.godMode.log';

export const DEFAULT_GOD_CONFIG: GodModeConfig = {
  toolName: 'God Mode',
  labels: {},
  favourites: ['audit.enable', 'metadata.export', 'codegen.constants', 'form.unlock'],
  oneClick: ['metadata.table', 'metadata.attributes', 'metadata.relationships', 'automation.plugins', 'forms.definitions', 'dependencies.table'],
  defaultMode: 'form',
};

export const GodModeConfigService = {
  async load(): Promise<GodModeConfig> {
    const c = await StorageService.get<Partial<GodModeConfig>>(GOD_CONFIG_KEY, {});
    // Drop references to operations that no longer exist instead of failing.
    return { ...DEFAULT_GOD_CONFIG, ...c, labels: c.labels ?? {}, favourites: (c.favourites ?? DEFAULT_GOD_CONFIG.favourites).filter((i) => OPERATION_MAP.has(i)), oneClick: (c.oneClick ?? DEFAULT_GOD_CONFIG.oneClick).filter((i) => OPERATION_MAP.has(i)) };
  },
  save: (c: GodModeConfig) => StorageService.set(GOD_CONFIG_KEY, c),
  label(c: GodModeConfig, id: string): string {
    return c.labels[id]?.trim() || OPERATION_MAP.get(id)?.label || id;
  },
  rename(c: GodModeConfig, id: string, label: string): GodModeConfig {
    if (!OPERATION_MAP.has(id)) return c;
    const labels = { ...c.labels };
    if (label.trim() && label.trim() !== OPERATION_MAP.get(id)!.label) labels[id] = label.trim().slice(0, 60);
    else delete labels[id];
    return { ...c, labels };
  },
  toggleFavourite(c: GodModeConfig, id: string): GodModeConfig {
    return { ...c, favourites: c.favourites.includes(id) ? c.favourites.filter((f) => f !== id) : [...c.favourites, id] };
  },
};

// ---------------- execution + log ----------------

export interface GodLogEntry { id: string; at: string; opId: string; label: string; access: Access; table?: string; recordId?: string; ok: boolean; summary: string; durationMs: number; affected?: string[] }

export const GodModeService = {
  /** Never runs a write operation without an explicit confirmation flag. Every run is logged. */
  async execute(op: GodOperation, ctx: OpContext, opts: { confirmed?: boolean; label?: string } = {}): Promise<OpResult> {
    if (op.access === 'write' && !opts.confirmed) throw new ConfirmationRequiredError(op.id);
    const started = performance.now();
    let result: OpResult;
    try {
      for (const n of op.needs) {
        if (n === 'table') need(ctx.table, 'Table');
        if (n === 'record') need(ctx.recordId, 'Record id');
      }
      result = await op.run(ctx);
    } catch (e) {
      result = { ok: false, summary: (e as Error).message };
    }
    const entry: GodLogEntry = { id: newId(), at: new Date().toISOString(), opId: op.id, label: opts.label ?? op.label, access: op.access, table: ctx.table, recordId: ctx.recordId, ok: result.ok, summary: result.summary.slice(0, 300), durationMs: Math.round(performance.now() - started), affected: result.affected };
    await StorageService.update<GodLogEntry[]>(GOD_LOG_KEY, [], (l) => [entry, ...l].slice(0, 100));
    return result;
  },
  log: () => StorageService.get<GodLogEntry[]>(GOD_LOG_KEY, []),
  clearLog: () => StorageService.set(GOD_LOG_KEY, []),
};
