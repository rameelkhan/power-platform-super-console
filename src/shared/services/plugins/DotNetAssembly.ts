/**
 * Reads what a registration needs from a .NET DLL, in the browser and without running it: the assembly identity and the
 * classes that are plug-ins or workflow activities. Follows the CLI metadata format (ECMA-335, partition II).
 */
export type ClassKind = 'plugin' | 'workflow' | 'possible';
export interface AssemblyClass { typeName: string; kind: ClassKind; /** For "possible": the base class that lives in another DLL. */ base?: string }
export interface AssemblyInfo { name: string; version: string; culture: string; publicKeyToken: string; classes: AssemblyClass[] }

type Col = 2 | 4 | 'S' | 'G' | 'B' | { t: number } | { bits: number; of: number[] };
const t = (n: number): Col => ({ t: n });
const c = (bits: number, ...of: number[]): Col => ({ bits, of });
const TypeDefOrRef = c(2, 2, 1, 0x1b);
const HasCustomAttribute = c(5, 6, 4, 1, 2, 8, 9, 0xa, 0, 0xe, 0x17, 0x14, 0x11, 0x1a, 0x1b, 0x20, 0x23, 0x26, 0x27, 0x28, 0x2a, 0x2c, 0x2b);
const MethodDefOrRef = c(1, 6, 0xa);
/** Columns of tables 0x00 to 0x20; the later ones are not needed. */
const TABLES: Col[][] = [
  [2, 'S', 'G', 'G', 'G'], [c(2, 0, 0x1a, 0x23, 1), 'S', 'S'], [4, 'S', 'S', TypeDefOrRef, t(4), t(6)], [t(4)], [2, 'S', 'B'], [t(6)],
  [4, 2, 2, 'S', 'B', t(8)], [t(8)], [2, 2, 'S'], [t(2), TypeDefOrRef], [c(3, 2, 1, 0x1a, 6, 0x1b), 'S', 'B'], [2, c(2, 4, 8, 0x17), 'B'],
  [HasCustomAttribute, c(3, 6, 0xa), 'B'], [c(1, 4, 8), 'B'], [2, c(2, 2, 6, 0x20), 'B'], [2, 4, t(2)], [4, t(4)], ['B'], [t(2), t(0x14)], [t(0x14)],
  [2, 'S', TypeDefOrRef], [t(2), t(0x17)], [t(0x17)], [2, 'S', 'B'], [2, t(6), c(1, 0x14, 0x17)], [t(2), MethodDefOrRef, MethodDefOrRef], ['S'], ['B'],
  [2, c(1, 4, 6), 'S', t(0x1a)], [4, t(4)], [4, 4], [4], [4, 2, 2, 2, 2, 4, 'B', 'S', 'S'],
];
const NOT_NET = 'This file is not a .NET assembly (DLL).';

export async function readAssembly(bytes: Uint8Array): Promise<AssemblyInfo> {
  try {
    return await parse(bytes);
  } catch (e) {
    // Reading past the end means a cut-off or malformed file.
    if (e instanceof RangeError) throw new Error(NOT_NET);
    throw e;
  }
}

async function parse(bytes: Uint8Array): Promise<AssemblyInfo> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (p: number) => v.getUint16(p, true);
  const u32 = (p: number) => v.getUint32(p, true);
  if (bytes.length < 64 || u16(0) !== 0x5a4d) throw new Error(NOT_NET);
  const pe = u32(0x3c);
  if (u32(pe) !== 0x4550) throw new Error(NOT_NET);
  const optional = pe + 24;
  const sectionTable = optional + u16(pe + 20);
  const sections = Array.from({ length: u16(pe + 6) }, (_, i) => sectionTable + i * 40);
  const at = (rva: number) => {
    const s = sections.find((x) => rva >= u32(x + 12) && rva < u32(x + 12) + Math.max(u32(x + 8), u32(x + 16)));
    if (s === undefined) throw new Error(NOT_NET);
    return rva - u32(s + 12) + u32(s + 20);
  };
  const cliRva = u32(optional + (u16(optional) === 0x20b ? 112 : 96) + 14 * 8);
  if (!cliRva) throw new Error(NOT_NET);
  const root = at(u32(at(cliRva) + 8));
  if (u32(root) !== 0x424a5342) throw new Error(NOT_NET);

  const streams = new Map<string, number>();
  let p = root + 16 + u32(root + 12);
  const streamCount = u16(p + 2);
  p += 4;
  for (let i = 0; i < streamCount; i++) {
    const offset = root + u32(p);
    let end = p + 8;
    while (v.getUint8(end)) end++;
    streams.set(String.fromCharCode(...bytes.subarray(p + 8, end)), offset);
    p += 8 + ((end - p - 8 + 4) & ~3);
  }
  const heap = streams.get('#~');
  const strings = streams.get('#Strings');
  if (heap === undefined || strings === undefined) throw new Error(NOT_NET);
  const blobs = streams.get('#Blob') ?? 0;
  const sizes = v.getUint8(heap + 6);
  const present = (n: number) => !!((n < 32 ? u32(heap + 8) >>> n : u32(heap + 12) >>> (n - 32)) & 1);
  const rows: number[] = [];
  p = heap + 24;
  for (let n = 0; n < 64; n++) { rows[n] = present(n) ? u32(p) : 0; if (present(n)) p += 4; }

  const width = (col: Col): number => {
    if (typeof col === 'number') return col;
    if (col === 'S') return sizes & 1 ? 4 : 2;
    if (col === 'G') return sizes & 2 ? 4 : 2;
    if (col === 'B') return sizes & 4 ? 4 : 2;
    if ('t' in col) return rows[col.t] > 0xffff ? 4 : 2;
    return Math.max(...col.of.map((x) => rows[x])) >= 2 ** (16 - col.bits) ? 4 : 2;
  };
  const start: number[] = [];
  TABLES.forEach((cols, n) => { start[n] = p; p += rows[n] * cols.reduce((s, x) => s + width(x), 0); });
  /** One row (counted from 1), as raw column values. */
  const row = (n: number, index: number): number[] => {
    if (index < 1 || index > rows[n]) throw new RangeError('row');
    const cols = TABLES[n].map(width);
    let q = start[n] + (index - 1) * cols.reduce((a, b) => a + b, 0);
    return cols.map((w) => { const x = w === 4 ? u32(q) : u16(q); q += w; return x; });
  };
  const utf8 = new TextDecoder();
  const str = (offset: number) => { let e = strings + offset; while (v.getUint8(e)) e++; return utf8.decode(bytes.subarray(strings + offset, e)); };
  /** Compressed unsigned integer: [value, next position]. */
  const packed = (q: number): [number, number] => {
    const b = v.getUint8(q);
    if (b < 0x80) return [b, q + 1];
    if (b < 0xc0) return [((b & 0x3f) << 8) | v.getUint8(q + 1), q + 2];
    return [((b & 0x1f) << 24) | (v.getUint8(q + 1) << 16) | (v.getUint8(q + 2) << 8) | v.getUint8(q + 3), q + 4];
  };
  const full = (ns: number, name: number) => (ns ? `${str(ns)}.` : '') + str(name);

  /** A type reference as a class of this DLL (def) or the name of one elsewhere. */
  const resolve = (coded: number): { def?: number; name: string } => {
    const index = coded >>> 2;
    if (!index) return { name: '' };
    if ((coded & 3) === 0) { const r = row(2, index); return { def: index, name: full(r[2], r[1]) }; }
    if ((coded & 3) === 1) { const r = row(1, index); return { name: full(r[2], r[1]) }; }
    const [, sig] = packed(blobs + row(0x1b, index)[0]);
    return v.getUint8(sig) === 0x15 ? resolve(packed(sig + 2)[0]) : { name: '' }; // Base<T>: the generic class itself
  };

  if (!rows[0x20]) throw new Error('This .NET file has no assembly information (it is a module, not a DLL that can be registered).');
  const a = row(0x20, 1);
  let publicKeyToken = '';
  if (a[6]) {
    const [length, from] = packed(blobs + a[6]);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', bytes.slice(from, from + length)));
    if (length) publicKeyToken = Array.from(hash.slice(-8)).reverse().map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  const interfaces = new Map<number, string[]>();
  for (let i = 1; i <= rows[9]; i++) { const r = row(9, i); interfaces.set(r[0], [...(interfaces.get(r[0]) ?? []), resolve(r[1]).name]); }
  const classify = (index: number): Omit<AssemblyClass, 'typeName'> | null => {
    let def: number | undefined = index;
    for (let depth = 0; def !== undefined && depth < 50; depth++) {
      if (interfaces.get(def)?.includes('Microsoft.Xrm.Sdk.IPlugin')) return { kind: 'plugin' };
      const base = resolve(row(2, def)[3]);
      if (/^System\.Activities\.\w*Activity(`\d)?$/.test(base.name)) return { kind: 'workflow' };
      if (base.def === undefined) return !base.name || /^System\./.test(base.name) ? null : { kind: 'possible', base: base.name };
      def = base.def;
    }
    return null;
  };
  const classes: AssemblyClass[] = [];
  for (let i = 1; i <= rows[2]; i++) {
    const r = row(2, i);
    const typeName = full(r[2], r[1]);
    // Public, top level, not abstract, not an interface, not generic: what Dataverse can create.
    if ((r[0] & 7) !== 1 || r[0] & 0xa0 || typeName.includes('`')) continue;
    const kind = classify(i);
    if (kind) classes.push({ typeName, ...kind });
  }
  return { name: str(a[7]), version: a.slice(1, 5).join('.'), culture: a[8] ? str(a[8]) : 'neutral', publicKeyToken, classes: classes.sort((x, y) => x.typeName.localeCompare(y.typeName)) };
}
