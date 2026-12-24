/** Read-only backup of registered plug-in assemblies: the stored DLLs (or packages) and a description of their steps. */
import type { DataverseClient } from '../../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../../dataverse/errors';
import { base64ToBytes } from '../../utils/encoding';
import type { ZipEntry } from '../codegen/zip';
import { IMAGE_TYPES, PluginRegistrationService, STAGES, type PluginAssembly, type PluginType } from './PluginRegistrationService';

export interface BackupItem { assembly: PluginAssembly; file?: { name: string; bytes: Uint8Array }; error?: string; registrationError?: string; types?: PluginType[] }

export const safeName = (v: string) => v.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '') || 'assembly';

/** Steps as readable JSON. Secure configuration is never read; only its presence is noted. */
export function registration(a: PluginAssembly, types: PluginType[], withConfig: boolean) {
  return {
    assembly: { id: a.id, name: a.name, version: a.version, culture: a.culture, publicKeyToken: a.publicKeyToken, managed: a.managed, modifiedOn: a.modifiedOn },
    types: types.map((t) => ({
      id: t.id, typeName: t.typeName, workflowActivity: t.workflow,
      steps: t.steps.map((s) => ({
        id: s.id, name: s.name, message: s.message, table: s.table || null, stage: STAGES[s.stage] ?? s.stage, mode: s.mode === 1 ? 'Asynchronous' : 'Synchronous', order: s.rank, enabled: s.enabled,
        filteringColumns: s.filteringAttributes || null, runAs: s.runAsName ?? s.runAsId ?? null, description: s.description || null, deleteJobWhenDone: s.asyncAutoDelete,
        ...(withConfig ? { configuration: s.configuration || null } : { hasConfiguration: !!s.configuration }), hasSecureConfiguration: !!s.secureConfigId,
        images: s.images.map((i) => ({ id: i.id, name: i.name, alias: i.alias, type: IMAGE_TYPES[i.type] ?? i.type, columns: i.attributes || null, property: i.property })),
      })),
    })),
  };
}

export const AssemblyBackupService = {
  /** The DLL of one assembly, or the package it came from. */
  async file(client: DataverseClient, a: PluginAssembly, signal?: AbortSignal): Promise<{ name: string; bytes: Uint8Array }> {
    const content = await PluginRegistrationService.content(client, a.id, signal);
    if (content) {
      const bytes = base64ToBytes(content);
      if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) throw new Error('The stored content is not a DLL.');
      return { name: `${safeName(a.name)}.dll`, bytes };
    }
    if (a.packageId) {
      const p = await PluginRegistrationService.packageFile(client, a.packageId, signal);
      const bytes = base64ToBytes(p.base64);
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('The stored plug-in package is empty or not a .nupkg file.');
      return { name: safeName(p.name), bytes };
    }
    throw new Error(a.sourceType === 0 ? 'Dataverse returned no content for this assembly.' : 'The DLL is not stored in the database, so it cannot be downloaded.');
  },

  /** One after the other, because the files can be large. An assembly that fails is reported and the rest continues. */
  async collect(client: DataverseClient, assemblies: PluginAssembly[], withRegistration: boolean, onItem?: (done: number, name: string) => void, signal?: AbortSignal): Promise<BackupItem[]> {
    const out: BackupItem[] = [];
    for (const assembly of assemblies) {
      if (signal?.aborted) throw new RequestAbortedError();
      onItem?.(out.length, assembly.name);
      const item: BackupItem = { assembly };
      try { item.file = await this.file(client, assembly, signal); } catch (e) { if (e instanceof RequestAbortedError) throw e; item.error = describeError(e).message; }
      if (withRegistration) {
        try { item.types = await PluginRegistrationService.types(client, assembly.id, signal); } catch (e) { if (e instanceof RequestAbortedError) throw e; item.registrationError = describeError(e).message; }
      }
      out.push(item);
    }
    return out;
  },

  entries(items: BackupItem[], env: string, withConfig: boolean, now = new Date()): ZipEntry[] {
    const used = new Set<string>();
    const out: ZipEntry[] = [];
    const list = items.map((i) => {
      let folder = safeName(`${i.assembly.name}_${i.assembly.version}`);
      if (used.has(folder.toLowerCase())) folder += `_${i.assembly.id.slice(0, 8)}`;
      used.add(folder.toLowerCase());
      if (i.file) out.push({ path: `${folder}/${i.file.name}`, content: i.file.bytes });
      if (i.types) out.push({ path: `${folder}/registration.json`, content: JSON.stringify(registration(i.assembly, i.types, withConfig), null, 2) });
      return { name: i.assembly.name, version: i.assembly.version, id: i.assembly.id, folder, file: i.file?.name ?? null, bytes: i.file?.bytes.length ?? 0, error: i.error ?? null, registrationError: i.registrationError ?? null };
    });
    return [{ path: 'backup.json', content: JSON.stringify({ environment: env, createdOn: now.toISOString(), assemblies: list }, null, 2) }, ...out];
  },
};
