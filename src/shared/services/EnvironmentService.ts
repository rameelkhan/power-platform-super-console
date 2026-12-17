import { z } from 'zod';
import { StorageKeys, StorageService } from '../storage/StorageService';
import { ENVIRONMENT_TYPE_COLORS, type DataverseEnvironment, type EnvironmentType } from '../types/environment';
import { guessEnvironmentType, isDataverseUrl, normalizeOrigin } from '../utils/url';

export const EnvironmentInputSchema = z.object({
  url: z
    .string()
    .min(1, 'URL is required')
    .refine((v) => {
      try {
        return isDataverseUrl(normalizeOrigin(v));
      } catch {
        return false;
      }
    }, 'Enter a Dataverse org URL such as https://contoso.crm.dynamics.com'),
  name: z.string().max(100).optional(),
  type: z.enum(['DEV', 'TEST', 'UAT', 'STG', 'PROD', 'OTHER']).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  apiVersion: z.string().regex(/^v\d+\.\d+$/).optional(),
  authStrategy: z.enum(['browser-session', 'entra-pkce']).optional(),
  entraClientId: z.string().uuid().optional().or(z.literal('')),
  entraTenantId: z.string().optional(),
  readOnly: z.boolean().optional(),
  powerPlatformEnvironmentId: z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, 'Enter the environment GUID').optional().or(z.literal('')),
  showBanner: z.boolean().optional(),
  bannerLabel: z.string().max(60).optional(),
});

export type EnvironmentInput = z.infer<typeof EnvironmentInputSchema>;

export function buildEnvironment(input: EnvironmentInput, existing?: DataverseEnvironment): DataverseEnvironment {
  const origin = normalizeOrigin(input.url);
  const type: EnvironmentType = input.type ?? existing?.type ?? guessEnvironmentType(origin);
  return {
    id: origin,
    url: origin,
    name: input.name?.trim() || existing?.name || origin.replace('https://', '').split('.')[0],
    type,
    color: input.color ?? (existing && existing.type === type ? existing.color : ENVIRONMENT_TYPE_COLORS[type]),
    apiVersion: input.apiVersion ?? existing?.apiVersion ?? 'v9.2',
    authStrategy: input.authStrategy ?? existing?.authStrategy ?? 'browser-session',
    entraClientId: input.entraClientId || existing?.entraClientId || undefined,
    entraTenantId: input.entraTenantId || existing?.entraTenantId || undefined,
    readOnly: input.readOnly ?? existing?.readOnly ?? false,
    organizationId: existing?.organizationId,
    uniqueName: existing?.uniqueName,
    lastAppId: existing?.lastAppId,
    createdOn: existing?.createdOn ?? new Date().toISOString(),
    lastUsedOn: existing?.lastUsedOn,
    autoDetected: existing?.autoDetected,
    powerPlatformEnvironmentId: input.powerPlatformEnvironmentId === undefined ? existing?.powerPlatformEnvironmentId : input.powerPlatformEnvironmentId.toLowerCase() || undefined,
    showBanner: input.showBanner ?? existing?.showBanner,
    bannerLabel: input.bannerLabel === undefined ? existing?.bannerLabel : input.bannerLabel.trim() || undefined,
  };
}

export const EnvironmentService = {
  async list(): Promise<DataverseEnvironment[]> {
    return StorageService.get<DataverseEnvironment[]>(StorageKeys.environments, []);
  },

  async getActiveId(): Promise<string | null> {
    return StorageService.get<string | null>(StorageKeys.activeEnvironmentId, null);
  },

  async getActive(): Promise<DataverseEnvironment | null> {
    const [list, id] = await Promise.all([EnvironmentService.list(), EnvironmentService.getActiveId()]);
    return list.find((e) => e.id === id) ?? null;
  },

  async setActive(id: string | null): Promise<void> {
    await StorageService.set(StorageKeys.activeEnvironmentId, id);
    if (id) {
      await StorageService.update<DataverseEnvironment[]>(StorageKeys.environments, [], (list) =>
        list.map((e) => (e.id === id ? { ...e, lastUsedOn: new Date().toISOString() } : e)),
      );
    }
  },

  async save(input: EnvironmentInput): Promise<DataverseEnvironment> {
    const parsed = EnvironmentInputSchema.parse(input);
    const list = await EnvironmentService.list();
    const origin = normalizeOrigin(parsed.url);
    const existing = list.find((e) => e.id === origin);
    const env = buildEnvironment(parsed, existing);
    await StorageService.set(StorageKeys.environments, existing ? list.map((e) => (e.id === env.id ? env : e)) : [...list, env]);
    return env;
  },

  async patch(id: string, patch: Partial<DataverseEnvironment>): Promise<void> {
    await StorageService.update<DataverseEnvironment[]>(StorageKeys.environments, [], (list) =>
      list.map((e) => (e.id === id ? { ...e, ...patch, id: e.id, url: e.url } : e)),
    );
  },

  async remove(id: string): Promise<void> {
    await StorageService.update<DataverseEnvironment[]>(StorageKeys.environments, [], (list) => list.filter((e) => e.id !== id));
    if ((await EnvironmentService.getActiveId()) === id) await EnvironmentService.setActive(null);
  },

  /**
   * Register an environment detected from a CRM tab. Detection never changes
   * user-set name/type/colour of an existing environment.
   */
  async upsertDetected(origin: string, details: { organizationId?: string; uniqueName?: string; name?: string; appId?: string }): Promise<DataverseEnvironment> {
    const list = await EnvironmentService.list();
    const id = normalizeOrigin(origin);
    const existing = list.find((e) => e.id === id);
    if (existing) {
      // Auto-detected environments were once named after the org's unique name (e.g. "unq479a…"): use the URL instead.
      const hostName = id.replace('https://', '').split('.')[0];
      const fixName = existing.autoDetected && existing.uniqueName && existing.name === existing.uniqueName ? hostName : existing.name;
      const updated: DataverseEnvironment = {
        ...existing,
        name: fixName,
        organizationId: details.organizationId ?? existing.organizationId,
        uniqueName: details.uniqueName ?? existing.uniqueName,
        lastAppId: details.appId ?? existing.lastAppId,
      };
      // Avoid storage writes (and the change events they trigger) when nothing changed.
      if (updated.name === existing.name && updated.organizationId === existing.organizationId && updated.uniqueName === existing.uniqueName && updated.lastAppId === existing.lastAppId) return existing;
      await StorageService.set(StorageKeys.environments, list.map((e) => (e.id === id ? updated : e)));
      return updated;
    }
    const env = buildEnvironment({ url: id, name: details.name });
    env.organizationId = details.organizationId;
    env.uniqueName = details.uniqueName;
    env.lastAppId = details.appId;
    env.autoDetected = true;
    await StorageService.set(StorageKeys.environments, [...list, env]);
    return env;
  },
};
