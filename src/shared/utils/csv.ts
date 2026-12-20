/** RFC 4180 CSV helpers. Output includes a UTF-8 BOM so Excel opens it correctly. */

/** Stored value or GUID first, then the table name. */
const COMPANIONS = ['__value', '__id', '__table'];

/**
 * Puts `col__value` / `col__id` / `col__table` right after `col` (the label). Without this a
 * companion that is empty in the first row would end up at the far end of the file.
 */
function keepCompanionsTogether(keys: string[]): string[] {
  const all = new Set(keys);
  const isCompanion = (k: string) => COMPANIONS.some((s) => k.endsWith(s) && all.has(k.slice(0, -s.length)));
  return keys.filter((k) => !isCompanion(k)).flatMap((k) => [k, ...COMPANIONS.map((s) => k + s).filter((c) => all.has(c))]);
}

/** Moves the listed keys, in that order, to the front of an export row (name before GUID before table). */
export function orderKeys(row: object, first: string[]): Record<string, unknown> {
  const source = row as Record<string, unknown>;
  const keys = [...first.filter((k) => k in source), ...Object.keys(source).filter((k) => !first.includes(k))];
  return Object.fromEntries(keys.map((k) => [k, source[k]]));
}
export function toCsv(rows: Record<string, unknown>[], columns?: string[]): string {
  const cols = columns ?? keepCompanionsTogether(Array.from(rows.reduce((s, r) => { Object.keys(r).forEach((k) => s.add(k)); return s; }, new Set<string>())));
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map(esc).join(',')];
  for (const r of rows) lines.push(cols.map((c) => esc(r[c])).join(','));
  return lines.join('\r\n');
}

export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (inQuotes) throw new Error('CSV parse error: unterminated quoted field');
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

/** Parse CSV into objects keyed by header row. */
export function parseCsvObjects(text: string): { headers: string[]; rows: Record<string, string>[] } {
  const [headers = [], ...data] = parseCsv(text);
  return {
    headers,
    rows: data.map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? '']))),
  };
}
