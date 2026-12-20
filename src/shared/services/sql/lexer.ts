/** SQL tokenizer for SQL4CDS-Lite. Comments are kept so the formatter does not lose them. */

export type TokenType = 'word' | 'quoted' | 'string' | 'number' | 'punct' | 'comment' | 'eof';

export interface Token {
  type: TokenType;
  /** Unquoted / unescaped value. */
  value: string;
  /** Source text. */
  raw: string;
  pos: number;
}

export class SqlError extends Error {
  readonly pos?: number;
  /** An alternative way to get the same result, when one exists. */
  readonly hint?: string;
  constructor(message: string, opts: { pos?: number; hint?: string; name?: string } = {}) {
    super(message);
    this.name = opts.name ?? 'SqlError';
    this.pos = opts.pos;
    this.hint = opts.hint;
  }
}

const TWO_CHAR = new Set(['<=', '>=', '<>', '!=', '||', '+=', '-=']);
const ONE_CHAR = new Set(['(', ')', ',', '.', '=', '<', '>', '*', ';', '+', '-', '/', '%']);

export function tokenize(sql: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const fail = (message: string, pos: number): never => {
    throw new SqlError(message, { pos });
  };
  const push = (type: TokenType, value: string, start: number) => out.push({ type, value, raw: sql.slice(start, i), pos: start });

  /** Read up to the closing quote; a doubled quote is an escaped quote. */
  const quoted = (close: string, start: number): string => {
    let v = '';
    for (;;) {
      if (i >= sql.length) return fail(`Unterminated ${close === "'" ? 'string' : 'identifier'}.`, start);
      if (sql[i] === close) {
        if (sql[i + 1] === close) {
          v += close;
          i += 2;
          continue;
        }
        i++;
        return v;
      }
      v += sql[i++];
    }
  };

  while (i < sql.length) {
    const c = sql[i];
    const start = i;
    if (/\s/.test(c)) {
      i++;
    } else if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      push('comment', sql.slice(start, i).trimEnd(), start);
    } else if (c === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      if (end < 0) fail('Unterminated comment.', start);
      i = end + 2;
      push('comment', sql.slice(start, i), start);
    } else if (c === "'" || ((c === 'N' || c === 'n') && sql[i + 1] === "'")) {
      i += c === "'" ? 1 : 2;
      const v = quoted("'", start);
      push('string', v, start);
    } else if (c === '[' || c === '"') {
      i++;
      const v = quoted(c === '[' ? ']' : '"', start);
      push('quoted', v, start);
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      while (/[0-9.]/.test(sql[i] ?? '')) i++;
      if (/[eE]/.test(sql[i] ?? '')) {
        i++;
        if (/[+-]/.test(sql[i] ?? '')) i++;
        while (/[0-9]/.test(sql[i] ?? '')) i++;
      }
      const v = sql.slice(start, i);
      if (!Number.isFinite(Number(v)) || /[A-Za-z_]/.test(sql[i] ?? '')) fail(`Invalid number or unquoted value near "${sql.slice(start, i + 8)}". Text, dates and GUIDs must be in single quotes.`, start);
      push('number', v, start);
    } else if (/[\p{L}_@#]/u.test(c)) {
      while (/[\p{L}\p{N}_$#@]/u.test(sql[i] ?? '')) i++;
      push('word', sql.slice(start, i), start);
    } else if (TWO_CHAR.has(sql.slice(i, i + 2))) {
      i += 2;
      push('punct', sql.slice(start, i), start);
    } else if (ONE_CHAR.has(c)) {
      i++;
      push('punct', c, start);
    } else fail(`Unexpected character "${c}".`, start);
  }
  out.push({ type: 'eof', value: '', raw: '', pos: sql.length });
  return out;
}

/** "line 2, column 7" for a character offset. */
export function positionText(sql: string, pos: number): string {
  const before = sql.slice(0, pos).split('\n');
  return `line ${before.length}, column ${before[before.length - 1].length + 1}`;
}
