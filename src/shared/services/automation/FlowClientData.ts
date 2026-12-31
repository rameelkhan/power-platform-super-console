/**
 * Connection references inside a cloud flow's `clientdata`. Only the one value that has to change is replaced in the
 * text; everything else in the flow stays byte for byte as it was (formatting, key order, large numbers).
 */

/** One connection of a flow: `key` is the name its actions use, `name` the logical name of the connection reference. */
export interface FlowRef { key: string; name: string; connector: string }
export interface RefChange { key: string; from: string; to: string }

/** `shared_sharepointonline` from `/providers/Microsoft.PowerApps/apis/shared_sharepointonline`. */
export const connectorKey = (id: string | null | undefined) => (id ?? '').split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function rootOf(text: string): { path: string[]; refs: Record<string, unknown> } {
  const data: unknown = JSON.parse(text);
  if (!isObject(data)) throw new Error('The flow definition is not a JSON object.');
  const nested = isObject(data.properties);
  const props = nested ? data.properties as Record<string, unknown> : data;
  return { path: nested ? ['properties', 'connectionReferences'] : ['connectionReferences'], refs: isObject(props.connectionReferences) ? props.connectionReferences : {} };
}

/** The connection references a flow uses. A flow that uses a connection directly has no logical name and is left out. Throws when the text is not JSON. */
export function readFlowRefs(text: string): FlowRef[] {
  const out: FlowRef[] = [];
  for (const [key, value] of Object.entries(rootOf(text).refs)) {
    if (!isObject(value)) continue;
    const name = isObject(value.connection) ? value.connection.connectionReferenceLogicalName : undefined;
    if (typeof name !== 'string' || !name) continue;
    const api = isObject(value.api) ? value.api : {};
    out.push({ key, name, connector: connectorKey(String(api.name ?? api.id ?? value.id ?? '')) });
  }
  return out;
}

const skipSpace = (s: string, i: number) => { while (/\s/.test(s[i] ?? '')) i++; return i; };

/** End of the JSON value that starts at `i`. The text is known to be valid JSON. */
function valueEnd(s: string, i: number): number {
  if (s[i] === '"') {
    for (i++; s[i] !== '"'; i++) if (s[i] === '\\') i++;
    return i + 1;
  }
  if (s[i] === '{' || s[i] === '[') {
    let depth = 0;
    for (;;) {
      if (s[i] === '"') { i = valueEnd(s, i); continue; }
      if (s[i] === '{' || s[i] === '[') depth++;
      if (s[i] === '}' || s[i] === ']') depth--;
      i++;
      if (!depth) return i;
    }
  }
  while (i < s.length && !/[\s,}\]]/.test(s[i])) i++;
  return i;
}

/** Where the value at `path` stands in the text. */
function locate(s: string, path: string[], start = 0): [number, number] | undefined {
  let i = skipSpace(s, start);
  if (!path.length) return [i, valueEnd(s, i)];
  if (s[i] !== '{') return undefined;
  i = skipSpace(s, i + 1);
  while (s[i] === '"') {
    const end = valueEnd(s, i);
    const key = JSON.parse(s.slice(i, end)) as string;
    i = skipSpace(s, skipSpace(s, end) + 1);
    if (key === path[0]) return locate(s, path.slice(1), i);
    i = skipSpace(s, valueEnd(s, i));
    if (s[i] === ',') i = skipSpace(s, i + 1);
  }
  return undefined;
}

/** The text with these references changed. Throws when a value is not where it is expected, so a flow is never half changed. */
export function changeFlowRefs(text: string, changes: RefChange[]): string {
  const { path } = rootOf(text);
  let out = text;
  for (const c of changes) {
    const at = locate(out, [...path, c.key, 'connection', 'connectionReferenceLogicalName']);
    if (!at || !sameName(String(JSON.parse(out.slice(...at))), c.from)) throw new Error(`The connection "${c.key}" does not use ${c.from}.`);
    out = out.slice(0, at[0]) + JSON.stringify(c.to) + out.slice(at[1]);
  }
  const now = new Map(readFlowRefs(out).map((r) => [r.key, r.name]));
  if (changes.some((c) => now.get(c.key) !== c.to)) throw new Error('The changed flow definition did not pass the check, so nothing was sent.');
  return out;
}
