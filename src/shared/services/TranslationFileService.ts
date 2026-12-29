import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { DataverseError } from '../dataverse/errors';
import { base64ToBytes, bytesToBase64 } from '../utils/encoding';
import { newId, normalizeGuid } from '../utils/guid';
import { readZippedXml, replaceZippedXml } from './documents/OfficePackage';

/**
 * Dataverse's own translations file (Export / Import translations of a solution). It is the only documented source that
 * holds the tab, section and field labels of forms in every language at once: a form's XML has them only in the display
 * language of the user who reads it. An export covers all forms of every table in the solution, and names each label by
 * the element's `labelid`, or its `id` when it has none.
 */

const SHEET = 'urn:schemas-microsoft-com:office:spreadsheet';
const key = (v: string) => v.replace(/[{}]/g, '').trim().toLowerCase();

interface Row { el: Element; column: string }

const cellsOf = (row: Element) => Array.from(row.children).filter((c) => c.localName === 'Cell');
const textOf = (cell: Element | undefined) => Array.from(cell?.children ?? []).find((c) => c.localName === 'Data')?.textContent ?? '';

/** The cells of a row by column number; a cell can skip columns with ss:Index. */
function byColumn(row: Element): Map<number, Element> {
  const out = new Map<number, Element>();
  let at = 0;
  for (const c of cellsOf(row)) {
    at = Number(c.getAttributeNS(SHEET, 'Index') ?? c.getAttribute('ss:Index')) || at + 1;
    out.set(at, c);
  }
  return out;
}

export class TranslationSheet {
  private readonly doc: Document;
  private readonly rows = new Map<string, Row[]>();
  /** language → column number */
  readonly languages = new Map<number, number>();

  constructor(xml: string) {
    this.doc = new DOMParser().parseFromString(xml.replace(/^\uFEFF/, ''), 'text/xml');
    if (this.doc.getElementsByTagName('parsererror').length) throw new Error('The translations file is not valid XML.');
    for (const sheet of Array.from(this.doc.getElementsByTagNameNS('*', 'Worksheet'))) {
      const rows = Array.from(sheet.getElementsByTagNameNS('*', 'Row'));
      const head = rows.findIndex((r) => cellsOf(r).some((c) => /^object\s*id$/i.test(textOf(c).trim())));
      if (head < 0) continue;
      const titles = [...byColumn(rows[head])].map(([n, c]) => [n, textOf(c).trim()] as const);
      const idAt = titles.find(([, t]) => /^object\s*id$/i.test(t))![0];
      const columnAt = titles.find(([, t]) => /column\s*name$/i.test(t))?.[0];
      for (const [n, t] of titles) if (/^\d{4,5}$/.test(t)) this.languages.set(Number(t), n);
      for (const el of rows.slice(head + 1)) {
        const cells = byColumn(el);
        const id = key(textOf(cells.get(idAt)));
        if (id) this.rows.set(id, [...(this.rows.get(id) ?? []), { el, column: columnAt ? textOf(cells.get(columnAt)).trim() : '' }]);
      }
    }
    if (!this.languages.size) throw new Error('The translations file has no list of localized labels.');
  }

  private row(labelId: string): Row | undefined {
    const list = this.rows.get(key(labelId));
    return list?.find((r) => /^display\s*name$/i.test(r.column)) ?? list?.[0];
  }

  has(labelId: string): boolean {
    return !!this.row(labelId);
  }

  /** The labels of one element that are not empty. */
  labels(labelId: string): Record<number, string> {
    const row = this.row(labelId);
    const out: Record<number, string> = {};
    if (!row) return out;
    const cells = byColumn(row.el);
    for (const [language, n] of this.languages) {
      const text = textOf(cells.get(n));
      if (text) out[language] = text;
    }
    return out;
  }

  /** False when the file has no place for this label. */
  set(labelId: string, language: number, text: string): boolean {
    const row = this.row(labelId);
    const column = this.languages.get(language);
    if (!row || !column) return false;
    const cells = byColumn(row.el);
    let cell = cells.get(column);
    if (!cell) {
      const next = [...cells].find(([n]) => n > column);
      cell = this.doc.createElementNS(SHEET, row.el.prefix ? `${row.el.prefix}:Cell` : 'Cell');
      cell.setAttributeNS(SHEET, 'ss:Index', String(column));
      // The cell after it was counted from its neighbour, which is a different one now.
      next?.[1].setAttributeNS(SHEET, 'ss:Index', String(next[0]));
      row.el.insertBefore(cell, next?.[1] ?? null);
    }
    let data = Array.from(cell.children).find((c) => c.localName === 'Data');
    if (!data) {
      data = this.doc.createElementNS(SHEET, cell.prefix ? `${cell.prefix}:Data` : 'Data');
      cell.appendChild(data);
    }
    data.setAttributeNS(SHEET, 'ss:Type', 'String');
    data.textContent = text;
    return true;
  }

  toXml(): string {
    return `<?xml version="1.0" encoding="utf-8"?>\n${new XMLSerializer().serializeToString(this.doc).replace(/^<\?xml[^>]*\?>\s*/, '')}`;
  }
}

export interface TranslationFile { solution: string; bytes: Uint8Array; sheet: TranslationSheet }

/** Unmanaged solutions that hold the table or one of the forms: the smallest first, the Default Solution last. */
async function candidates(client: DataverseClient, table: string, formIds: string[]): Promise<string[]> {
  const def = await client.get<{ MetadataId?: string }>(`EntityDefinitions(LogicalName=${odataString(table)})?$select=MetadataId`);
  const ids = [def?.MetadataId, ...formIds].map((x) => normalizeGuid(x)).filter(Boolean);
  if (!ids.length) return [];
  const r = await client.get<{ value: { solutionid?: { solutionid: string; uniquename: string; ismanaged: boolean; isvisible: boolean } }[] }>(
    `solutioncomponents?$select=objectid&$expand=solutionid($select=solutionid,uniquename,ismanaged,isvisible)&$filter=${ids.map((i) => `objectid eq ${i}`).join(' or ')}`,
  );
  const found = new Map((r?.value ?? []).map((c) => c.solutionid).filter((s) => s && !s.ismanaged && s.isvisible).map((s) => [s!.uniquename, s!.solutionid]));
  const sized = await Promise.all([...found].map(async ([name, id]) => {
    if (name === 'Default') return { name, size: Infinity };
    const c = await client.get<Record<string, unknown>>(`solutioncomponents?$select=solutioncomponentid&$filter=_solutionid_value eq ${id}&$count=true&$top=1`).catch(() => null);
    return { name, size: Number(c?.['@odata.count'] ?? 1e6) };
  }));
  return sized.sort((a, b) => a.size - b.size).map((s) => s.name);
}

async function exportFrom(client: DataverseClient, solution: string): Promise<TranslationFile> {
  // Reads only, so it is allowed in read-only mode. The action is documented as bound to the solutions collection.
  const opts = { isWrite: false, operation: `Export translations of ${solution}`, timeoutMs: 600_000 };
  const body = { SolutionName: solution };
  let r: { ExportTranslationFile?: string } | null;
  try {
    r = await client.action<{ ExportTranslationFile?: string }>('solutions/Microsoft.Dynamics.CRM.ExportTranslation', body, opts);
  } catch (e) {
    if (!(e instanceof DataverseError) || (e.status !== 404 && !/resource not found|no .*(resource|route)|segment/i.test(e.message))) throw e;
    r = await client.action<{ ExportTranslationFile?: string }>('ExportTranslation', body, opts);
  }
  if (!r?.ExportTranslationFile) throw new Error('Dataverse returned no translations file.');
  const bytes = base64ToBytes(r.ExportTranslationFile);
  return { solution, bytes, sheet: new TranslationSheet(await readZippedXml(bytes)) };
}

export const TranslationFileService = {
  /** Exports the translations of a solution that has the given form labels. */
  async open(client: DataverseClient, table: string, formIds: string[], labelIds: string[], onProgress?: (msg: string) => void): Promise<TranslationFile> {
    const names = await candidates(client, table, formIds);
    if (!names.length) throw new Error(`The table ${table} is not in an unmanaged solution, so its translations cannot be exported. Add the table to an unmanaged solution.`);
    let last: unknown;
    for (const name of names.slice(0, 3)) {
      onProgress?.(`Exporting the translations of solution ${name}… This can take a few minutes.`);
      try {
        const file = await exportFrom(client, name);
        if (labelIds.some((id) => file.sheet.has(id))) return file;
        last = new Error(`The translations of solution ${name} do not contain the labels of this form.`);
      } catch (e) {
        last = e;
      }
    }
    throw last;
  },

  /** Exports the same solution again, to see what is stored now. */
  reopen: (client: DataverseClient, file: TranslationFile) => exportFrom(client, file.solution),

  /** Imports the file with the changes made to its sheet. */
  async import(client: DataverseClient, file: TranslationFile): Promise<void> {
    const bytes = await replaceZippedXml(file.bytes, file.sheet.toXml());
    await client.action('ImportTranslation', { TranslationFile: bytesToBase64(bytes), ImportJobId: newId() }, { operation: `Import translations of ${file.solution}`, timeoutMs: 600_000, noRetry: true });
  },
};
