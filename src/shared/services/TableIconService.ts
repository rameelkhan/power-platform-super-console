/** Table icons: an SVG web resource named in the table's IconVectorName. */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../dataverse/errors';
import { labelText } from '../utils/format';
import { base64ToUtf8, utf8ToBase64 } from '../utils/encoding';
import { normalizeGuid } from '../utils/guid';
import { stripForPut } from './AuditingManagerService';
import { MetadataService } from './MetadataService';
import { groupsOf, mapLimit } from '../utils/parallel';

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

/** The site did not let the extension read the file; the user can allow that one site and try again. */
export class SiteAccessError extends Error {
  constructor(readonly origin: string) {
    super(`${new URL(origin).host} does not let other sites read its files.`);
    this.name = 'SiteAccessError';
  }
}

const MAX_SVG = 1024 * 1024;

/** Reads the text of an SVG at a public address. No cookies, referrer or environment details are sent. */
export async function fetchSvg(address: string): Promise<{ text: string; name: string }> {
  let url: URL;
  try { url = new URL(address.trim()); } catch { throw new Error('Enter the full address of the SVG file, starting with https://.'); }
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Only public https:// addresses can be used.');
  let res: Response;
  try {
    res = await fetch(url.href, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    if ((e as Error).name === 'TimeoutError') throw new Error(`${url.host} did not answer in time.`);
    throw new SiteAccessError(url.origin);
  }
  if (!res.ok) throw new Error(`${url.host} answered ${res.status}${res.status === 401 || res.status === 403 ? '. The file is not public' : ''}.`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_SVG) throw new Error('The file is larger than 1 MB, which is too large for an icon.');
  const text = await res.text();
  if (text.length > MAX_SVG) throw new Error('The file is larger than 1 MB, which is too large for an icon.');
  if (/^\s*(<!doctype html|<html)/i.test(text)) throw new Error('This address is a web page, not an SVG file. Use the direct link to the file.');
  const last = url.pathname.split('/').filter(Boolean).pop() ?? '';
  return { text, name: last.replace(/\.svg$/i, '').replace(/%[0-9a-f]{2}/gi, '-') || 'icon' };
}

export const svgDataUrl = (svg: string) => `data:image/svg+xml;base64,${utf8ToBase64(svg)}`;

export const validResourceName = (name: string) => /^[A-Za-z][A-Za-z0-9]{1,7}_[A-Za-z0-9_./-]+$/.test(name) && !name.includes('//') && !name.includes('..');

const SUFFIX_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
/** Six random letters and digits, for example A7P992. */
export const randomSuffix = () => Array.from(crypto.getRandomValues(new Uint32Array(6)), (n) => SUFFIX_CHARS[n % SUFFIX_CHARS.length]).join('');
export const validSuffix = (suffix: string) => /^[A-Za-z0-9_-]{0,40}$/.test(suffix);

/** The name of a table's icon: <prefix>_/images/entity/<table without its own prefix>[-<suffix>].svg */
export const iconResourceName = (prefix: string, table: string, suffix = '') => `${prefix}_/images/entity/${table.replace(/^[^_]+_/, '')}${suffix && `-${suffix}`}.svg`;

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
    await mapLimit(groupsOf(names, 15), async (part) => {
      const filter = part.map((n) => `name eq ${odataString(n)}`).join(' or ');
      for (const w of await client.getAll<Row>(`webresourceset?$select=name,content&$filter=webresourcetype eq ${SVG} and (${encodeURIComponent(filter)})`)) if (w.content) out[w.name] = `data:image/svg+xml;base64,${w.content}`;
    });
    return out;
  },

  /**
   * Create the web resource. Names are unique in Dataverse, so the name is looked up only when the creation is refused:
   * the web resource that has it is used if it is exactly this picture, and is never changed.
   */
  async createResource(client: DataverseClient, input: { name: string; displayName: string; svg: string; solution?: string }): Promise<SvgResource> {
    if (!validResourceName(input.name)) throw new Error('The web resource name must start with a publisher prefix (for example new_) and may contain letters, digits, _ . / and -.');
    const svg = cleanSvg(input.svg);
    try {
      const id = await client.create('webresourceset', { name: input.name, displayname: input.displayName || input.name, webresourcetype: SVG, content: utf8ToBase64(svg) }, { operation: `Create icon ${input.name}`, headers: input.solution ? { 'MSCRM.SolutionUniqueName': input.solution } : {} });
      return { id, name: input.name, displayName: input.displayName };
    } catch (e) {
      if (e instanceof RequestAbortedError) throw e;
      const found = (await client.get<{ value: Row[] }>(`webresourceset?$select=webresourceid,name,displayname,content,webresourcetype&$filter=name eq ${encodeURIComponent(odataString(input.name))}`).catch(() => null))?.value[0];
      if (!found) throw e;
      if (found.webresourcetype === SVG && found.content && base64ToUtf8(found.content) === svg) return { id: normalizeGuid(found.webresourceid), name: found.name, displayName: found.displayname ?? '' };
      throw new Error(`A web resource named "${input.name}" already exists with other content. Choose the icon again and add a suffix.`);
    }
  },

  /**
   * Set (or with null clear) the icon of several tables, the same one or one of its own for each, one after the other because Dataverse locks its metadata.
   * Each table is read, sent back complete with one property changed, and read again to check. Then all are published.
   */
  async assign(client: DataverseClient, tables: IconTable[], icon: SvgResource | ((t: IconTable) => Promise<SvgResource>) | null, opts: { solution?: string; signal?: AbortSignal; onItem?: (n: number, name: string) => void } = {}): Promise<{ results: AssignResult[]; publishError?: string }> {
    const results: AssignResult[] = [];
    const used = new Set<string>();
    for (const [n, table] of tables.entries()) {
      if (opts.signal?.aborted) { results.push({ table, ok: false, message: 'Cancelled before it was changed.' }); continue; }
      opts.onItem?.(n, table.displayName);
      try {
        const def = await client.get<Row>(path(table.logicalName), { headers: STRONG });
        const locked = lockedReason(def);
        if (locked) throw new Error(locked);
        const own = typeof icon === 'function' ? await icon(table) : icon;
        const wanted = own?.name ?? '';
        if (own) used.add(own.id);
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
      await MetadataService.publish(client, { entities: done, webResourceIds: [...used] });
      return { results };
    } catch (e) { return { results, publishError: describeError(e).message }; }
  },
};
