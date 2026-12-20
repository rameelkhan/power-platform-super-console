/**
 * Recursive-descent parser for the SQL subset PPSC supports. Anything outside
 * the subset is rejected with the reason and, where one exists, an alternative.
 * No Dataverse access here.
 */
import { SqlError, tokenize, type Token } from './lexer';

export type AggregateFn = 'count' | 'sum' | 'avg' | 'min' | 'max';
export type DatePart = 'year' | 'quarter' | 'month' | 'week' | 'day';
export type CompareOp = '=' | '<>' | '<' | '>' | '<=' | '>=';

export interface ColumnRef { table?: string; name: string; pos: number }
export type Literal = { kind: 'string' | 'number' | 'boolean' | 'null'; value: string; pos: number };
export type Operand = Literal | { kind: 'column'; ref: ColumnRef; pos: number };

export type Expr =
  | { type: 'and'; items: Expr[] }
  | { type: 'or'; items: Expr[] }
  | { type: 'not'; item: Expr }
  | { type: 'compare'; column: ColumnRef; op: CompareOp; value: Operand }
  | { type: 'null'; column: ColumnRef; not: boolean }
  | { type: 'in'; column: ColumnRef; values: Literal[]; not: boolean }
  | { type: 'between'; column: ColumnRef; from: Literal; to: Literal; not: boolean }
  | { type: 'like'; column: ColumnRef; pattern: Literal; not: boolean }
  /** FETCH_OP(column, 'operator', values…): a FetchXML operator SQL has no word for. */
  | { type: 'fetchop'; column: ColumnRef; operator: string; values: Literal[] };

export type ValueExpr =
  | { type: 'column'; ref: ColumnRef }
  | { type: 'aggregate'; fn: AggregateFn; column: ColumnRef | null; distinct: boolean; pos: number }
  | { type: 'datepart'; part: DatePart; ref: ColumnRef };

export type SelectItem = { type: 'star'; table?: string; pos: number } | (ValueExpr & { alias?: string });
export interface TableRef { schema?: string; name: string; alias?: string; pos: number }
export interface Join { type: 'inner' | 'left'; table: TableRef; on: Expr }
export interface OrderItem { expr: ValueExpr; descending: boolean }

export interface SelectStatement {
  kind: 'select';
  distinct: boolean;
  top?: number;
  items: SelectItem[];
  from: TableRef;
  joins: Join[];
  where?: Expr;
  groupBy: ValueExpr[];
  orderBy: OrderItem[];
}
export interface InsertStatement { kind: 'insert'; table: TableRef; columns: ColumnRef[]; rows: Literal[][] }
export interface UpdateStatement { kind: 'update'; table: TableRef; set: { column: ColumnRef; value: Literal }[]; where?: Expr }
export interface DeleteStatement { kind: 'delete'; table: TableRef; where?: Expr }
export type Statement = SelectStatement | InsertStatement | UpdateStatement | DeleteStatement;

const AGGREGATE_FNS = new Set(['count', 'sum', 'avg', 'min', 'max']);
const DATE_PARTS = new Set(['year', 'quarter', 'month', 'week', 'day']);
/** Words that end a table/column alias position. */
export const RESERVED_WORDS = new Set([
  'select', 'from', 'where', 'group', 'order', 'by', 'having', 'limit', 'offset', 'join', 'inner', 'left', 'right', 'full', 'cross', 'outer',
  'on', 'and', 'or', 'not', 'union', 'except', 'intersect', 'as', 'asc', 'desc', 'set', 'values', 'insert', 'update', 'delete', 'into',
  'top', 'distinct', 'is', 'null', 'in', 'between', 'like', 'exists', 'case', 'when', 'then', 'else', 'end', 'for', 'option', 'with', 'apply',
]);

/** Constructs that parse as SQL but cannot be translated, with the reason and the alternative. */
const UNSUPPORTED: Record<string, [string, string?]> = {
  union: ['UNION / EXCEPT / INTERSECT: FetchXML runs one query over one root table and cannot combine result sets.', 'Run each query separately and combine the CSV exports.'],
  except: ['EXCEPT: FetchXML cannot subtract one result set from another.', 'For "rows with no related row" use LEFT JOIN … WHERE joined.column IS NULL.'],
  intersect: ['INTERSECT: FetchXML cannot intersect result sets.', 'Use an INNER JOIN on the shared key.'],
  having: ['HAVING: FetchXML cannot filter on an aggregate result.', 'Order by the aggregate (ORDER BY alias DESC) and read the top groups, or filter the exported CSV.'],
  offset: ['OFFSET: Dataverse pages with a paging cookie and cannot skip to an arbitrary row.', 'Narrow the WHERE clause or sort and use TOP.'],
  right: ['RIGHT JOIN: FetchXML only has inner and left outer links.', 'Swap the two tables and use LEFT JOIN.'],
  full: ['FULL JOIN: FetchXML only has inner and left outer links.', 'Run two LEFT JOIN queries and combine the results.'],
  cross: ['CROSS JOIN / CROSS APPLY: FetchXML links need a join condition.'],
  apply: ['APPLY has no FetchXML equivalent.'],
  case: ['CASE: FetchXML returns stored columns only; it has no computed expressions.', 'Export to CSV and compute there, or create a calculated / formula column in Dataverse.'],
  exists: ['EXISTS / subqueries are not translated.', 'Use INNER JOIN (exists) or LEFT JOIN … WHERE joined.column IS NULL (not exists).'],
  subquery: ['Subqueries are not translated.', 'Use a JOIN, or run the inner query first and paste its values into an IN (…) list.'],
  function: ['Functions and computed expressions are not translated (only COUNT, SUM, AVG, MIN, MAX, and YEAR/QUARTER/MONTH/WEEK/DAY for grouping).', 'Export to CSV and compute there, or use a formula column in Dataverse.'],
  arithmetic: ['Arithmetic and string concatenation are not translated: FetchXML cannot compute values.', 'Run a SELECT and compute outside, or use a formula column.'],
  insertselect: ['INSERT … SELECT is not supported.', 'Use the Data Migrator to copy records between tables or environments.'],
  updatefrom: ['UPDATE / DELETE with FROM or JOIN is not supported.', 'SELECT the matching ids first, then use WHERE <primary key> IN (…).'],
  ddl: ['Schema statements (CREATE, ALTER, DROP, TRUNCATE) cannot run through the record API.', 'Change metadata in the maker portal or through solutions; delete rows with DELETE … WHERE.'],
  script: ['Scripting (DECLARE, EXEC, IF, WHILE, transactions, CTEs, MERGE) is not supported: PPSC runs one statement at a time and never sends SQL to the database.'],
};

export function unsupported(key: keyof typeof UNSUPPORTED, pos?: number): SqlError {
  const [message, hint] = UNSUPPORTED[key];
  return new SqlError(`Not supported — ${message}`, { pos, hint, name: 'UnsupportedSql' });
}

const SCRIPT_WORDS = new Set(['declare', 'exec', 'execute', 'begin', 'commit', 'rollback', 'if', 'while', 'with', 'merge', 'use', 'set', 'go', 'print']);
const DDL_WORDS = new Set(['create', 'alter', 'drop', 'truncate', 'grant', 'revoke']);

class Parser {
  private i = 0;
  constructor(private readonly tokens: Token[]) {}

  private get t() { return this.tokens[this.i]; }
  private peek(n = 1) { return this.tokens[Math.min(this.i + n, this.tokens.length - 1)]; }
  private next() { return this.tokens[this.i < this.tokens.length - 1 ? this.i++ : this.i]; }
  private isWord(w: string, t: Token = this.t) { return t.type === 'word' && t.value.toLowerCase() === w; }
  private isPunct(p: string, t: Token = this.t) { return t.type === 'punct' && t.value === p; }
  private eatWord(w: string) { return this.isWord(w) ? (this.next(), true) : false; }
  private eatPunct(p: string) { return this.isPunct(p) ? (this.next(), true) : false; }

  private fail(expected: string): never {
    const t = this.t;
    const word = t.value.toLowerCase();
    if (t.type === 'word' && word in UNSUPPORTED) throw unsupported(word, t.pos);
    if (t.type === 'punct' && ['+', '-', '/', '%', '||', '+=', '-=', '*'].includes(t.value)) throw unsupported('arithmetic', t.pos);
    throw new SqlError(`Expected ${expected} but found ${t.type === 'eof' ? 'the end of the statement' : `"${t.raw}"`}.`, { pos: t.pos });
  }

  private expectWord(w: string) { if (!this.eatWord(w)) this.fail(w.toUpperCase()); }
  private expectPunct(p: string) { if (!this.eatPunct(p)) this.fail(`"${p}"`); }

  private identifier(what = 'a name'): { name: string; pos: number } {
    const t = this.t;
    if (t.type === 'quoted' || (t.type === 'word' && !RESERVED_WORDS.has(t.value.toLowerCase()))) {
      this.next();
      if (!t.value) throw new SqlError('Empty identifier.', { pos: t.pos });
      return { name: t.value, pos: t.pos };
    }
    return this.fail(what);
  }

  private optionalAlias(): string | undefined {
    if (this.eatWord('as')) {
      if (this.t.type === 'string') return this.next().value;
      return this.identifier('an alias').name;
    }
    const t = this.t;
    if (t.type === 'quoted' || (t.type === 'word' && !RESERVED_WORDS.has(t.value.toLowerCase()))) return this.next().value;
    return undefined;
  }

  private tableRef(withAlias: boolean): TableRef {
    if (this.isPunct('(')) throw unsupported('subquery', this.t.pos);
    const first = this.identifier('a table name');
    let schema: string | undefined;
    let name = first.name;
    while (this.eatPunct('.')) {
      schema = name;
      name = this.identifier('a table name').name;
    }
    return { schema: schema?.toLowerCase(), name: name.toLowerCase(), pos: first.pos, alias: withAlias ? this.optionalAlias() : undefined };
  }

  private columnRef(): ColumnRef {
    const first = this.identifier('a column name');
    if (this.isPunct('(')) throw unsupported('function', first.pos);
    if (this.eatPunct('.')) {
      const col = this.identifier('a column name');
      return { table: first.name.toLowerCase(), name: col.name.toLowerCase(), pos: first.pos };
    }
    return { name: first.name.toLowerCase(), pos: first.pos };
  }

  private literal(): Literal {
    const t = this.t;
    if (t.type === 'string') { this.next(); return { kind: 'string', value: t.value, pos: t.pos }; }
    if (t.type === 'number') { this.next(); return { kind: 'number', value: t.value, pos: t.pos }; }
    if ((this.isPunct('-') || this.isPunct('+')) && this.peek().type === 'number') {
      this.next();
      const n = this.next();
      return { kind: 'number', value: t.value === '-' ? `-${n.value}` : n.value, pos: t.pos };
    }
    if (this.eatWord('null')) return { kind: 'null', value: '', pos: t.pos };
    if (this.eatWord('true')) return { kind: 'boolean', value: '1', pos: t.pos };
    if (this.eatWord('false')) return { kind: 'boolean', value: '0', pos: t.pos };
    if (this.isPunct('(')) throw unsupported('subquery', t.pos);
    if (t.type === 'word' && this.isPunct('(', this.peek())) throw unsupported('function', t.pos);
    return this.fail('a value (\'text\', number or NULL)');
  }

  /** After a value, an arithmetic operator means an expression. */
  private noArithmetic() {
    if (this.t.type === 'punct' && ['+', '-', '/', '%', '||', '*'].includes(this.t.value)) throw unsupported('arithmetic', this.t.pos);
  }

  private valueExpr(): ValueExpr {
    const t = this.t;
    if (t.type === 'word' && this.isPunct('(', this.peek())) {
      const fn = t.value.toLowerCase();
      if (AGGREGATE_FNS.has(fn)) {
        this.next();
        this.next();
        let distinct = false;
        let column: ColumnRef | null = null;
        if (fn === 'count' && (this.eatPunct('*') || (this.t.type === 'number' && this.next()))) column = null;
        else {
          distinct = this.eatWord('distinct');
          column = this.columnRef();
          this.noArithmetic();
        }
        this.expectPunct(')');
        if (distinct && fn !== 'count') throw new SqlError(`Not supported — ${fn.toUpperCase()}(DISTINCT …): FetchXML only supports DISTINCT inside COUNT.`, { pos: t.pos, name: 'UnsupportedSql' });
        return { type: 'aggregate', fn: fn as AggregateFn, column, distinct, pos: t.pos };
      }
      if (DATE_PARTS.has(fn)) {
        this.next();
        this.next();
        const ref = this.columnRef();
        this.expectPunct(')');
        return { type: 'datepart', part: fn as DatePart, ref };
      }
      throw unsupported('function', t.pos);
    }
    if (t.type === 'string' || t.type === 'number') throw unsupported('function', t.pos);
    if (this.isPunct('(')) throw unsupported(this.isWord('select', this.peek()) ? 'subquery' : 'arithmetic', t.pos);
    if (this.isWord('case')) throw unsupported('case', t.pos);
    return { type: 'column', ref: this.columnRef() };
  }

  private selectItem(): SelectItem {
    const t = this.t;
    if (this.eatPunct('*')) return { type: 'star', pos: t.pos };
    if ((t.type === 'word' || t.type === 'quoted') && this.isPunct('.', this.peek()) && this.isPunct('*', this.peek(2))) {
      this.next(); this.next(); this.next();
      return { type: 'star', table: t.value.toLowerCase(), pos: t.pos };
    }
    const expr = this.valueExpr();
    this.noArithmetic();
    return { ...expr, alias: this.optionalAlias() };
  }

  expr(): Expr {
    const items = [this.andExpr()];
    while (this.eatWord('or')) items.push(this.andExpr());
    return items.length === 1 ? items[0] : { type: 'or', items };
  }

  private andExpr(): Expr {
    const items = [this.notExpr()];
    while (this.eatWord('and')) items.push(this.notExpr());
    return items.length === 1 ? items[0] : { type: 'and', items };
  }

  private notExpr(): Expr {
    if (this.eatWord('not')) return { type: 'not', item: this.notExpr() };
    if (this.isPunct('(')) {
      if (this.isWord('select', this.peek())) throw unsupported('subquery', this.t.pos);
      this.next();
      const e = this.expr();
      this.expectPunct(')');
      return e;
    }
    return this.predicate();
  }

  private predicate(): Expr {
    if (this.isWord('exists')) throw unsupported('exists', this.t.pos);
    if (this.isWord('fetch_op') && this.isPunct('(', this.peek())) return this.fetchOp();
    // value <op> column → flipped to column <op> value
    if (this.t.type === 'string' || this.t.type === 'number') {
      const value = this.literal();
      const op = this.compareOp();
      const column = this.columnRef();
      const flip: Record<CompareOp, CompareOp> = { '=': '=', '<>': '<>', '<': '>', '>': '<', '<=': '>=', '>=': '<=' };
      return { type: 'compare', column, op: flip[op], value };
    }
    const column = this.columnRef();
    this.noArithmetic();
    if (this.eatWord('is')) {
      const not = this.eatWord('not');
      this.expectWord('null');
      return { type: 'null', column, not };
    }
    const not = this.eatWord('not');
    if (this.eatWord('in')) {
      this.expectPunct('(');
      if (this.isWord('select')) throw unsupported('subquery', this.t.pos);
      const values = [this.literal()];
      while (this.eatPunct(',')) values.push(this.literal());
      this.expectPunct(')');
      return { type: 'in', column, values, not };
    }
    if (this.eatWord('between')) {
      const from = this.literal();
      this.expectWord('and');
      return { type: 'between', column, from, to: this.literal(), not };
    }
    if (this.eatWord('like')) {
      const pattern = this.literal();
      if (this.isWord('escape')) throw new SqlError('Not supported — LIKE … ESCAPE. Escape a wildcard with brackets instead, e.g. \'50[%]\'.', { pos: this.t.pos, name: 'UnsupportedSql' });
      return { type: 'like', column, pattern, not };
    }
    if (not) this.fail('IN, BETWEEN or LIKE');
    const op = this.compareOp();
    if ((this.t.type === 'word' || this.t.type === 'quoted') && !['null', 'true', 'false'].includes(this.t.value.toLowerCase())) {
      const pos = this.t.pos;
      return { type: 'compare', column, op, value: { kind: 'column', ref: this.columnRef(), pos } };
    }
    const value = this.literal();
    this.noArithmetic();
    return { type: 'compare', column, op, value };
  }

  private fetchOp(): Expr {
    this.next();
    this.next();
    const column = this.columnRef();
    this.expectPunct(',');
    const op = this.literal();
    if (op.kind !== 'string' || !/^[a-z][a-z0-9-]*$/.test(op.value)) throw new SqlError("FETCH_OP needs a FetchXML operator name in quotes, e.g. 'last-x-days'.", { pos: op.pos });
    const values: Literal[] = [];
    while (this.eatPunct(',')) values.push(this.literal());
    this.expectPunct(')');
    return { type: 'fetchop', column, operator: op.value, values };
  }

  private compareOp(): CompareOp {
    const t = this.t;
    if (t.type === 'punct' && ['=', '<>', '!=', '<', '>', '<=', '>='].includes(t.value)) {
      this.next();
      return (t.value === '!=' ? '<>' : t.value) as CompareOp;
    }
    return this.fail('a comparison operator, IS, IN, BETWEEN or LIKE');
  }

  private positiveInt(what: string): number {
    const paren = this.eatPunct('(');
    const t = this.t;
    if (t.type !== 'number' || !/^\d+$/.test(t.value) || Number(t.value) < 1) this.fail(`a positive whole number after ${what}`);
    this.next();
    if (paren) this.expectPunct(')');
    return Number(t.value);
  }

  private select(): SelectStatement {
    let distinct = false;
    let top: number | undefined;
    if (this.eatWord('distinct')) distinct = true;
    else this.eatWord('all');
    if (this.eatWord('top')) {
      top = this.positiveInt('TOP');
      if (this.isWord('percent') || this.isWord('with')) throw new SqlError('Not supported — TOP … PERCENT / WITH TIES have no FetchXML equivalent.', { pos: this.t.pos, name: 'UnsupportedSql' });
    }
    const items = [this.selectItem()];
    while (this.eatPunct(',')) items.push(this.selectItem());
    if (this.isWord('into')) throw unsupported('insertselect', this.t.pos);
    this.expectWord('from');
    const from = this.tableRef(true);
    if (this.isPunct(',')) throw new SqlError('Not supported — comma-separated tables in FROM. Use JOIN … ON …', { pos: this.t.pos, name: 'UnsupportedSql' });
    const joins: Join[] = [];
    for (;;) {
      let type: 'inner' | 'left';
      if (this.eatWord('inner')) type = 'inner';
      else if (this.eatWord('left')) { this.eatWord('outer'); type = 'left'; }
      else if (this.isWord('join')) type = 'inner';
      else if (this.isWord('right') || this.isWord('full') || this.isWord('cross')) throw unsupported(this.t.value.toLowerCase(), this.t.pos);
      else break;
      this.expectWord('join');
      const table = this.tableRef(true);
      this.expectWord('on');
      joins.push({ type, table, on: this.expr() });
    }
    const where = this.eatWord('where') ? this.expr() : undefined;
    const groupBy: ValueExpr[] = [];
    if (this.eatWord('group')) {
      this.expectWord('by');
      do groupBy.push(this.valueExpr()); while (this.eatPunct(','));
    }
    if (this.isWord('having')) throw unsupported('having', this.t.pos);
    const orderBy: OrderItem[] = [];
    if (this.eatWord('order')) {
      this.expectWord('by');
      do {
        const expr = this.valueExpr();
        const descending = this.eatWord('desc');
        if (!descending) this.eatWord('asc');
        orderBy.push({ expr, descending });
      } while (this.eatPunct(','));
    }
    if (this.isWord('limit')) {
      const pos = this.next().pos;
      if (top !== undefined) throw new SqlError('Use either TOP or LIMIT, not both.', { pos });
      top = this.positiveInt('LIMIT');
      if (this.isPunct(',')) throw unsupported('offset', this.t.pos);
    }
    return { kind: 'select', distinct, top, items, from, joins, where, groupBy, orderBy };
  }

  private insert(): InsertStatement {
    this.eatWord('into');
    const table = this.tableRef(false);
    if (!this.isPunct('(')) this.fail('a column list: INSERT INTO table (column, …) VALUES (…)');
    this.next();
    const columns = [this.columnRef()];
    while (this.eatPunct(',')) columns.push(this.columnRef());
    this.expectPunct(')');
    if (this.isWord('select') || this.isPunct('(')) throw unsupported('insertselect', this.t.pos);
    this.expectWord('values');
    const rows: Literal[][] = [];
    do {
      const pos = this.t.pos;
      this.expectPunct('(');
      const row = [this.literal()];
      this.noArithmetic();
      while (this.eatPunct(',')) { row.push(this.literal()); this.noArithmetic(); }
      this.expectPunct(')');
      if (row.length !== columns.length) throw new SqlError(`INSERT lists ${columns.length} column(s) but this VALUES row has ${row.length}.`, { pos });
      rows.push(row);
    } while (this.eatPunct(','));
    return { kind: 'insert', table, columns, rows };
  }

  private update(): UpdateStatement {
    const table = this.tableRef(false);
    this.expectWord('set');
    const set: UpdateStatement['set'] = [];
    do {
      const column = this.columnRef();
      this.expectPunct('=');
      if ((this.t.type === 'word' || this.t.type === 'quoted') && !['null', 'true', 'false'].includes(this.t.value.toLowerCase())) throw unsupported(this.isPunct('(', this.peek()) ? 'function' : this.isWord('case') ? 'case' : 'arithmetic', this.t.pos);
      set.push({ column, value: this.literal() });
      this.noArithmetic();
    } while (this.eatPunct(','));
    if (this.isWord('from') || this.isWord('join')) throw unsupported('updatefrom', this.t.pos);
    return { kind: 'update', table, set, where: this.eatWord('where') ? this.expr() : undefined };
  }

  private delete(): DeleteStatement {
    this.eatWord('from');
    const table = this.tableRef(false);
    if (this.isWord('from') || this.isWord('join') || this.isWord('inner') || this.isWord('left')) throw unsupported('updatefrom', this.t.pos);
    return { kind: 'delete', table, where: this.eatWord('where') ? this.expr() : undefined };
  }

  statement(): Statement {
    const t = this.t;
    if (t.type === 'eof') throw new SqlError('Enter a SQL statement.');
    let s: Statement;
    if (this.eatWord('select')) s = this.select();
    else if (this.eatWord('insert')) s = this.insert();
    else if (this.eatWord('update')) s = this.update();
    else if (this.eatWord('delete')) s = this.delete();
    else {
      const w = t.value.toLowerCase();
      if (DDL_WORDS.has(w)) throw unsupported('ddl', t.pos);
      if (SCRIPT_WORDS.has(w)) throw unsupported('script', t.pos);
      return this.fail('SELECT, INSERT, UPDATE or DELETE');
    }
    while (this.eatPunct(';'));
    if (this.t.type !== 'eof') {
      const w = this.t.value.toLowerCase();
      if (['select', 'insert', 'update', 'delete'].includes(w)) throw new SqlError('Only one statement can be run at a time.', { pos: this.t.pos });
      this.fail('the end of the statement');
    }
    return s;
  }
}

export function parseSql(sql: string): Statement {
  return new Parser(tokenize(sql).filter((t) => t.type !== 'comment')).statement();
}
