import { z } from 'zod';
import { EXPORTABLE_KEYS, StorageService } from '../storage/StorageService';
import { SettingsService } from './SettingsService';

export const CONFIG_FORMAT = 'ppsc-config';
export const CONFIG_VERSION = 1;

const ConfigFileSchema = z.object({
  format: z.literal(CONFIG_FORMAT),
  version: z.number().int().min(1).max(CONFIG_VERSION),
  exportedAt: z.string(),
  data: z.record(z.unknown()),
});

/** Export / import PPSC configuration (never session data, tokens or secrets). */
export const ConfigService = {
  async export(): Promise<string> {
    const all = await StorageService.getAll('local');
    const data: Record<string, unknown> = {};
    for (const k of EXPORTABLE_KEYS) if (k in all) data[k] = all[k];
    return JSON.stringify({ format: CONFIG_FORMAT, version: CONFIG_VERSION, exportedAt: new Date().toISOString(), data }, null, 2);
  },

  parse(text: string): { keys: string[]; data: Record<string, unknown> } {
    const parsed = ConfigFileSchema.parse(JSON.parse(text));
    const keys = Object.keys(parsed.data).filter((k) => EXPORTABLE_KEYS.includes(k));
    if (parsed.data['ppsc.settings'] && !SettingsService.validate(parsed.data['ppsc.settings']).success) {
      throw new Error('The settings section of this file is invalid.');
    }
    return { keys, data: parsed.data };
  },

  async import(text: string, mode: 'replace' | 'merge'): Promise<string[]> {
    const { keys, data } = ConfigService.parse(text);
    for (const k of keys) {
      const incoming = data[k];
      if (mode === 'merge' && Array.isArray(incoming)) {
        const current = await StorageService.get<unknown[]>(k, []);
        const byId = new Map<string, unknown>();
        for (const item of [...current, ...incoming] as { id?: string }[]) byId.set(item.id ?? JSON.stringify(item), item);
        await StorageService.set(k, Array.from(byId.values()));
      } else if (mode === 'merge' && incoming && typeof incoming === 'object') {
        const current = await StorageService.get<Record<string, unknown>>(k, {});
        await StorageService.set(k, { ...current, ...(incoming as Record<string, unknown>) });
      } else {
        await StorageService.set(k, incoming);
      }
    }
    return keys;
  },
};
