import { z } from 'zod';
import { StorageKeys, StorageService } from '../storage/StorageService';
import { migrateBannerStyle } from '../utils/banner';
import { DEFAULT_SETTINGS, LATER_DEFAULT_FAVORITES, type PpscSettings } from '../types/settings';

const SettingsSchema = z
  .object({
    theme: z.enum(['dark', 'light', 'system']),
    readOnlyMode: z.boolean(),
    defaultApiVersion: z.string().regex(/^v\d+\.\d+$/),
    requestTimeoutMs: z.number().int().min(5_000).max(600_000),
    maxRetries: z.number().int().min(0).max(8),
    pageSize: z.number().int().min(10).max(5000),
    showLogicalNamesByDefault: z.boolean(),
    confirmWritesInProduction: z.boolean(),
    impersonation: z.object({
      headerMode: z.enum(['CallerObjectId', 'MSCRMCallerID']),
      allowLegacyHeader: z.boolean(),
      restoreLastTarget: z.boolean(),
      sessionOnly: z.boolean(),
      allowNetworkRule: z.boolean().optional(),
    }),
    operationLogLimit: z.number().int().min(0).max(10_000),
    shortcuts: z.array(z.object({ id: z.string(), label: z.string(), keys: z.string() })),
    popupFavorites: z.array(z.string()).max(50),
    popupFavoritesCustomized: z.boolean().optional(),
    popupFavoritesSeen: z.array(z.string()).max(100).optional(),
    bannerStyleMigrated: z.boolean().optional(),
    banner: z.object({ enabled: z.boolean(), position: z.enum(['top', 'bottom']), style: z.enum(['bar', 'line']) }),
    popup: z.object({ mode: z.enum(['auto', 'custom', 'window']), width: z.number().int().min(320).max(800), height: z.number().int().min(300).max(600) }),
  })
  .partial();

export function mergeSettings(raw: unknown): PpscSettings {
  const parsed = SettingsSchema.safeParse(raw ?? {});
  const value = parsed.success ? parsed.data : {};
  const shortcuts = DEFAULT_SETTINGS.shortcuts.map((d) => value.shortcuts?.find((s) => s.id === d.id) ?? d);
  // Someone who customised their favourites before a tool became a default gets it added once.
  let favorites = value.popupFavorites;
  let seen = value.popupFavoritesSeen;
  if (value.popupFavoritesCustomized && favorites) {
    const fresh = LATER_DEFAULT_FAVORITES.filter((id) => !(seen ?? []).includes(id));
    if (fresh.length) {
      favorites = [...favorites, ...fresh.filter((id) => !favorites!.includes(id))];
      seen = [...(seen ?? []), ...fresh];
    }
  }
  return {
    ...DEFAULT_SETTINGS,
    ...value,
    ...(favorites ? { popupFavorites: favorites } : {}),
    ...(seen ? { popupFavoritesSeen: seen } : {}),
    impersonation: { ...DEFAULT_SETTINGS.impersonation, ...(value.impersonation ?? {}) },
    popup: { ...DEFAULT_SETTINGS.popup, ...(value.popup ?? {}) },
    banner: migrateBannerStyle({ ...DEFAULT_SETTINGS.banner, ...(value.banner ?? {}) }, value.bannerStyleMigrated),
    bannerStyleMigrated: true,
    shortcuts,
  };
}

export const SettingsService = {
  async get(): Promise<PpscSettings> {
    return mergeSettings(await StorageService.get(StorageKeys.settings, {}));
  },
  async update(patch: Partial<PpscSettings>): Promise<PpscSettings> {
    const current = await SettingsService.get();
    const next = mergeSettings({ ...current, ...patch, impersonation: { ...current.impersonation, ...(patch.impersonation ?? {}) }, popup: { ...current.popup, ...(patch.popup ?? {}) }, banner: { ...current.banner, ...(patch.banner ?? {}) } });
    await StorageService.set(StorageKeys.settings, next);
    return next;
  },
  validate(raw: unknown) {
    return SettingsSchema.safeParse(raw);
  },
};
