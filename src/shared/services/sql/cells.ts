/** How a SQL result value is shown and exported: both the readable form and the stored one. */
import type { FxCell } from '../fetchxml/FetchXmlQueryService';
import type { EditorKind } from '../recordEditor/types';

export interface CellView {
  text: string;
  /** Second line: table and GUID of a lookup, or the stored date. */
  detail?: string;
  /** Extra CSV columns, by suffix. */
  extra: Record<string, string>;
}

const CHOICES = new Set<EditorKind>(['choice', 'state', 'status', 'boolean']);
/** True when the formatted text is only the number with separators added. */
const sameNumber = (text: string, raw: number) => Number(text.replace(/[,\s\u00a0\u202f]/g, '')) === raw;

export function presentCell(cell: FxCell | undefined, kind?: EditorKind): CellView | null {
  if (!cell || cell.raw === null || cell.raw === undefined) return null;
  const { raw, text, lookup } = cell;
  if (lookup) {
    return { text: lookup.name ?? '(no name)', detail: `${lookup.entity || 'unknown table'} · ${lookup.id}`, extra: { id: lookup.id, table: lookup.entity } };
  }
  if (kind === 'image') return { text: '(image)', extra: {} };
  const stored = typeof raw === 'boolean' ? (raw ? '1' : '0') : typeof raw === 'object' ? JSON.stringify(raw) : String(raw);
  if (kind === 'multichoice') {
    const values = stored.split(',').map((v) => v.trim());
    const labels = text.split(';').map((v) => v.trim()).filter(Boolean);
    const paired = labels.length === values.length ? labels.map((l, i) => `${l} (${values[i]})`).join('; ') : `${text} (${stored})`;
    return { text: paired, extra: { label: labels.join('; '), value: values.join(',') } };
  }
  if (kind && CHOICES.has(kind)) return { text: `${text} (${stored})`, extra: { label: text, value: stored } };
  if (text === stored) return { text, extra: {} };
  if (kind === 'date' || kind === 'datetime') return { text, detail: stored, extra: { value: stored } };
  if (typeof raw === 'number' && sameNumber(text, raw)) return { text, extra: {} };
  // Money, durations, table type codes and anything else Dataverse formats.
  return { text: `${text} (${stored})`, extra: { value: stored } };
}

/** One CSV record: lookups become name, __id, __table; choices become label, __value. */
export function csvRecord(columns: string[], row: Record<string, FxCell>, kinds: Record<string, EditorKind | undefined>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of columns) {
    const view = presentCell(row[c], kinds[c]);
    const { label, ...extra } = view?.extra ?? {};
    // The plain readable value; the stored one goes into its own column.
    out[c] = label ?? (!view ? '' : row[c].lookup || kinds[c] === 'image' ? view.text : row[c].text);
    for (const [suffix, value] of Object.entries(extra)) out[`${c}__${suffix}`] = value;
  }
  return out;
}
