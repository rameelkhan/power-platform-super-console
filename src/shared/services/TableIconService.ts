/** Table icons: an SVG web resource named in the table's IconVectorName. */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../dataverse/errors';
import { labelText } from '../utils/format';
import { base64ToUtf8, utf8ToBase64 } from '../utils/encoding';
import { normalizeGuid } from '../utils/guid';
import { stripForPut } from './AuditingManagerService';
import { MetadataService } from './MetadataService';

export interface IconTable { logicalName: string; displayName: string; icon: string; custom: boolean; managed: boolean; locked?: string }
export interface SvgResource { id: string; name: string; displayName: string }
export interface AssignResult { table: IconTable; ok: boolean; message?: string }

type Row = Record<string, any>;
const SVG = 11;
const path = (table: string) => `EntityDefinitions(LogicalName=${odataString(table)})`;
const STRONG = { Consistency: 'Strong' };

/** Why the icon of a table cannot be changed, or undefined when it can. */
export function lockedReason(e: { IsCustomEntity?: boolean; IsCustomizable?: { Value: boolean } }): string | undefined {
  if (!e.IsCustomEntity) return 'Standard table: Dataverse only supports own icons for custom tables.';
  if (e.IsCustomizable?.Value === false) return 'The publisher of this table does not allow changes.';
  return undefined;
}

/** Checks an SVG and returns it cleaned for use as an icon. Anything that could run code or load other files is refused. */
export function cleanSvg(text: string): string {
  const doc = new DOMParser().parseFromString(text.replace(/^\uFEFF/, ''), 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || root.localName !== 'svg') throw new Error('This is not a valid SVG file.');
  for (const el of [root, ...Array.from(root.getElementsByTagName('*'))]) {
    if (/^(script|foreignObject|iframe|object|embed)$/i.test(el.localName)) throw new Error(`The SVG contains <${el.localName}>, which is not allowed in an icon.`);
    for (const a of Array.from(el.attributes)) {
      if (/^on/i.test(a.localName)) throw new Error(`The SVG contains the script attribute "${a.name}", which is not allowed in an icon.`);
      if (a.localName === 'href' && !/^(#|data:image\/(png|jpe?g|gif);)/i.test(a.value.trim())) throw new Error('The SVG refers to another file or address, which is not allowed in an icon.');
    }
  }
  if (!root.getAttribute('viewBox')) {
    const w = parseFloat(root.getAttribute('width') ?? ''); const h = parseFloat(root.getAttribute('height') ?? '');
    if (!(w > 0 && h > 0)) throw new Error('The SVG has no viewBox and no size, so it cannot be scaled.');
    root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  // Without a default size some places in an app show the icon too large.
  if (!root.getAttribute('width') || !root.getAttribute('height')) { root.setAttribute('width', '16'); root.setAttribute('height', '16'); }
  return new XMLSerializer().serializeToString(root);
}

export const svgDataUrl = (svg: string) => `data:image/svg+xml;base64,${utf8ToBase64(svg)}`;

export const validResourceName = (name: string) => /^[A-Za-z][A-Za-z0-9]{1,7}_[A-Za-z0-9_./-]+$/.test(name) && !name.includes('//') && !name.includes('..');

export const TableIconService = {
  async tables(client: DataverseClient): Promise<IconTable[]> {
    const r = await client.get<{ value: Row[] }>('EntityDefinitions?$select=LogicalName,DisplayName,IsCustomEntity,IsManaged,IsCustomizable,IsIntersect,IconVectorName', { headers: STRONG });
    return r.value.filter((e) => !e.IsIntersect).map((e) => ({
      logicalName: e.LogicalName, displayName: labelText(e.DisplayName) || e.LogicalName, icon: e.IconVectorName ?? '', custom: !!e.IsCustomEntity, managed: !!e.IsManaged, locked: lockedReason(e),
    })).sort((a, b) => a.displayName.localeCompare(b.displayName));
  },

  async resources(client: DataverseClient): Promise<SvgResource[]> {
    const rows = await client.getAll<Row>(`webresourceset?$select=webresourceid,name,displayname&$filter=webresourcetype eq ${SVG} and ishidden/Value eq false&$orderby=name`);
    return rows.map((w) => ({ id: normalizeGuid(w.webresourceid), name: w.name, displayName: w.displayname ?? '' }));
  },

  /** Pictures by web resource name, for the previews. Names that do not exist are missing from the answer. */
  async pictures(client: DataverseClient, names: string[]): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (let i = 0; i < names.length; i += 15) {
      const filter = names.slice(i, i + 15).map((n) => `name eq ${odataString(n)}`).join(' or ');
      for (const w of await client.getAll<Row>(`webresourceset?$select=name,content&$filter=webresourcetype eq ${SVG} and (${encodeURIComponent(filter)})`)) if (w.content) out[w.name] = `data:image/svg+xml;base64,${w.content}`;
    }
    return out;
  },

  /** Create the web resource, or use the one that already has this name and exactly this picture. */
  async createResource(client: DataverseClient, input: { name: string; displayName: string; svg: string; solution?: string }): Promise<SvgResource> {
    if (!validResourceName(input.name)) throw new Error('The web resource name must start with a publisher prefix (for example new_) and may contain letters, digits, _ . / and -.');
    const svg = cleanSvg(input.svg);
    const found = (await client.get<{ value: Row[] }>(`webresourceset?$select=webresourceid,name,displayname,content,webresourcetype&$filter=name eq ${encodeURIComponent(odataString(input.name))}`)).value[0];
    if (found) {
      if (found.webresourcetype === SVG && found.content && base64ToUtf8(found.content) === svg) return { id: normalizeGuid(found.webresourceid), name: found.name, displayName: found.displayname ?? '' };
      throw new Error(`A web resource named "${input.name}" already exists with other content. Choose another name, or pick it from the existing icons.`);
    }
    const id = await client.create('webresourceset', { name: input.name, displayname: input.displayName || input.name, webresourcetype: SVG, content: utf8ToBase64(svg) }, { operation: `Create icon ${input.name}`, headers: input.solution ? { 'MSCRM.SolutionUniqueName': input.solution } : {} });
    return { id, name: input.name, displayName: input.displayName };
  },

  /**
   * Set (or with '' clear) the icon of several tables, one after the other because Dataverse locks its metadata.
   * Each table is read, sent back complete with one property changed, and read again to check. Then all are published.
   */
  async assign(client: DataverseClient, tables: IconTable[], icon: SvgResource | null, opts: { solution?: string; signal?: AbortSignal; onItem?: (n: number, name: string) => void } = {}): Promise<{ results: AssignResult[]; publishError?: string }> {
    const results: AssignResult[] = [];
    const wanted = icon?.name ?? '';
    for (const [n, table] of tables.entries()) {
      if (opts.signal?.aborted) { results.push({ table, ok: false, message: 'Cancelled before it was changed.' }); continue; }
      opts.onItem?.(n, table.displayName);
      try {
        const def = await client.get<Row>(path(table.logicalName), { headers: STRONG });
        const locked = lockedReason(def);
        if (locked) throw new Error(locked);
        if ((def.IconVectorName ?? '') !== wanted) {
          await client.put(path(table.logicalName), { ...stripForPut(def), IconVectorName: wanted }, {
            operation: `${wanted ? 'Set' : 'Remove'} icon · ${table.logicalName}`, headers: { ...STRONG, 'MSCRM.MergeLabels': 'true', ...(opts.solution ? { 'MSCRM.SolutionUniqueName': opts.solution } : {}) },
          });
          const now = await client.get<Row>(`${path(table.logicalName)}?$select=IconVectorName`, { headers: STRONG });
          if ((now.IconVectorName ?? '') !== wanted) throw new Error(`Dataverse accepted the change but still reports ${now.IconVectorName ? `"${now.IconVectorName}"` : 'no icon'}.`);
        }
        results.push({ table, ok: true });
      } catch (e) {
        results.push({ table, ok: false, message: e instanceof RequestAbortedError ? 'Cancelled while it was being changed.' : describeError(e).message });
      }
    }
    // Also after a cancel: what was changed should not stay unpublished.
    const done = results.filter((r) => r.ok).map((r) => r.table.logicalName);
    if (!done.length) return { results };
    try {
      await MetadataService.publish(client, { entities: done, webResourceIds: icon ? [icon.id] : [] });
      return { results };
    } catch (e) { return { results, publishError: describeError(e).message }; }
  },
};
