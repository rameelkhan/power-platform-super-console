/** Editor suggestions: tables after FROM / JOIN / UPDATE / INTO, columns elsewhere. Pure apart from the provider. */
import { SQL_KEYWORDS } from './format';

export interface SqlCompletionProvider {
  tables(): Promise<string[]>;
  columns(table: string): Promise<{ name: string; type: string; label: string }[]>;
}

export interface SqlSuggestion { label: string; kind: 'table' | 'column' | 'keyword'; detail?: string }

const NOT_ALIAS = new Set(['on', 'where', 'inner', 'left', 'join', 'order', 'group', 'set', 'values', 'limit']);

/** Tables mentioned in the statement, with their aliases. */
export function referencedTables(sql: string): { table: string; alias: string }[] {
  const out: { table: string; alias: string }[] = [];
  const re = /\b(?:from|join|update|into)\s+\[?([A-Za-z_][\w]*)\]?(?!\s*\.)(?:\s+(?:as\s+)?\[?([A-Za-z_]\w*)\]?)?/gi;
  for (const m of sql.matchAll(re)) {
    const table = m[1].toLowerCase();
    const alias = m[2] && !NOT_ALIAS.has(m[2].toLowerCase()) ? m[2].toLowerCase() : table;
    out.push({ table, alias });
  }
  return out;
}

export async function completeSql(sql: string, offset: number, provider: SqlCompletionProvider): Promise<SqlSuggestion[]> {
  const before = sql.slice(0, offset);
  const columnsOf = async (table: string): Promise<SqlSuggestion[]> =>
    (await provider.columns(table)).map((c) => ({ label: c.name, kind: 'column', detail: `${c.type}${c.label ? ` · ${c.label}` : ''}` }));

  if (/\b(?:from|join|update|into)\s+\[?\w*$/i.test(before)) return (await provider.tables()).map((t) => ({ label: t, kind: 'table' }));
  const refs = referencedTables(sql);
  const dotted = before.match(/([A-Za-z_]\w*)\.\w*$/);
  if (dotted) {
    const ref = refs.find((r) => r.alias === dotted[1].toLowerCase());
    return ref ? columnsOf(ref.table) : [];
  }
  const seen = new Set<string>();
  const columns = (await Promise.all([...new Set(refs.map((r) => r.table))].map(columnsOf))).flat().filter((c) => !seen.has(c.label) && seen.add(c.label));
  return [...columns, ...SQL_KEYWORDS.map((k): SqlSuggestion => ({ label: k.toUpperCase(), kind: 'keyword' }))];
}

/** The provider of the SQL tool that currently has focus (the editor registers suggestions globally). */
let active: SqlCompletionProvider | null = null;
export const setSqlCompletionProvider = (p: SqlCompletionProvider | null) => { active = p; };
export const sqlCompletionProvider = () => active;
