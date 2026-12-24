/** Word and Excel document templates: list, download, upload, change, delete, and copy to another environment. */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../../dataverse/errors';
import { base64ToBytes, bytesToBase64 } from '../../utils/encoding';
import { normalizeGuid } from '../../utils/guid';
import type { ZipEntry } from '../codegen/zip';
import { MetadataService } from '../MetadataService';
import { OfficePackage, type OfficeKind } from './OfficePackage';

export type TemplateScope = 'organization' | 'personal';
export const EXCEL = 1;
export const WORD = 2;

export interface DocumentTemplate {
  id: string; scope: TemplateScope; name: string; description: string; type: number; table: string;
  /** Draft templates cannot be used to generate documents. */
  draft: boolean; language?: number; modifiedOn?: string; owner?: string;
}
export type CopyStatus = 'created' | 'replaced' | 'skipped' | 'failed' | 'cancelled';
export interface CopyResult { template: DocumentTemplate; status: CopyStatus; message?: string }
export interface UploadInput { name: string; description: string; bytes: Uint8Array; table: string; scope: TemplateScope; language: number }

type Row = Record<string, any>;
const SET: Record<TemplateScope, { set: string; id: string }> = {
  organization: { set: 'documenttemplates', id: 'documenttemplateid' },
  personal: { set: 'personaldocumenttemplates', id: 'personaldocumenttemplateid' },
};
const pathOf = (t: Pick<DocumentTemplate, 'id' | 'scope'>) => `${SET[t.scope].set}(${normalizeGuid(t.id)})`;

export const extension = (type: number) => (type === WORD ? 'docx' : 'xlsx');
export const templateFileName = (t: Pick<DocumentTemplate, 'name' | 'type'>) => `${t.name.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/\.(docx|xlsx)$/i, '').replace(/[. ]+$/, '') || 'template'}.${extension(t.type)}`;
const typeOf = (kind: OfficeKind) => (kind === 'word' ? WORD : EXCEL);

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The template a copy would replace: the one with the same id, else the only one with the same name, type and table. */
export function findExisting(t: DocumentTemplate, target: DocumentTemplate[]): DocumentTemplate | 'ambiguous' | undefined {
  const scoped = target.filter((x) => x.scope === t.scope);
  const byId = scoped.find((x) => x.id === t.id);
  if (byId) return byId;
  const named = scoped.filter((x) => x.type === t.type && same(x.table, t.table) && same(x.name, t.name));
  return named.length > 1 ? 'ambiguous' : named[0];
}

/** Table type codes of an environment, read fresh: a stale code would break the template. */
async function typeCodes(client: DataverseClient): Promise<Map<string, number>> {
  const r = await client.get<{ value: { LogicalName: string; ObjectTypeCode?: number }[] }>('EntityDefinitions?$select=LogicalName,ObjectTypeCode');
  return new Map(r.value.filter((e) => typeof e.ObjectTypeCode === 'number').map((e) => [e.LogicalName, e.ObjectTypeCode as number]));
}

/** The file as it must be stored in the environment the codes belong to. */
async function prepare(bytes: Uint8Array, type: number, table: string, codes: Map<string, number>): Promise<{ bytes: Uint8Array; warning?: string }> {
  if (table && !codes.has(table)) throw new Error(`The table "${table}" does not exist in the environment.`);
  if (type !== WORD) return { bytes };
  const bindings = await OfficePackage.bindings(bytes);
  if (!bindings.length) return { bytes, warning: 'The Word file has no Dataverse fields.' };
  const missing = [...new Set(bindings.map((b) => b.table))].filter((t) => !codes.has(t));
  if (missing.length) throw new Error(`The Word file uses a table that does not exist in the environment: ${missing.join(', ')}.`);
  const other = bindings.find((b) => table && b.table !== table);
  if (other) throw new Error(`The Word file was made for the table "${other.table}", not "${table}".`);
  return OfficePackage.rebind(bytes, (t) => codes.get(t));
}

export const DocumentTemplateService = {
  async list(client: DataverseClient, scope: TemplateScope): Promise<DocumentTemplate[]> {
    const { set, id } = SET[scope];
    const rows = await client.getAll<Row>(`${set}?$select=${id},name,description,documenttype,associatedentitytypecode,status,languagecode,modifiedon${scope === 'personal' ? ',_ownerid_value' : ''}&$orderby=name`);
    return rows.map((r) => ({
      id: normalizeGuid(r[id]), scope, name: r.name ?? '', description: r.description ?? '', type: Number(r.documenttype), table: r.associatedentitytypecode && r.associatedentitytypecode !== 'none' ? String(r.associatedentitytypecode) : '',
      draft: !!r.status, language: r.languagecode ?? undefined, modifiedOn: r.modifiedon, owner: r['_ownerid_value@OData.Community.Display.V1.FormattedValue'],
    }));
  },

  async file(client: DataverseClient, t: DocumentTemplate, signal?: AbortSignal): Promise<{ bytes: Uint8Array; clientData?: string }> {
    const r = await client.get<Row>(`${pathOf(t)}?$select=content,clientdata`, { signal });
    if (!r.content) throw new Error('Dataverse returned no file for this template.');
    return { bytes: base64ToBytes(r.content), clientData: r.clientdata || undefined };
  },

  /** Files and an overview for one ZIP. A template that cannot be read is reported and the rest continues. */
  async backup(client: DataverseClient, templates: DocumentTemplate[], onItem?: (n: number, name: string) => void, signal?: AbortSignal): Promise<{ entries: ZipEntry[]; errors: { name: string; message: string }[] }> {
    const entries: ZipEntry[] = [];
    const errors: { name: string; message: string }[] = [];
    const used = new Set<string>();
    const index: Row[] = [];
    for (const [n, t] of templates.entries()) {
      if (signal?.aborted) throw new RequestAbortedError();
      onItem?.(n, t.name);
      let path = `${t.scope}/${t.table || 'no-table'}/${templateFileName(t)}`;
      if (used.has(path.toLowerCase())) path = path.replace(/(\.\w+)$/, `_${t.id.slice(0, 8)}$1`);
      used.add(path.toLowerCase());
      try {
        entries.push({ path, content: (await this.file(client, t, signal)).bytes });
        index.push({ ...t, file: path });
      } catch (e) {
        if (e instanceof RequestAbortedError) throw e;
        errors.push({ name: t.name, message: describeError(e).message });
      }
    }
    return { entries: [{ path: 'templates.json', content: JSON.stringify({ environment: client.env.name, createdOn: new Date().toISOString(), templates: index, errors }, null, 2) }, ...entries], errors };
  },

  /** What a chosen file is, before it is uploaded. */
  async inspect(bytes: Uint8Array): Promise<{ type: number; table: string }> {
    const type = typeOf(OfficePackage.kind(bytes));
    return { type, table: type === WORD ? (await OfficePackage.bindings(bytes))[0]?.table ?? '' : '' };
  },

  async upload(client: DataverseClient, input: UploadInput): Promise<{ id: string; warning?: string }> {
    const type = typeOf(OfficePackage.kind(input.bytes));
    const { bytes, warning } = await prepare(input.bytes, type, input.table, await typeCodes(client));
    const id = await client.create(SET[input.scope].set, {
      name: input.name.trim(), description: input.description.trim() || null, documenttype: type, associatedentitytypecode: input.table, languagecode: input.language, content: bytesToBase64(bytes), status: false,
    }, { operation: `Upload document template ${input.name}` });
    const state = await this.checkState(client, { id, scope: input.scope, name: input.name }, false);
    return { id, warning: [warning, state].filter(Boolean).join(' ') || undefined };
  },

  async replaceFile(client: DataverseClient, t: DocumentTemplate, file: Uint8Array): Promise<{ warning?: string }> {
    if (typeOf(OfficePackage.kind(file)) !== t.type) throw new Error(`Choose a .${extension(t.type)} file: the type of a template cannot change.`);
    const { bytes, warning } = await prepare(file, t.type, t.table, await typeCodes(client));
    // The old client data describes the old file.
    await this.write(client, t, { content: bytesToBase64(bytes), clientdata: null }, 'Replace file of');
    return { warning };
  },

  async write(client: DataverseClient, t: Pick<DocumentTemplate, 'id' | 'scope' | 'name'>, patch: Row, verb = 'Update'): Promise<void> {
    await client.patch(pathOf(t), patch, { headers: { 'If-Match': '*' }, operation: `${verb} document template ${t.name}` });
  },

  async remove(client: DataverseClient, t: DocumentTemplate): Promise<void> {
    await client.delete(pathOf(t), { operation: `Delete document template ${t.name}` });
  },

  async baseLanguage(client: DataverseClient): Promise<number> {
    return (await MetadataService.languages(client)).base;
  },

  /** Copy to another environment, one after the other. Word files get the target's table type codes. */
  async copy(source: DataverseClient, target: DataverseClient, templates: DocumentTemplate[], opts: { replace: boolean; signal?: AbortSignal; onItem?: (n: number, name: string) => void }): Promise<CopyResult[]> {
    const scopes = [...new Set(templates.map((t) => t.scope))];
    const [codes, ...lists] = await Promise.all([typeCodes(target), ...scopes.map((s) => this.list(target, s))]);
    const existing = lists.flat();
    const out: CopyResult[] = [];
    for (const [n, t] of templates.entries()) {
      if (opts.signal?.aborted) { out.push({ template: t, status: 'cancelled' }); continue; }
      opts.onItem?.(n, t.name);
      try {
        const match = findExisting(t, existing);
        if (match === 'ambiguous') throw new Error('The target has several templates with this name, type and table. Rename or delete the extra ones first.');
        if (match && !opts.replace) { out.push({ template: t, status: 'skipped', message: 'Already in the target.' }); continue; }
        const file = await this.file(source, t, opts.signal);
        const { bytes, warning } = await prepare(file.bytes, t.type, t.table, codes);
        const body: Row = { name: t.name, description: t.description || null, content: bytesToBase64(bytes), clientdata: file.clientData ?? null, status: t.draft };
        let saved: DocumentTemplate;
        if (match) {
          // The type and table of an existing template stay; a same-id template of another kind is not overwritten.
          if (match.type !== t.type || !same(match.table, t.table)) throw new Error('The target has a template with the same ID but another type or table.');
          await this.write(target, match, body, 'Replace');
          saved = match;
        } else {
          // The id is kept, so flows and code that refer to the template keep working in the target.
          const id = await target.create(SET[t.scope].set, { ...body, [SET[t.scope].id]: t.id, documenttype: t.type, associatedentitytypecode: t.table || null, ...(t.language ? { languagecode: t.language } : {}) }, { operation: `Copy document template ${t.name}` });
          saved = { ...t, id };
          existing.push(saved);
        }
        out.push({ template: t, status: match ? 'replaced' : 'created', message: [warning, await this.checkState(target, saved, t.draft)].filter(Boolean).join(' ') || undefined });
      } catch (e) {
        out.push(e instanceof RequestAbortedError ? { template: t, status: 'cancelled', message: 'Cancelled while this template was being copied; check it in the target.' } : { template: t, status: 'failed', message: describeError(e).message });
      }
    }
    return out;
  },

  /** Some environments store a new template as a draft whatever was sent; set the state again when it differs. */
  async checkState(client: DataverseClient, t: Pick<DocumentTemplate, 'id' | 'scope' | 'name'>, draft: boolean): Promise<string | undefined> {
    try {
      const now = await client.get<Row>(`${pathOf(t)}?$select=status`);
      if (!!now.status !== draft) await this.write(client, t, { status: draft }, draft ? 'Deactivate' : 'Activate');
      return undefined;
    } catch (e) { return `Saved, but its status could not be checked: ${describeError(e).message}`; }
  },
};
