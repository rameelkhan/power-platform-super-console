import type { DataverseClient } from '../../dataverse/DataverseClient';
import { odataString } from '../../dataverse/DataverseClient';
import { base64ToUtf8 } from '../../utils/encoding';
import { normalizeGuid } from '../../utils/guid';
import { groupsOf, mapLimit } from '../../utils/parallel';
import type { AppAction } from '../CommandBarService';
import { isMicrosoftScript } from '../WebResourceService';
import { parseFormEvents } from './AutomationDiscoveryService';

/**
 * Which JavaScript works with a column? First the scripts that a table really uses are collected (forms, views, command
 * bar, and the libraries those scripts load), then their code is searched. Code is searched as text and never run.
 */

/** A script and one place that uses it. `name` is the web resource name; modern commands know only its id. */
export interface ScriptRef { name?: string; id?: string; where: string; /** The platform itself ties this script to this column. */ column?: string }
export interface ScriptFile { id: string; name: string; type: number; code: string; libraries: string[]; columns: { table: string; column: string }[] }
export type HitKind = 'attribute' | 'control' | 'query' | 'text' | 'code' | 'constant' | 'comment';
export interface ScriptHit { line: number; kind: HitKind; code: string; via?: string }

export const HIT_LABEL: Record<HitKind, string> = {
  attribute: 'getAttribute', control: 'getControl', query: 'query', text: 'column name in text', code: 'property', constant: 'through a constant', comment: 'comment',
};

const xml = (x: string) => new DOMParser().parseFromString(x || '<x/>', 'text/xml');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "$webresource:new_/a.js" and "/WebResources/new_/a.js" → "new_/a.js". */
export const scriptName = (raw: string | null | undefined) => (raw ?? '').trim().replace(/^\$webresource:/i, '').replace(/^\/?webresources\//i, '').split('?')[0];

// ---------------- where scripts are used ----------------

/** Libraries, event handlers and HTML web resources of a form. Pure. */
export function formScripts(formxml: string, form: string, formId: string): ScriptRef[] {
  const { libraries, handlers } = parseFormEvents(formxml, form, formId);
  const out: ScriptRef[] = [];
  for (const h of handlers) if (h.library) out.push({ name: scriptName(h.library), where: `Form “${form}”: ${h.event}${h.attribute ? ` of ${h.attribute}` : ''} runs ${h.functionName}${h.enabled ? '' : ' (switched off)'}`, ...(h.attribute ? { column: h.attribute.toLowerCase() } : {}) });
  for (const l of libraries) if (!out.some((o) => o.name?.toLowerCase() === scriptName(l.name).toLowerCase())) out.push({ name: scriptName(l.name), where: `Form “${form}”: library` });
  for (const u of Array.from(xml(formxml).getElementsByTagName('Url'))) {
    const page = scriptName(u.textContent);
    if (/\.html?$/i.test(page) && !/^https?:/i.test(page)) out.push({ name: page, where: `Form “${form}”: HTML web resource` });
  }
  return out;
}

/** Icon scripts of the columns of a view. Pure. */
export function viewScripts(layoutxml: string, view: string): ScriptRef[] {
  return Array.from(xml(layoutxml).getElementsByTagName('cell')).flatMap((c) => {
    const name = scriptName(c.getAttribute('imageproviderwebresource'));
    const column = (c.getAttribute('name') ?? '').toLowerCase();
    return name ? [{ name, column, where: `View “${view}”: icon of ${column} by ${c.getAttribute('imageproviderfunctionname') || '?'}` }] : [];
  });
}

export interface RibbonColumnUse { button: string; usage: string; confirmed: boolean }
const BAR: Record<string, string> = { form: 'form', homepagegrid: 'list', subgrid: 'sub-grid' };

/** Scripts of the classic command bar, and buttons whose own definition names the column. Pure. */
export function ribbonScripts(ribbon: string, attribute: string): { scripts: ScriptRef[]; buttons: RibbonColumnUse[] } {
  const doc = xml(ribbon);
  if (doc.querySelector('parsererror')) throw new Error('The ribbon definition could not be read.');
  const buttonsOf = new Map<string, string[]>();
  for (const e of Array.from(doc.querySelectorAll('UI [Command]'))) {
    if (!/^(Button|SplitButton|FlyoutAnchor|ToggleButton)$/.test(e.tagName)) continue;
    const id = e.getAttribute('Id') ?? '';
    const place = BAR[(/(?:^|\.)(Form|HomepageGrid|SubGrid)(?:\.|$)/i.exec(`${e.closest('Tab')?.getAttribute('Id') ?? ''}`) ?? /(?:^|\.)(Form|HomepageGrid|SubGrid)(?:\.|$)/i.exec(id))?.[1].toLowerCase() ?? ''];
    const label = [e.getAttribute('LabelText'), e.getAttribute('Alt')].find((l) => l && !l.startsWith('$')) ?? id;
    const command = e.getAttribute('Command')!;
    buttonsOf.set(command, [...(buttonsOf.get(command) ?? []), `“${label}”${place ? ` (${place})` : ''}`]);
  }
  const rules = new Map(Array.from(doc.querySelectorAll('RuleDefinitions > EnableRules > EnableRule, RuleDefinitions > DisplayRules > DisplayRule')).map((r) => [`${r.tagName}:${r.getAttribute('Id')}`, r]));
  const scripts: ScriptRef[] = [];
  const buttons: RibbonColumnUse[] = [];
  const word = columnWord(attribute);
  for (const c of Array.from(doc.querySelectorAll('CommandDefinitions > CommandDefinition'))) {
    const id = c.getAttribute('Id') ?? '';
    const named = buttonsOf.get(id);
    const label = [...new Set(named ?? [`command ${id}`])].join(', ');
    const parts: [Element, string][] = [[c, '']];
    for (const ref of Array.from(c.querySelectorAll('EnableRule, DisplayRule'))) { const def = rules.get(`${ref.tagName}:${ref.getAttribute('Id')}`); if (def) parts.push([def, ref.tagName === 'EnableRule' ? 'enable rule' : 'display rule']); }
    for (const [part, rule] of parts) {
      for (const js of Array.from(part.querySelectorAll('JavaScriptFunction, CustomRule'))) {
        const fn = js.getAttribute('FunctionName') ?? '?';
        const what = js.tagName === 'CustomRule' ? rule || 'enable rule' : 'click';
        const name = scriptName(js.getAttribute('Library'));
        if (name) scripts.push({ name, where: `Command bar ${label}: ${what} runs ${fn}` });
        if (Array.from(js.children).some((p) => word.test(p.getAttribute('Value') ?? ''))) buttons.push({ button: label, usage: `${what} passes the column name to ${fn}`, confirmed: false });
      }
      if (named) for (const v of Array.from(part.querySelectorAll('ValueRule'))) if (v.getAttribute('Field')?.toLowerCase() === attribute) buttons.push({ button: label, usage: `${rule || 'rule'} compares the column with ${v.getAttribute('Value') ?? 'null'}`, confirmed: true });
    }
  }
  return { scripts, buttons };
}

const PLACE = ['form', 'main list', 'sub-grid', 'associated list', 'quick form', 'global header', 'dashboard'];
/** Scripts of modern commands (command designer). Pure. */
export function modernScripts(list: AppAction[], attribute: string): { scripts: ScriptRef[]; buttons: RibbonColumnUse[] } {
  const js = list.filter((a) => a.onclickeventtype === 2);
  const label = (a: AppAction) => `“${a.buttonlabeltext || a.name || a.uniquename || 'Command'}” (${PLACE[a.location ?? -1] ?? 'modern'})`;
  return {
    scripts: js.filter((a) => a._onclickeventjavascriptwebresourceid_value).map((a) => ({ id: normalizeGuid(a._onclickeventjavascriptwebresourceid_value!), where: `Command bar ${label(a)}: click runs ${a.onclickeventjavascriptfunctionname ?? '?'}` })),
    buttons: js.filter((a) => columnWord(attribute).test(a.onclickeventjavascriptparameters ?? '')).map((a) => ({ button: label(a), usage: `click passes the column name to ${a.onclickeventjavascriptfunctionname ?? '?'}`, confirmed: false })),
  };
}

// ---------------- searching code ----------------

const WORD = 'A-Za-z0-9_$';
/** The column as a whole word, also as `_x_value` and as a header / footer control. */
function columnWord(attribute: string, flags = 'i') {
  return new RegExp(`(?<![${WORD}])(?:(?:header_process_|header_|footer_)?${escape(attribute)}|_${escape(attribute)}_value)(?![${WORD}])`, flags);
}

interface Span { from: number; to: number; kind: 'comment' | 'string' }
/** Comments and texts of JavaScript code. An unusual regular expression can confuse it, so a hit is labelled by this, never dropped. */
function spans(code: string): Span[] {
  const out: Span[] = [];
  let last = '';
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    const from = i;
    if (c === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) {
      const end = code[i + 1] === '/' ? code.indexOf('\n', i) : code.indexOf('*/', i + 2) + 1;
      i = end <= 0 ? code.length : end;
      out.push({ from, to: i, kind: 'comment' });
    } else if (c === '"' || c === "'" || c === '`') {
      for (i++; i < code.length && code[i] !== c && (c === '`' || code[i] !== '\n'); i++) if (code[i] === '\\') i++;
      out.push({ from, to: i, kind: 'string' });
      last = c;
    } else if (c === '/' && (!last || '(,=:[!&|?{};+'.includes(last) || /\breturn\s*$/.test(code.slice(Math.max(0, i - 12), i)))) {
      let set = false;
      for (i++; i < code.length && code[i] !== '\n' && (set || code[i] !== '/'); i++) { if (code[i] === '\\') i++; else if (code[i] === '[') set = true; else if (code[i] === ']') set = false; }
      last = '/';
    } else if (c.trim()) last = c;
  }
  return out;
}

/** Only the inline scripts of an HTML page; everything else becomes blanks, so line numbers stay right. */
const inlineScripts = (html: string) => {
  let out = '', at = 0;
  const blank = (s: string) => s.replace(/[^\n]/g, ' ');
  for (const m of html.matchAll(/(<script\b[^>]*>)([\s\S]*?)<\/script\s*>/gi)) {
    const start = m.index! + m[1].length;
    out += blank(html.slice(at, start)) + m[2];
    at = start + m[2].length;
  }
  return out + blank(html.slice(at));
};
const codeOf = (f: Pick<ScriptFile, 'type' | 'code'>) => (f.type === 1 ? inlineScripts(f.code) : f.code);

/** Script files that an HTML web resource loads, as web resource names. Pure. */
export function pageScripts(html: string, page: string): string[] {
  return Array.from(html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)).flatMap((m) => {
    if (/^(https?:)?\/\//i.test(m[1])) return [];
    try { return [scriptName(m[1].startsWith('$') ? m[1] : decodeURIComponent(new URL(m[1], `https://x/WebResources/${page}`).pathname))]; } catch { return []; }
  }).filter((n) => /\.js$/i.test(n));
}

const GENERIC = new Set(['name', 'id', 'type', 'value', 'key', 'attribute', 'attributename', 'field', 'fieldname', 'column', 'columnname', 'label', 'text', 'title', 'logicalname']);
interface Constant { key: string; file: string; roots: Set<string>; variable: boolean }

/** `Status: "adv_status"` or `const STATUS = "adv_status"`: other lines then use the name instead of the column. */
function constantsIn(file: ScriptFile, attribute: string): Constant[] {
  const code = codeOf(file);
  const comments = spans(code).filter((s) => s.kind === 'comment');
  const found = Array.from(code.matchAll(new RegExp(`(\\b(?:var|let|const)\\s+)?([A-Za-z_$][\\w$]*)["']?\\s*[:=]\\s*(["'\`])${escape(attribute)}\\3`, 'gi')))
    .filter((m) => !GENERIC.has(m[2]) && m[2].length > 2 && !comments.some((s) => m.index! >= s.from && m.index! <= s.to));
  if (!found.length) return [];
  const roots = new Set(Array.from(code.matchAll(/\b(?:(?:var|let|const|class|function)\s+|(?:window|globalThis)\.)([A-Za-z_$][\w$]*)|^[ \t]*([A-Za-z_$][\w$]*)(?:\.[\w$]+)+\s*=(?!=)/gm)).map((m) => m[1] ?? m[2]).filter((r) => r !== 'this' && r !== 'window'));
  return found.map((m) => ({ key: m[2], file: file.name, roots, variable: !!m[1] }));
}

/** Lines of one script that work with the column. Pure. */
export function searchScript(file: ScriptFile, attribute: string, opts: { constants?: Constant[]; columns?: Set<string> } = {}): ScriptHit[] {
  const code = codeOf(file);
  const marks = spans(code);
  const starts = [0];
  for (let i = code.indexOf('\n'); i >= 0; i = code.indexOf('\n', i + 1)) starts.push(i + 1);
  const hits = new Map<string, ScriptHit>();
  const spanAt = (i: number) => { let a = 0, b = marks.length - 1; while (a <= b) { const m = (a + b) >> 1; if (marks[m].to < i) a = m + 1; else if (marks[m].from > i) b = m - 1; else return marks[m]; } return undefined; };
  const add = (at: number, kind: HitKind, via?: string) => {
    let a = 0, b = starts.length - 1;
    while (a < b) { const m = (a + b + 1) >> 1; if (starts[m] <= at) a = m; else b = m - 1; }
    const end = a + 1 < starts.length ? starts[a + 1] - 1 : code.length;
    // Minified code has very long lines: show the part around the hit.
    const from = Math.max(starts[a], at - 80), to = Math.min(end, at + 120);
    const text = `${from > starts[a] ? '…' : ''}${code.slice(from, to).trim()}${to < end ? '…' : ''}`;
    const key = `${a}|${kind}`;
    if (!hits.has(key)) hits.set(key, { line: a + 1, kind, code: text, ...(via ? { via } : {}) });
  };
  // A name such as "description" is also an everyday word, so it counts only where it can be a column.
  const plain = !attribute.includes('_');
  for (const m of code.matchAll(columnWord(attribute, 'gi'))) {
    const at = m.index!;
    const span = spanAt(at);
    const before = code.slice(Math.max(0, at - 60), at);
    const call = /(?:\b(getAttribute|getControl)|\b(attributes|controls)\s*\.\s*get)\s*\(\s*["'`]$/.exec(before);
    const text = span?.kind === 'string' ? code.slice(span.from + 1, span.to) : '';
    const query = /\$(select|filter|orderby|expand)\b|<(attribute|condition|order)\b|_value\b/i.test(text) || (!!text && /\$(select|filter|orderby)\s*=/i.test(before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('\n')) + 1)));
    if (span?.kind === 'comment') { if (!plain || call) add(at, 'comment'); continue; }
    if (call) { add(at, (call[1] ?? call[2]).toLowerCase().includes('control') ? 'control' : 'attribute'); continue; }
    if (query) { add(at, 'query'); continue; }
    if (plain && !(text.trim().toLowerCase() === m[0].toLowerCase() || /^\s*[a-z_]\w*(\s*,\s*[a-z_]\w*)+\s*$/i.test(text) || /_value$/i.test(m[0]))) continue;
    add(at, span ? 'text' : 'code');
  }
  // The second control of a column is called "column1", unless a column has that name.
  for (const m of code.matchAll(new RegExp(`\\bgetControl\\s*\\(\\s*["'\`]((?:header_process_|header_|footer_)?(${escape(attribute)}\\d+))["'\`]`, 'gi'))) if (!opts.columns?.has(m[2].toLowerCase())) add(m.index!, spanAt(m.index!)?.kind === 'comment' ? 'comment' : 'control');
  for (const c of opts.constants ?? []) {
    const use = c.variable && c.file === file.name ? new RegExp(`(?<![${WORD}.])${escape(c.key)}(?![${WORD}])(?!\\s*[:=](?!=))`, 'g') : undefined;
    const chain = new RegExp(`(?<![${WORD}.])(?:(?:window|globalThis)\\.)?([A-Za-z_$][\\w$]*)(?:\\.[\\w$]+)*?\\.${escape(c.key)}(?![${WORD}])(?!\\s*=(?!=))`, 'g');
    if (use) for (const m of code.matchAll(use)) if (!spanAt(m.index!)) add(m.index!, 'constant', c.key);
    if (!c.variable) for (const m of code.matchAll(chain)) if (c.roots.has(m[1]) && spanAt(m.index!)?.kind !== 'comment') add(m.index!, 'constant', m[0]);
  }
  return [...hits.values()].sort((a, b) => a.line - b.line);
}

/** Searches all scripts together, so a constant of one file is followed into the others. Pure. */
export function searchScripts(files: ScriptFile[], attribute: string, columns?: Set<string>): Map<string, ScriptHit[]> {
  const constants = files.flatMap((f) => constantsIn(f, attribute));
  return new Map(files.map((f) => [f.name.toLowerCase(), searchScript(f, attribute, { constants, columns })] as const).filter(([, h]) => h.length));
}

/** "getAttribute ×2, query ×1" */
export function hitSummary(hits: ScriptHit[]): string {
  const n = new Map<HitKind, number>();
  for (const h of hits) n.set(h.kind, (n.get(h.kind) ?? 0) + 1);
  if (n.size === 1 && n.has('comment')) return 'mentioned only in a comment';
  return [...n].map(([k, c]) => `${HIT_LABEL[k]} ×${c}`).join(', ');
}

// ---------------- reading ----------------

/** Loads scripts and the libraries they depend on, each once, however many places use it. */
export class ScriptReader {
  readonly files = new Map<string, ScriptFile>();
  readonly skipped = new Set<string>();
  readonly failed = new Map<string, string>();
  /** Lower-case script name → the places that use it. */
  readonly uses = new Map<string, ScriptRef[]>();
  private readonly nameOf = new Map<string, string>();
  private readonly asked = new Set<string>();
  constructor(private readonly client: DataverseClient) {}

  async add(refs: ScriptRef[]): Promise<void> {
    let names = this.fresh(refs.filter((r) => r.name).map((r) => r.name!));
    let ids = [...new Set(refs.filter((r) => !r.name && r.id).map((r) => r.id!))].filter((id) => !this.nameOf.has(id));
    while (names.length || ids.length) {
      const got = [...await this.read('name', names), ...await this.read('webresourceid', ids)];
      const next: string[] = [];
      for (const f of got) {
        const where = f.type === 1 ? `loaded by the page ${f.name}` : `loaded with ${f.name}`;
        for (const l of f.libraries) { this.use({ name: l, where }); next.push(l); }
      }
      names = this.fresh(next);
      ids = [];
    }
    for (const r of refs) this.use(r);
  }
  get missing(): string[] { return [...this.asked].filter((n) => !this.files.has(n) && !this.failed.has(n)); }

  private use(r: ScriptRef) {
    const key = r.name?.toLowerCase() ?? this.nameOf.get(r.id ?? '');
    if (!key) return;
    const list = this.uses.get(key) ?? [];
    if (!list.some((x) => x.where === r.where)) this.uses.set(key, [...list, r]);
  }
  private fresh(names: string[]): string[] {
    const out: string[] = [];
    for (const n of names) {
      const key = n.toLowerCase();
      if (isMicrosoftScript(n)) this.skipped.add(key);
      else if (!this.asked.has(key)) { this.asked.add(key); out.push(n); }
    }
    return out;
  }
  private async read(by: 'name' | 'webresourceid', keys: string[]): Promise<ScriptFile[]> {
    // Small groups: the answer carries the whole code of every script.
    return (await mapLimit(groupsOf(keys, 5), async (part) => {
      const filter = part.map((k) => `${by} eq ${by === 'name' ? odataString(k) : k}`).join(' or ');
      try {
        const rows = await this.client.getAll<{ webresourceid: string; name: string; webresourcetype: number; content?: string; dependencyxml?: string }>(`webresourceset?$select=webresourceid,name,webresourcetype,content,dependencyxml&$filter=${encodeURIComponent(filter)}`);
        return rows.flatMap((r) => {
          const key = r.name.toLowerCase();
          this.nameOf.set(normalizeGuid(r.webresourceid), key);
          if (isMicrosoftScript(r.name)) { this.skipped.add(key); return []; }
          if (r.webresourcetype !== 3 && r.webresourcetype !== 1) { this.asked.delete(key); return []; }
          const already = this.files.has(key);
          const dep = xml(r.dependencyxml ?? '');
          const code = r.content ? base64ToUtf8(r.content) : '';
          const file: ScriptFile = {
            id: normalizeGuid(r.webresourceid), name: r.name, type: r.webresourcetype, code,
            libraries: [...Array.from(dep.getElementsByTagName('Library')).map((l) => scriptName(l.getAttribute('name'))).filter((n) => /\.js$/i.test(n) || !/\.\w{2,5}$/.test(n)).filter(Boolean), ...(r.webresourcetype === 1 ? pageScripts(code, r.name) : [])],
            columns: Array.from(dep.getElementsByTagName('Attribute')).map((a) => ({ table: (a.getAttribute('entityName') ?? '').toLowerCase(), column: (a.getAttribute('attributeName') ?? '').toLowerCase() })),
          };
          this.asked.add(key);
          this.files.set(key, file);
          return already ? [] : [file];
        });
      } catch (e) {
        for (const k of part) this.failed.set(k.toLowerCase(), (e as Error).message);
        return [];
      }
    }, 4)).flat();
  }
}
