import type { CrmPageContext } from '../../shared/types/environment';

/** Tools that read a table (and, where it makes sense, a record id) from their parameters. */
const TAKES_ENTITY = new Set([
  'access-checker', 'audit-history', 'table-automation', 'record-cloner', 'email-template-properties', 'option-sets', 'polymorphic-lookups',
  'pp-table-permissions', 'open-record', 'record-editor', 'all-attributes', 'json-record-writer', 'table-role-permissions', 'table-user-access',
  'open-list', 'fetchxml-builder', 'bulk-fetchxml', 'compare', 'logical-names', 'column-metadata', 'command-bar',
]);
const TAKES_ID = new Set(['audit-history', 'access-checker', 'record-cloner', 'open-record', 'record-editor', 'all-attributes', 'compare']);

/** What to do on a record, most useful first. */
export const RECORD_TOOLS = ['all-attributes', 'find-on-form', 'audit-history', 'compare', 'record-cloner', 'debug-switches', 'command-bar', 'column-metadata', 'access-checker', 'table-automation'];
/** What to do on a list of records. */
export const LIST_TOOLS = ['bulk-fetchxml', 'fetchxml-builder', 'sql-query', 'open-list', 'record-editor', 'command-bar', 'column-metadata', 'logical-names', 'table-role-permissions', 'table-automation'];

/** Parameters that point `tool` at a table or record. Undefined when the tool takes none, so it is not opened twice for nothing. */
export function targetParams(tool: string, entity?: string, id?: string): Record<string, string> | undefined {
  if (!entity) return undefined;
  if (tool === 'sql-query') return { sql: `SELECT TOP 50 * FROM ${entity}` };
  if (!TAKES_ENTITY.has(tool)) return undefined;
  return id && TAKES_ID.has(tool) ? { entity, id } : { entity };
}

export interface ContextTools { kind: 'record' | 'list'; title: string; entity: string; id?: string; tools: string[] }

/** The tools that fit the page open in the CRM tab: record tools on a record, query and bulk tools on a list. Null elsewhere. */
export function contextTools(ctx: CrmPageContext | null | undefined, envId: string | undefined): ContextTools | null {
  if (!ctx?.isCrmPage || !envId || ctx.origin !== envId || !ctx.entityName) return null;
  if (ctx.recordId) return { kind: 'record', title: 'On this record', entity: ctx.entityName, id: ctx.recordId, tools: RECORD_TOOLS };
  return { kind: 'list', title: `With the ${ctx.entityName} table`, entity: ctx.entityName, tools: LIST_TOOLS };
}
