/** Plug-in assemblies, their classes, steps and images: read, register, update and unregister through the Web API. */
import { headerValue, odataString, type DataverseClient } from '../../dataverse/DataverseClient';
import { describeError, RequestTimeoutError } from '../../dataverse/errors';
import { isGuid, newId, normalizeGuid } from '../../utils/guid';
import { bytesToBase64 } from '../../utils/encoding';
import type { AssemblyClass, AssemblyInfo } from './DotNetAssembly';
import { groupsOf, mapLimit } from '../../utils/parallel';

export interface PluginAssembly {
  id: string; name: string; version: string; culture: string; publicKeyToken: string; isolation: number; sourceType: number;
  managed: boolean; microsoft: boolean; packageId?: string; description?: string; modifiedOn?: string;
}
export interface StepImage { id: string; name: string; alias: string; type: number; attributes: string; property: string }
export interface PluginStep {
  id: string; typeId: string; name: string; messageId: string; message: string; filterId?: string; table: string; stage: number; mode: number; rank: number;
  filteringAttributes: string; enabled: boolean; managed: boolean; description: string; configuration: string; asyncAutoDelete: boolean;
  secureConfigId?: string; runAsId?: string; runAsName?: string; images: StepImage[];
}
export interface PluginType { id: string; typeName: string; workflow: boolean; managed: boolean; steps: PluginStep[] }

export const STAGES: Record<number, string> = { 10: 'Pre-validation', 20: 'Pre-operation', 40: 'Post-operation' };
export const IMAGE_TYPES = ['Pre-image', 'Post-image', 'Both'];
export const ISOLATION: Record<number, string> = { 1: 'None', 2: 'Sandbox', 3: 'External' };

/** The request (or response) property an image is taken from. Messages that are not listed do not support images. */
export const IMAGE_PROPERTY: Record<string, string> = {
  Assign: 'Target', Create: 'Id', Delete: 'Target', DeliverIncoming: 'EmailId', DeliverPromote: 'EmailId', Merge: 'Target', Route: 'Target', Send: 'EmailId',
  SetState: 'EntityMoniker', SetStateDynamicEntity: 'EntityMoniker', Update: 'Target', CreateMultiple: 'Ids', UpdateMultiple: 'Targets',
};

export interface StepDraft {
  id?: string; typeId: string; name: string; messageId: string; message: string; filterId?: string; table: string; stage: number; mode: number; rank: number;
  filteringAttributes: string; description: string; configuration: string; asyncAutoDelete: boolean;
  /** Empty: leave as it is. The stored value is never read back. */
  secureConfiguration: string; secureConfigId?: string;
  /** Empty: the calling user. Otherwise a user id, e-mail, user name or full name. */
  runAs: string; hadRunAs?: boolean;
}

type Row = Record<string, any>;
const g = (v: unknown) => normalizeGuid(String(v ?? ''));
const FORMATTED = '@OData.Community.Display.V1.FormattedValue';
export const cleanColumns = (v: string) => Array.from(new Set(v.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))).join(',');
export const defaultStepName = (typeName: string, message: string, table: string) => `${typeName}: ${message || '?'} of ${table || 'any table'}`.slice(0, 256);

export function validateStep(d: StepDraft): string[] {
  const out: string[] = [];
  if (!d.messageId) out.push('Choose a message from the list.');
  if (!d.name.trim()) out.push('Enter a name.');
  if (d.name.length > 256) out.push('The name can have at most 256 characters.');
  if (d.mode === 1 && d.stage !== 40) out.push('Asynchronous steps can only run in Post-operation.');
  if (!Number.isInteger(d.rank) || d.rank < 0) out.push('The execution order must be a whole number, 0 or higher.');
  if (d.filteringAttributes.trim() && !/^Update(Multiple)?$/.test(d.message)) out.push('Filtering columns only apply to Update.');
  return out;
}

export function validateImage(i: Omit<StepImage, 'id' | 'property'>, step: Pick<PluginStep, 'message' | 'stage'>): string[] {
  const out: string[] = [];
  if (!IMAGE_PROPERTY[step.message]) out.push(`The ${step.message} message does not support images.`);
  if (!i.name.trim() || !i.alias.trim()) out.push('Enter a name and an alias.');
  if (i.type !== 0 && step.stage !== 40) out.push('A post-image needs a step in Post-operation.');
  if (i.type !== 0 && step.message === 'Delete') out.push('Delete has no post-image: the record is gone.');
  if (i.type !== 1 && step.message.startsWith('Create')) out.push('Create has no pre-image: the record did not exist.');
  return out;
}

export interface UpdatePlan { problems: string[]; warnings: string[]; added: AssemblyClass[]; removed: PluginType[] }

/** What replacing the DLL of a registered assembly means, before anything is changed. */
export function planUpdate(current: PluginAssembly, types: PluginType[], next: AssemblyInfo): UpdatePlan {
  const problems: string[] = [];
  const warnings: string[] = [];
  if (current.managed) problems.push('This assembly is managed. Update it through its solution.');
  if (current.packageId) problems.push('This assembly belongs to a plug-in package. Update the package (.nupkg) instead.');
  if (next.name !== current.name) problems.push(`The file is “${next.name}”, not “${current.name}”.`);
  if ((next.publicKeyToken || '') !== (current.publicKeyToken || '').toLowerCase()) problems.push(`The file is signed with another key (${next.publicKeyToken || 'not signed'} instead of ${current.publicKeyToken || 'not signed'}).`);
  const [a, b] = [current.version, next.version].map((x) => x.split('.').slice(0, 2).join('.'));
  if (a !== b) warnings.push(`The major or minor version changes (${current.version} → ${next.version}). Dataverse treats that as a different assembly and may refuse the update; registering it as a new assembly is the usual way.`);
  const registered = new Set(types.map((x) => x.typeName));
  const inFile = new Set(next.classes.map((x) => x.typeName));
  const removed = types.filter((x) => !inFile.has(x.typeName));
  for (const x of removed.filter((r) => r.steps.length)) problems.push(`${x.typeName} is not in the file but has ${x.steps.length} step(s). Unregister those steps first.`);
  return { problems, warnings, added: next.classes.filter((x) => !registered.has(x.typeName)), removed };
}

const ASM = 'pluginassemblyid,name,version,culture,publickeytoken,isolationmode,sourcetype,ismanaged,description,modifiedon';
const MICROSOFT_KEYS = ['31bf3856ad364e35', 'b77a5c561934e089', 'b03f5f7f11d50a3a'];

/** Rows whose lookup is one of many ids, in several requests, a few at the same time. */
async function byIds(client: DataverseClient, set: string, query: string, column: string, ids: string[], signal?: AbortSignal): Promise<Row[]> {
  return (await mapLimit(groupsOf(ids, 15), (part) => client.getAll<Row>(`${set}?${query}&$filter=${part.map((x) => `${column} eq ${x}`).join(' or ')}`, { signal }))).flat();
}

export const inSolution = (solution?: string): Record<string, string> => (solution ? { 'MSCRM.SolutionUniqueName': solution } : {});

/**
 * Dataverse checks and loads the DLL before it answers, which can take minutes on a busy environment. Just under five
 * minutes, because the browser stops an extension's background worker when one task lasts longer than that.
 */
const WRITE_MS = 280_000;

export const PluginRegistrationService = {
  async assemblies(client: DataverseClient, signal?: AbortSignal): Promise<PluginAssembly[]> {
    const read = (select: string) => client.getAll<Row>(`pluginassemblies?$select=${select}&$orderby=name`, { signal });
    let rows: Row[];
    // Environments without plug-in packages do not have the package lookup.
    try { rows = await read(`${ASM},_packageid_value`); } catch (e) { if (describeError(e).status !== 400) throw e; rows = await read(ASM); }
    return rows.map((r) => ({
      id: g(r.pluginassemblyid), name: r.name ?? '', version: r.version ?? '', culture: r.culture ?? '', publicKeyToken: r.publickeytoken ?? '', isolation: r.isolationmode, sourceType: r.sourcetype,
      managed: !!r.ismanaged, microsoft: MICROSOFT_KEYS.includes(String(r.publickeytoken ?? '').toLowerCase()) || /^(Microsoft|System)\./.test(r.name ?? ''),
      packageId: g(r._packageid_value) || undefined, description: r.description ?? undefined, modifiedOn: r.modifiedon ?? undefined,
    }));
  },

  /** The classes of an assembly with their steps and images. */
  async types(client: DataverseClient, assemblyId: string, signal?: AbortSignal): Promise<PluginType[]> {
    const types = await client.getAll<Row>(`plugintypes?$select=plugintypeid,typename,isworkflowactivity,ismanaged&$filter=_pluginassemblyid_value eq ${g(assemblyId)}&$orderby=typename`, { signal });
    const steps = await byIds(client, 'sdkmessageprocessingsteps',
      '$select=sdkmessageprocessingstepid,name,stage,mode,rank,filteringattributes,statecode,ismanaged,description,configuration,asyncautodelete,_plugintypeid_value,_sdkmessageid_value,_sdkmessagefilterid_value,_sdkmessageprocessingstepsecureconfigid_value,_impersonatinguserid_value&$expand=sdkmessageid($select=name),sdkmessagefilterid($select=primaryobjecttypecode)',
      '_plugintypeid_value', types.map((x) => g(x.plugintypeid)), signal);
    const images = await byIds(client, 'sdkmessageprocessingstepimages', '$select=sdkmessageprocessingstepimageid,name,entityalias,imagetype,attributes,messagepropertyname,_sdkmessageprocessingstepid_value', '_sdkmessageprocessingstepid_value', steps.map((s) => g(s.sdkmessageprocessingstepid)), signal);
    const mapped = steps.map((s): PluginStep => {
      const table = s.sdkmessagefilterid?.primaryobjecttypecode;
      return {
        id: g(s.sdkmessageprocessingstepid), typeId: g(s._plugintypeid_value), name: s.name ?? '', messageId: g(s._sdkmessageid_value), message: s.sdkmessageid?.name ?? '', filterId: g(s._sdkmessagefilterid_value) || undefined,
        table: table && table !== 'none' ? table : '', stage: s.stage, mode: s.mode, rank: s.rank ?? 1, filteringAttributes: s.filteringattributes ?? '', enabled: s.statecode === 0, managed: !!s.ismanaged,
        description: s.description ?? '', configuration: s.configuration ?? '', asyncAutoDelete: !!s.asyncautodelete, secureConfigId: g(s._sdkmessageprocessingstepsecureconfigid_value) || undefined,
        runAsId: g(s._impersonatinguserid_value) || undefined, runAsName: s[`_impersonatinguserid_value${FORMATTED}`],
        images: images.filter((i) => g(i._sdkmessageprocessingstepid_value) === g(s.sdkmessageprocessingstepid)).map((i) => ({ id: g(i.sdkmessageprocessingstepimageid), name: i.name ?? '', alias: i.entityalias ?? '', type: i.imagetype, attributes: i.attributes ?? '', property: i.messagepropertyname ?? '' })),
      };
    }).sort((a, b) => a.message.localeCompare(b.message) || a.table.localeCompare(b.table) || a.stage - b.stage || a.rank - b.rank);
    return types.map((x) => ({ id: g(x.plugintypeid), typeName: x.typename ?? '', workflow: !!x.isworkflowactivity, managed: !!x.ismanaged, steps: mapped.filter((s) => s.typeId === g(x.plugintypeid)) }));
  },

  /** The stored DLL as base64; empty when Dataverse does not hold it in this column. */
  async content(client: DataverseClient, assemblyId: string, signal?: AbortSignal): Promise<string> {
    const r = await client.get<Row>(`pluginassemblies(${g(assemblyId)})?$select=content`, { signal, timeoutMs: 300_000, operation: 'Download plug-in assembly' });
    return r.content ?? '';
  },

  async addType(client: DataverseClient, assembly: { id: string; name: string; version: string }, cls: Pick<AssemblyClass, 'typeName' | 'kind'>, solution?: string, id?: string): Promise<string> {
    return client.create('plugintypes', {
      ...(id ? { plugintypeid: id } : {}), typename: cls.typeName, name: cls.typeName, friendlyname: newId(), 'pluginassemblyid@odata.bind': `/pluginassemblies(${assembly.id})`,
      ...(cls.kind === 'workflow' ? { workflowactivitygroupname: `${assembly.name} (${assembly.version})` } : {}),
    }, { headers: inSolution(solution), timeoutMs: WRITE_MS, operation: `Register plug-in type ${cls.typeName}` });
  },

  /** Registers each class; one that is refused does not stop the others. */
  async addTypes(client: DataverseClient, assembly: { id: string; name: string; version: string }, classes: AssemblyClass[], solution?: string): Promise<string[]> {
    const failed: string[] = [];
    for (const cls of classes) await this.addType(client, assembly, cls, solution).catch((e) => failed.push(`${cls.typeName}: ${describeError(e).message}`));
    return failed;
  },

  async register(client: DataverseClient, bytes: Uint8Array, info: AssemblyInfo, classes: AssemblyClass[], opts: { solution?: string; description?: string } = {}): Promise<{ id: string; failed: string[] }> {
    const id = await client.create('pluginassemblies', {
      name: info.name, version: info.version, culture: info.culture, publickeytoken: info.publicKeyToken, isolationmode: 2, sourcetype: 0, content: bytesToBase64(bytes), description: opts.description || null,
    }, { headers: inSolution(opts.solution), timeoutMs: WRITE_MS, operation: `Register assembly ${info.name}` });
    return { id, failed: await this.addTypes(client, { ...info, id }, classes, opts.solution) };
  },

  /**
   * Replaces the DLL. Dataverse refuses a file that lacks a registered class, so classes that are gone (and have no steps)
   * are unregistered first, and put back with the same id when the update is refused.
   */
  async update(client: DataverseClient, current: PluginAssembly, bytes: Uint8Array, info: AssemblyInfo, plan: UpdatePlan, add: AssemblyClass[]): Promise<{ failed: string[] }> {
    if (plan.problems.length) throw new Error(plan.problems.join(' '));
    const gone: PluginType[] = [];
    let unknown = false;
    const stamp = () => client.get<Row>(`pluginassemblies(${g(current.id)})?$select=version,modifiedon`).then((r) => (r?.modifiedon ? { version: r.version, on: r.modifiedon } : undefined)).catch(() => undefined);
    try {
      for (const x of plan.removed) { await client.delete(`plugintypes(${x.id})`, { timeoutMs: WRITE_MS, operation: `Unregister plug-in type ${x.typeName}` }); gone.push(x); }
      const before = await stamp();
      try {
        await client.updateRecord('pluginassemblies', current.id, { content: bytesToBase64(bytes), version: info.version }, undefined, { timeoutMs: WRITE_MS, operation: `Update assembly ${current.name}` });
      } catch (e) {
        if (!(e instanceof RequestTimeoutError)) throw e;
        // No answer is not a refusal: Dataverse may have finished, or may still be busy with it.
        const now = await stamp();
        unknown = !(before && now && now.on !== before.on && now.version === info.version);
        if (unknown) throw e;
      }
    } catch (e) {
      // While the update may still be running, putting the old classes back could make it fail.
      if (unknown) throw new Error(`Dataverse did not answer within ${Math.round(WRITE_MS / 60_000)} minutes, so the result is not known: the update may still finish. Wait a few minutes, refresh the list and check the version and the date before you try again.${gone.length ? ` Unregistered for this update: ${gone.map((x) => x.typeName).join(', ')}.` : ''}`);
      const lost: string[] = [];
      for (const x of gone) await this.addType(client, current, { typeName: x.typeName, kind: x.workflow ? 'workflow' : 'plugin' }, undefined, x.id).catch(() => lost.push(x.typeName));
      throw lost.length ? new Error(`${describeError(e).message} These classes were unregistered and could not be put back: ${lost.join(', ')}.`) : e;
    }
    return { failed: await this.addTypes(client, { ...current, version: info.version }, add) };
  },

  /** Steps, then classes, then the assembly: Dataverse refuses to delete a class that still has steps. */
  async unregister(client: DataverseClient, types: PluginType[], assembly?: PluginAssembly): Promise<void> {
    for (const x of types) for (const s of x.steps) await this.deleteStep(client, s);
    for (const x of types) await client.delete(`plugintypes(${x.id})`, { timeoutMs: WRITE_MS, operation: `Unregister plug-in type ${x.typeName}` });
    if (assembly) await client.delete(`pluginassemblies(${assembly.id})`, { timeoutMs: WRITE_MS, operation: `Unregister assembly ${assembly.name}` });
  },

  async messages(client: DataverseClient): Promise<{ id: string; name: string }[]> {
    const rows = await client.getAll<Row>('sdkmessages?$select=sdkmessageid,name&$filter=isprivate eq false&$orderby=name');
    return rows.map((r) => ({ id: g(r.sdkmessageid), name: r.name ?? '' }));
  },

  /** The tables a message can be registered on. */
  async tables(client: DataverseClient, messageId: string): Promise<{ filterId: string; table: string }[]> {
    const rows = await client.getAll<Row>(`sdkmessagefilters?$select=sdkmessagefilterid,primaryobjecttypecode&$filter=_sdkmessageid_value eq ${g(messageId)} and iscustomprocessingstepallowed eq true`);
    return rows.map((r) => ({ filterId: g(r.sdkmessagefilterid), table: String(r.primaryobjecttypecode ?? '') })).filter((r) => r.table && r.table !== 'none').sort((a, b) => a.table.localeCompare(b.table));
  },

  async findUser(client: DataverseClient, text: string): Promise<string> {
    if (isGuid(text)) return g(text);
    const q = odataString(text.trim());
    const rows = await client.getAll<Row>(`systemusers?$select=systemuserid&$filter=internalemailaddress eq ${q} or domainname eq ${q} or fullname eq ${q}`, { maxRecords: 5 });
    if (rows.length !== 1) throw new Error(rows.length ? `More than one user matches “${text}”. Use the e-mail address or the user id.` : `No user matches “${text}”.`);
    return g(rows[0].systemuserid);
  },

  async saveStep(client: DataverseClient, d: StepDraft, solution?: string): Promise<string> {
    const problems = validateStep(d);
    if (problems.length) throw new Error(problems.join(' '));
    const runAs = d.runAs.trim() ? await this.findUser(client, d.runAs) : '';
    const body: Row = {
      name: d.name.trim(), stage: d.stage, mode: d.mode, rank: d.rank, filteringattributes: cleanColumns(d.filteringAttributes) || null, description: d.description.trim() || null,
      configuration: d.configuration || null, asyncautodelete: d.mode === 1 && d.asyncAutoDelete,
    };
    if (runAs) body['impersonatinguserid@odata.bind'] = `/systemusers(${runAs})`;
    let newSecure = '';
    if (d.secureConfiguration) {
      if (d.secureConfigId) await client.updateRecord('sdkmessageprocessingstepsecureconfigs', d.secureConfigId, { secureconfig: d.secureConfiguration }, undefined, { operation: 'Update secure configuration' });
      else {
        newSecure = await client.create('sdkmessageprocessingstepsecureconfigs', { secureconfig: d.secureConfiguration }, { operation: 'Create secure configuration' });
        body['sdkmessageprocessingstepsecureconfigid@odata.bind'] = `/sdkmessageprocessingstepsecureconfigs(${newSecure})`;
      }
    }
    try {
      if (d.id) {
        await client.updateRecord('sdkmessageprocessingsteps', d.id, body, undefined, { operation: `Update step ${d.name}` });
      } else {
        return await client.create('sdkmessageprocessingsteps', {
          ...body, supporteddeployment: 0, 'eventhandler_plugintype@odata.bind': `/plugintypes(${d.typeId})`, 'sdkmessageid@odata.bind': `/sdkmessages(${d.messageId})`,
          ...(d.filterId ? { 'sdkmessagefilterid@odata.bind': `/sdkmessagefilters(${d.filterId})` } : {}),
        }, { headers: inSolution(solution), operation: `Register step ${d.name}` });
      }
    } catch (e) {
      if (newSecure) await client.delete(`sdkmessageprocessingstepsecureconfigs(${newSecure})`).catch(() => undefined);
      throw e;
    }
    if (d.hadRunAs && !runAs) await client.delete(`sdkmessageprocessingsteps(${d.id})/impersonatinguserid/$ref`, { operation: `Run step ${d.name} as the calling user` });
    return d.id;
  },

  async setEnabled(client: DataverseClient, step: PluginStep, enabled: boolean): Promise<void> {
    await client.updateRecord('sdkmessageprocessingsteps', step.id, { statecode: enabled ? 0 : 1, statuscode: enabled ? 1 : 2 }, undefined, { operation: `${enabled ? 'Enable' : 'Disable'} step ${step.name}` });
  },

  async deleteStep(client: DataverseClient, step: PluginStep): Promise<void> {
    await client.delete(`sdkmessageprocessingsteps(${step.id})`, { operation: `Unregister step ${step.name}` });
    // The secure configuration is of no use without its step; leaving it behind is harmless.
    if (step.secureConfigId) await client.delete(`sdkmessageprocessingstepsecureconfigs(${step.secureConfigId})`).catch(() => undefined);
  },

  async saveImage(client: DataverseClient, step: PluginStep, image: Omit<StepImage, 'id' | 'property'> & { id?: string }, solution?: string): Promise<void> {
    const problems = validateImage(image, step);
    if (problems.length) throw new Error(problems.join(' '));
    const body = { name: image.name.trim(), entityalias: image.alias.trim(), imagetype: image.type, attributes: cleanColumns(image.attributes) || null };
    if (image.id) await client.updateRecord('sdkmessageprocessingstepimages', image.id, body, undefined, { operation: `Update image ${image.name}` });
    else await client.create('sdkmessageprocessingstepimages', { ...body, messagepropertyname: IMAGE_PROPERTY[step.message], 'sdkmessageprocessingstepid@odata.bind': `/sdkmessageprocessingsteps(${step.id})` }, { headers: inSolution(solution), operation: `Register image ${image.name}` });
  },

  async deleteImage(client: DataverseClient, image: StepImage): Promise<void> {
    await client.delete(`sdkmessageprocessingstepimages(${image.id})`, { operation: `Unregister image ${image.name}` });
  },

  /** Plug-in package (.nupkg) as base64. */
  async packageFile(client: DataverseClient, packageId: string, signal?: AbortSignal): Promise<{ name: string; base64: string }> {
    const p = await client.get<Row>(`pluginpackages(${g(packageId)})?$select=name,version`, { signal });
    const r = await client.request({ method: 'GET', path: `pluginpackages(${g(packageId)})/package/$value`, binaryResponse: true, signal, timeoutMs: 300_000, operation: 'Download plug-in package' });
    return { name: headerValue(r.headers, 'x-ms-file-name') || `${p.name}.${p.version}.nupkg`, base64: r.bodyBase64 ?? '' };
  },
};
