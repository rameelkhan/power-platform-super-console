/** Word and Excel document templates: list, download, upload, change, delete, and copy to another environment. */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../../dataverse/errors';
import { base64ToBytes, bytesToBase64 } from '../../utils/encoding';
import { normalizeGuid } from '../../utils/guid';
import type { ZipEntry } from '../codegen/zip';
import { MetadataService } from '../MetadataService';
import { OfficePackage, type OfficeKind, type WordFields } from './OfficePackage';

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
/** One of several files to upload: a new template, a new file for an existing one, or not usable. */
export interface UploadPlan { fileName: string; name: string; bytes: Uint8Array; type: number; table: string; action: 'create' | 'replace' | 'ignore'; existing?: DocumentTemplate; reason?: string }
export interface TemplateRelationship { name: string; kind: '1:N' | 'N:1' | 'N:N'; table: string }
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

/** Files take longer than ordinary requests. */
const FILE_TIMEOUT = 180_000;
const MIME: Record<number, string> = { [WORD]: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', [EXCEL]: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
export const templateBlob = (bytes: Uint8Array, type: number) => new Blob([bytes as BlobPart], { type: MIME[type] });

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
  await OfficePackage.check(bytes);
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

  async file(client: DataverseClient, t: DocumentTemplate, signal?: AbortSignal): Promise<{ bytes: Uint8Array; clientData?: string; damaged?: string }> {
    const r = await client.get<Row>(`${pathOf(t)}?$select=content,clientdata`, { signal, timeoutMs: FILE_TIMEOUT });
    if (!r.content) throw new Error('Dataverse returned no file for this template.');
    const bytes = base64ToBytes(r.content);
    let damaged: string | undefined;
    try { await OfficePackage.check(bytes); } catch (e) { damaged = `The file stored in ${client.env.name} is not usable: ${describeError(e).message}`; }
    return { bytes, clientData: r.clientdata || undefined, damaged };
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
        const file = await this.file(client, t, signal);
        entries.push({ path, content: file.bytes });
        index.push({ ...t, file: path, ...(file.damaged ? { damaged: file.damaged } : {}) });
        if (file.damaged) errors.push({ name: t.name, message: `In the ZIP, but damaged. ${file.damaged}` });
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
    }, { operation: `Upload document template ${input.name}`, timeoutMs: FILE_TIMEOUT });
    const state = await this.checkState(client, { id, scope: input.scope, name: input.name }, false, bytes);
    return { id, warning: [warning, state].filter(Boolean).join(' ') || undefined };
  },

  async replaceFile(client: DataverseClient, t: DocumentTemplate, file: Uint8Array): Promise<{ warning?: string }> {
    if (typeOf(OfficePackage.kind(file)) !== t.type) throw new Error(`Choose a .${extension(t.type)} file: the type of a template cannot change.`);
    const { bytes, warning } = await prepare(file, t.type, t.table, await typeCodes(client));
    // Only the file: clientdata holds the data range and columns of an Excel template and who may see the template. Without it the template breaks.
    await this.write(client, t, { content: bytesToBase64(bytes) }, 'Replace file of');
    return { warning: [warning, await this.checkFile(client, t, bytes)].filter(Boolean).join(' ') || undefined };
  },

  async write(client: DataverseClient, t: Pick<DocumentTemplate, 'id' | 'scope' | 'name'>, patch: Row, verb = 'Update'): Promise<void> {
    await client.patch(pathOf(t), patch, { headers: { 'If-Match': '*' }, operation: `${verb} document template ${t.name}`, ...('content' in patch ? { timeoutMs: FILE_TIMEOUT } : {}) });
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
        if (file.damaged) throw new Error(file.damaged);
        const { bytes, warning } = await prepare(file.bytes, t.type, t.table, codes);
        const body: Row = { name: t.name, description: t.description || null, content: bytesToBase64(bytes), ...(file.clientData ? { clientdata: file.clientData } : {}), status: t.draft };
        let saved: DocumentTemplate;
        if (match) {
          // The type and table of an existing template stay; a same-id template of another kind is not overwritten.
          if (match.type !== t.type || !same(match.table, t.table)) throw new Error('The target has a template with the same ID but another type or table.');
          await this.write(target, match, body, 'Replace');
          saved = match;
        } else {
          // The id is kept, so flows and code that refer to the template keep working in the target.
          const id = await target.create(SET[t.scope].set, { ...body, [SET[t.scope].id]: t.id, documenttype: t.type, associatedentitytypecode: t.table || null, ...(t.language ? { languagecode: t.language } : {}) }, { operation: `Copy document template ${t.name}`, timeoutMs: FILE_TIMEOUT });
          saved = { ...t, id };
          existing.push(saved);
        }
        out.push({ template: t, status: match ? 'replaced' : 'created', message: [warning, await this.checkState(target, saved, t.draft, bytes)].filter(Boolean).join(' ') || undefined });
      } catch (e) {
        out.push(e instanceof RequestAbortedError ? { template: t, status: 'cancelled', message: 'Cancelled while this template was being copied; check it in the target.' } : { template: t, status: 'failed', message: describeError(e).message });
      }
    }
    return out;
  },

  /** What to do with several files: a template with the name and type of the file gets the new file, otherwise a new one is made. */
  async planUpload(files: { name: string; bytes: () => Promise<Uint8Array> }[], existing: DocumentTemplate[]): Promise<UploadPlan[]> {
    const out: UploadPlan[] = [];
    const seen = new Set<string>();
    for (const f of files) {
      const name = f.name.replace(/\.(docx|xlsx)$/i, '').trim();
      let plan: UploadPlan = { fileName: f.name, name, bytes: new Uint8Array(), type: 0, table: '', action: 'ignore' };
      try {
        const bytes = await f.bytes();
        await OfficePackage.check(bytes);
        plan = { ...plan, bytes, ...(await this.inspect(bytes)) };
        const key = `${name.toLowerCase()}/${plan.type}`;
        const matches = existing.filter((t) => t.type === plan.type && same(t.name, name) && (!plan.table || same(t.table, plan.table)));
        if (plan.type === WORD && !plan.table) plan.reason = 'The Word file has no Dataverse fields.';
        else if (seen.has(key)) plan.reason = 'Another chosen file has the same name and type.';
        else if (matches.length > 1) plan.reason = 'Several templates have this name and type.';
        else plan = { ...plan, action: matches.length ? 'replace' : 'create', existing: matches[0], table: matches[0]?.table ?? plan.table };
        seen.add(key);
      } catch (e) { plan.reason = describeError(e).message; }
      out.push(plan);
    }
    return out;
  },

  /** The fields in a Word file, and the relationships its table has now. */
  async fieldOptions(client: DataverseClient, bytes: Uint8Array): Promise<{ fields: WordFields; relationships: TemplateRelationship[] }> {
    const fields = await OfficePackage.fields(bytes);
    const path = `EntityDefinitions(LogicalName='${fields.table}')`;
    type Rel = { SchemaName: string; ReferencingEntity: string; ReferencedEntity: string; Entity1LogicalName: string; Entity2LogicalName: string };
    const read = async (kind: string, select: string) => (await client.get<{ value: Rel[] }>(`${path}/${kind}?$select=SchemaName,${select}`)).value;
    const [many, one, both] = await Promise.all([read('OneToManyRelationships', 'ReferencingEntity'), read('ManyToOneRelationships', 'ReferencedEntity'), read('ManyToManyRelationships', 'Entity1LogicalName,Entity2LogicalName')]);
    const all: TemplateRelationship[] = [
      ...one.map((r) => ({ name: r.SchemaName, kind: 'N:1' as const, table: r.ReferencedEntity })),
      ...many.map((r) => ({ name: r.SchemaName, kind: '1:N' as const, table: r.ReferencingEntity })),
      ...both.map((r) => ({ name: r.SchemaName, kind: 'N:N' as const, table: r.Entity1LogicalName === fields.table ? r.Entity2LogicalName : r.Entity1LogicalName })),
    ];
    // A table related to itself lists the same relationship twice.
    return { fields, relationships: [...new Map(all.map((r) => [r.name, r])).values()].sort((a, b) => a.name.localeCompare(b.name)) };
  },

  /** The same Word file with the current columns of its table and of the chosen relationships. Fields used in the text always stay. */
  async refreshFields(client: DataverseClient, bytes: Uint8Array, chosen: TemplateRelationship[], signal?: AbortSignal): Promise<{ bytes: Uint8Array; warning?: string }> {
    const fields = await OfficePackage.fields(bytes);
    const cache = new Map<string, Promise<string[]>>();
    const columnsOf = (table: string) => {
      if (!cache.has(table)) cache.set(table, client.get<{ value: { LogicalName: string }[] }>(`EntityDefinitions(LogicalName='${table}')/Attributes?$select=LogicalName`, { signal }).then((r) => r.value.map((a) => a.LogicalName).sort()));
      return cache.get(table)!;
    };
    const gone: string[] = [];
    const keep = (now: string[], relationship?: string) => {
      const missing = fields.used.filter((u) => u.relationship === relationship && u.column && !now.includes(u.column)).map((u) => u.column);
      gone.push(...missing.map((c) => (relationship ? `${relationship}/${c}` : c)));
      return [...now, ...missing];
    };
    const columns = keep(await columnsOf(fields.table));
    const groups: WordFields['relationships'] = [];
    for (const r of chosen) {
      if (signal?.aborted) throw new RequestAbortedError();
      groups.push({ name: r.name, columns: keep(await columnsOf(r.table), r.name) });
    }
    const names = new Set(chosen.map((r) => r.name));
    for (const r of fields.relationships.filter((x) => !names.has(x.name) && fields.used.some((u) => u.relationship === x.name))) { groups.push(r); gone.push(r.name); }
    return { bytes: await OfficePackage.setFields(bytes, columns, groups), warning: gone.length ? `The document uses fields that were not found or not chosen; they were kept: ${gone.join(', ')}.` : undefined };
  },

  /** Read a saved file back: the environment must hold a file that can be opened. */
  async checkFile(client: DataverseClient, t: Pick<DocumentTemplate, 'id' | 'scope'>, sent: Uint8Array): Promise<string | undefined> {
    try {
      const stored = base64ToBytes((await client.get<Row>(`${pathOf(t)}?$select=content`, { timeoutMs: FILE_TIMEOUT })).content ?? '');
      if (stored.length === sent.length && stored.every((b, i) => b === sent[i])) return undefined;
      await OfficePackage.check(stored);
      return undefined;
    } catch (e) { return `Saved, but the stored file could not be confirmed: ${describeError(e).message}`; }
  },

  /** Some environments store a new template as a draft whatever was sent; set the state again when it differs. */
  async checkState(client: DataverseClient, t: Pick<DocumentTemplate, 'id' | 'scope' | 'name'>, draft: boolean, sent?: Uint8Array): Promise<string | undefined> {
    try {
      const now = await client.get<Row>(`${pathOf(t)}?$select=status`);
      if (!!now.status !== draft) await this.write(client, t, { status: draft }, draft ? 'Deactivate' : 'Activate');
      return sent ? await this.checkFile(client, t, sent) : undefined;
    } catch (e) { return `Saved, but its status could not be checked: ${describeError(e).message}`; }
  },
};
