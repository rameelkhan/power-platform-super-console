export type NamingStyle = 'pascal' | 'camel' | 'upper-snake' | 'preserve-schema' | 'preserve-logical';

const CS_RESERVED = new Set('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while'.split(' '));
const JS_RESERVED = new Set('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '));

export function splitWords(input: string): string[] {
  return input
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

const cap = (w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

/** Apply a naming style. `schema` / `logical` feed the two "preserve" styles. */
export function styleName(text: string, style: NamingStyle, preserve?: { schema?: string; logical?: string }): string {
  // Logical names are lower case and carry no word boundaries ("accountnumber"); the schema
  // name ("AccountNumber") does. Use it for word splitting when it is the same name.
  const norm = (v: string) => v.toLowerCase().replace(/_/g, '');
  const source = preserve?.schema && norm(preserve.schema) === norm(text) ? preserve.schema : text;
  const words = splitWords(source);
  switch (style) {
    case 'camel': return words.map((w, i) => (i === 0 ? w.toLowerCase() : cap(w))).join('');
    case 'upper-snake': return words.map((w) => w.toUpperCase()).join('_');
    case 'preserve-schema': return preserve?.schema || words.map(cap).join('');
    case 'preserve-logical': return preserve?.logical || text;
    default: return words.map(cap).join('');
  }
}

export type Lang = 'js' | 'csharp';

/** Make a string a legal identifier for the language, never returning an empty or reserved name. */
export function toIdentifier(name: string, lang: Lang): string {
  let id = name.replace(/[^A-Za-z0-9_]/g, '_');
  if (!id) id = '_';
  if (/^[0-9]/.test(id)) id = `_${id}`;
  const reserved = lang === 'csharp' ? CS_RESERVED : JS_RESERVED;
  if (reserved.has(id)) id = lang === 'csharp' ? `@${id}` : `${id}_`;
  return id;
}

/** Allocate unique identifiers within one scope; records every rename as a warning. */
export class NameScope {
  private used = new Map<string, number>();
  readonly warnings: string[] = [];
  constructor(private readonly scope: string, private readonly lang: Lang) {}
  take(raw: string, original: string): string {
    const base = toIdentifier(raw, this.lang);
    const key = base.toLowerCase();
    const n = this.used.get(key) ?? 0;
    this.used.set(key, n + 1);
    if (n === 0) {
      if (base !== raw) this.warnings.push(`${this.scope}: "${original}" is not a valid ${this.lang === 'csharp' ? 'C#' : 'JavaScript'} identifier as "${raw}"; emitted as "${base}".`);
      return base;
    }
    const unique = `${base}${n + 1}`;
    this.warnings.push(`${this.scope}: "${original}" collides with another generated name "${base}"; emitted as "${unique}".`);
    return unique;
  }
}
