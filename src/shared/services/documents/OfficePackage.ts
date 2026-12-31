/**
 * Reads and patches Office files (.docx, .xlsx are ZIP archives) in the browser. Parts that do not change keep their
 * original compressed bytes, so a patched file differs from the original only where it has to.
 */
import { crc32 } from '../codegen/zip';

interface Part { name: string; nameBytes: Uint8Array; method: number; time: number; date: number; crc: number; size: number; raw: Uint8Array }

async function pipe(data: Uint8Array, stream: { readable: ReadableStream<Uint8Array>; writable: WritableStream<BufferSource> }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  // Errors surface through the reader; the writer's own rejection must not become an unhandled one.
  void writer.write(data as BufferSource).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return join(chunks);
}

function join(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

const inflate = (data: Uint8Array) => pipe(data, new DecompressionStream('deflate-raw') as never);
const deflate = (data: Uint8Array) => pipe(data, new CompressionStream('deflate-raw') as never);

function readParts(bytes: Uint8Array): Part[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 0xffff; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('This is not a Word or Excel file (.docx, .xlsx), or it is damaged.');
  const dec = new TextDecoder();
  const out: Part[] = [];
  let p = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (p + 46 > bytes.length || v.getUint32(p, true) !== 0x02014b50) throw new Error('The file is damaged: its table of contents cannot be read.');
    if (v.getUint16(p + 8, true) & 1) throw new Error('The file is protected with a password.');
    const packed = v.getUint32(p + 20, true);
    const size = v.getUint32(p + 24, true);
    const local = v.getUint32(p + 42, true);
    if (packed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new Error('The file is too large to process.');
    const nameLength = v.getUint16(p + 28, true);
    if (local + 30 > bytes.length || v.getUint32(local, true) !== 0x04034b50) throw new Error('The file is damaged: one of its parts cannot be found.');
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (start + packed > bytes.length) throw new Error('The file is damaged or incomplete.');
    const nameBytes = bytes.slice(p + 46, p + 46 + nameLength);
    out.push({ name: dec.decode(nameBytes), nameBytes, method: v.getUint16(p + 10, true), time: v.getUint16(p + 12, true), date: v.getUint16(p + 14, true), crc: v.getUint32(p + 16, true), size, raw: bytes.slice(start, start + packed) });
    p += 46 + nameLength + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

function writeParts(parts: Part[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of parts) {
    // Fields shared by the local and the central header, from "version needed" to "extra length".
    const common = (d: DataView, at: number) => {
      d.setUint16(at, 20, true); d.setUint16(at + 2, 0x0800, true); d.setUint16(at + 4, e.method, true); d.setUint16(at + 6, e.time, true); d.setUint16(at + 8, e.date, true);
      d.setUint32(at + 10, e.crc, true); d.setUint32(at + 14, e.raw.length, true); d.setUint32(at + 18, e.size, true); d.setUint16(at + 22, e.nameBytes.length, true);
    };
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); common(local, 4);
    chunks.push(new Uint8Array(local.buffer), e.nameBytes, e.raw);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); common(cd, 6); cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), e.nameBytes);
    offset += 30 + e.nameBytes.length + e.raw.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, parts.length, true); end.setUint16(10, parts.length, true);
  end.setUint32(12, central.reduce((n, c) => n + c.length, 0), true); end.setUint32(16, offset, true);
  return join([...chunks, ...central, new Uint8Array(end.buffer)]);
}

/** One character per byte, so a part can be searched and patched without touching any other byte. */
function toBinary(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return s;
}
const fromBinary = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

async function content(p: Part): Promise<Uint8Array> {
  if (p.method === 0) return p.raw;
  if (p.method !== 8) throw new Error(`The file uses a compression method that is not supported (${p.name}).`);
  return inflate(p.raw);
}

/** Office stores custom XML as UTF-8 or, rarely, UTF-16. */
function patchText(bytes: Uint8Array, edit: (text: string) => string): Uint8Array | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    const text = new TextDecoder('utf-16le', { ignoreBOM: true }).decode(bytes);
    const next = edit(text);
    if (next === text) return null;
    const units = Uint16Array.from({ length: next.length }, (_, i) => next.charCodeAt(i));
    return new Uint8Array(units.buffer);
  }
  const text = toBinary(bytes);
  const next = edit(text);
  return next === text ? null : fromBinary(next);
}

/** The table binding that Dataverse puts in a Word template: the table's logical name and its type code in that environment. */
const BINDING = /(urn:microsoft-crm\/document-template\/)([A-Za-z0-9_]+)\/(\d+)/g;
export interface WordBinding { table: string; typeCode: number }

/** The fields a Word template offers: columns of its table, and columns of related tables below the relationship name. */
export interface WordFieldGroup { name: string; columns: string[] }
export interface WordFields { table: string; columns: string[]; relationships: WordFieldGroup[]; used: { column: string; relationship?: string }[] }

const NAME = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const NAMESPACE = 'urn:microsoft-crm/document-template/';

/** The part that lists the fields, parsed. */
async function fieldPart(parts: Part[]): Promise<{ part: Part; root: Element; table: Element }> {
  for (const part of parts.filter((p) => /^customXml\/[^/]+\.xml$/i.test(p.name))) {
    const bytes = await content(part);
    const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe;
    const root = new DOMParser().parseFromString(new TextDecoder(utf16 ? 'utf-16le' : 'utf-8').decode(bytes), 'application/xml').documentElement;
    if (root.localName === 'DocumentTemplate' && root.namespaceURI?.startsWith(NAMESPACE) && root.firstElementChild) return { part, root, table: root.firstElementChild };
  }
  throw new Error('This Word file has no list of Dataverse fields, so it is not a Word template.');
}

/** Fields that content controls in the text, headers and footers point to. */
async function usedFields(parts: Part[]): Promise<WordFields['used']> {
  const found = new Map<string, WordFields['used'][number]>();
  for (const p of parts.filter((x) => /^word\/.*\.xml$/i.test(x.name))) {
    for (const m of toBinary(await content(p)).matchAll(/xpath=["']([^"']*DocumentTemplate[^"']*)["']/g)) {
      const steps = m[1].split('/').filter(Boolean).map((x) => x.replace(/^\w+:/, '').replace(/\[.*$/, '')).slice(2);
      if (steps.length === 1) found.set(steps[0], { column: steps[0] });
      else if (steps.length > 1) found.set(steps.join('/'), { relationship: steps[0], column: steps[1] });
    }
  }
  return [...found.values()];
}

const isXml = (p: Part) => /\.(xml|rels)$/i.test(p.name);

export type OfficeKind = 'word' | 'excel';

/** The first XML file in a ZIP archive as text (Dataverse returns ribbon definitions this way). */
export async function readZippedXml(bytes: Uint8Array): Promise<string> {
  const part = readParts(bytes).find((p) => /\.xml$/i.test(p.name) && !p.name.startsWith('['));
  if (!part) throw new Error('The archive has no XML file.');
  return new TextDecoder().decode(await content(part));
}

/** The same archive with its first XML file (see readZippedXml) replaced; every other part keeps its bytes. */
export async function replaceZippedXml(bytes: Uint8Array, xml: string): Promise<Uint8Array> {
  const parts = readParts(bytes);
  const part = parts.find((p) => /\.xml$/i.test(p.name) && !p.name.startsWith('['));
  if (!part) throw new Error('The archive has no XML file.');
  const data = new TextEncoder().encode(xml);
  Object.assign(part, { method: 8, raw: await deflate(data), size: data.length, crc: crc32(data) });
  return writeParts(parts);
}

export const OfficePackage = {
  kind(bytes: Uint8Array): OfficeKind {
    const names = readParts(bytes).map((p) => p.name.toLowerCase());
    if (names.some((n) => n.startsWith('word/'))) return 'word';
    if (names.some((n) => n.startsWith('xl/'))) return 'excel';
    throw new Error('This is not a Word or Excel file (.docx, .xlsx).');
  },

  /** Reads every part and compares it with its checksum. Throws when the file is damaged. */
  async check(bytes: Uint8Array): Promise<void> {
    const parts = readParts(bytes);
    if (!parts.some((p) => p.name === '[Content_Types].xml')) throw new Error('The file is damaged: a part that every Office file has is missing.');
    for (const p of parts) {
      let data: Uint8Array;
      try { data = await content(p); } catch { throw new Error(`The file is damaged: ${p.name} cannot be read.`); }
      if (data.length !== p.size || crc32(data) !== p.crc) throw new Error(`The file is damaged: ${p.name} is not complete.`);
    }
  },

  async fields(bytes: Uint8Array): Promise<WordFields> {
    const parts = readParts(bytes);
    const { table } = await fieldPart(parts);
    const children = Array.from(table.children);
    const used = await usedFields(parts);
    // A relationship used as a repeating row is a single step, like a column.
    const groups = new Set(children.filter((c) => c.children.length).map((c) => c.localName));
    return {
      table: table.localName,
      columns: children.filter((c) => !c.children.length).map((c) => c.localName),
      relationships: children.filter((c) => c.children.length).map((c) => ({ name: c.localName, columns: Array.from(c.children, (x) => x.localName) })),
      used: used.map((u) => (!u.relationship && groups.has(u.column) ? { relationship: u.column, column: '' } : u)),
    };
  },

  /** Replace the list of fields; the text of the document and its content controls are not touched. */
  async setFields(bytes: Uint8Array, columns: string[], relationships: WordFieldGroup[]): Promise<Uint8Array> {
    const parts = readParts(bytes);
    const { part, root, table } = await fieldPart(parts);
    const line = (n: string, indent: string) => `${indent}<${n}>${n}</${n}>\r\n`;
    const bad = [...columns, ...relationships.flatMap((r) => [r.name, ...r.columns])].find((n) => !NAME.test(n));
    if (bad) throw new Error(`"${bad}" cannot be used as a field name.`);
    // Content controls look for the table without a namespace (xmlns=""); in any other namespace they find nothing.
    const xml = `<DocumentTemplate xmlns="${root.namespaceURI}">\r\n  <${table.localName} xmlns="${table.namespaceURI ?? ''}">\r\n${columns.map((c) => line(c, '    ')).join('')}${relationships.map((r) => `    <${r.name}>\r\n${r.columns.map((c) => line(c, '      ')).join('')}    </${r.name}>\r\n`).join('')}  </${table.localName}>\r\n</DocumentTemplate>`;
    const data = new TextEncoder().encode(xml);
    Object.assign(part, { method: 8, raw: await deflate(data), size: data.length, crc: crc32(data) });
    return writeParts(parts);
  },

  async bindings(bytes: Uint8Array): Promise<WordBinding[]> {
    const found = new Map<string, WordBinding>();
    for (const p of readParts(bytes).filter(isXml)) {
      patchText(await content(p), (t) => {
        for (const m of t.matchAll(BINDING)) found.set(`${m[2]}/${m[3]}`, { table: m[2].toLowerCase(), typeCode: Number(m[3]) });
        return t;
      });
    }
    return [...found.values()];
  },

  /** Give every binding the type code its table has in another environment. Tables without a code there are left as they are. */
  async rebind(bytes: Uint8Array, typeCodeOf: (table: string) => number | undefined): Promise<{ bytes: Uint8Array; changedParts: number }> {
    const parts = readParts(bytes);
    let changedParts = 0;
    for (const p of parts.filter(isXml)) {
      const next = patchText(await content(p), (t) => t.replace(BINDING, (all, urn: string, table: string) => {
        const code = typeCodeOf(table.toLowerCase());
        return code === undefined ? all : `${urn}${table}/${code}`;
      }));
      if (!next) continue;
      p.crc = crc32(next); p.size = next.length; p.raw = await deflate(next); p.method = 8;
      changedParts++;
    }
    return { bytes: changedParts ? writeParts(parts) : bytes, changedParts };
  },
};
