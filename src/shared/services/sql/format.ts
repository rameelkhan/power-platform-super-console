/** A small SQL formatter: clause keywords on their own line. Never changes tokens other than keyword case. */
import { tokenize, type Token } from './lexer';

export const SQL_KEYWORDS = [
  'select', 'distinct', 'top', 'from', 'inner', 'left', 'outer', 'join', 'on', 'where', 'and', 'or', 'not', 'in', 'between', 'like', 'is', 'null',
  'group', 'order', 'by', 'asc', 'desc', 'limit', 'as', 'insert', 'into', 'values', 'update', 'set', 'delete', 'count', 'sum', 'avg', 'min', 'max', 'true', 'false',
];
const KEYWORDS = new Set(SQL_KEYWORDS);
const word = (t: Token | undefined) => (t?.type === 'word' ? t.value.toLowerCase() : '');

export function formatSql(sql: string): string {
  const tokens = tokenize(sql).filter((t) => t.type !== 'eof');
  let out = '';
  let depth = 0;
  let clause = '';
  let between = false;
  let lineStart = true;
  const newline = (indent = 0) => {
    out = out.replace(/[ \t]+$/, '');
    if (out && !out.endsWith('\n')) out += '\n';
    out += '  '.repeat(indent);
    lineStart = true;
  };
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1];
    const w = word(t);
    const text = KEYWORDS.has(w) ? w.toUpperCase() : t.raw;
    if (depth === 0) {
      const startsJoin = (w === 'inner' || w === 'left') || (w === 'join' && !['inner', 'left', 'outer'].includes(word(prev)));
      if (['select', 'from', 'where', 'limit', 'values', 'set'].includes(w) || (w === 'group' || w === 'order') || startsJoin || (w === 'delete' && i > 0)) {
        if (!(w === 'from' && word(prev) === 'delete')) newline();
        clause = w;
      } else if ((w === 'and' && !between) || w === 'or') newline(1);
    }
    if (w === 'between') between = true;
    else if (w === 'and') between = false;

    const tight = t.value === ',' || t.value === ')' || t.value === '.' || t.value === ';' || prev?.value === '.' || prev?.value === '(' && prev.type === 'punct';
    const call = t.value === '(' && ['count', 'sum', 'avg', 'min', 'max', 'year', 'quarter', 'month', 'week', 'day'].includes(word(prev));
    if (!lineStart && !(tight && t.type === 'punct') && !(prev?.type === 'punct' && (prev.value === '.' || prev.value === '(')) && !call) out += ' ';
    out += text;
    lineStart = false;

    if (t.type === 'punct' && t.value === '(') depth++;
    if (t.type === 'punct' && t.value === ')') depth--;
    if (t.type === 'comment' && t.raw.startsWith('--')) newline();
    else if (t.type === 'punct' && t.value === ',' && depth === 0 && (clause === 'select' || clause === 'set' || clause === 'values')) newline(1);
  });
  return out.trim();
}
