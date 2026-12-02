import { StorageKeys, StorageService } from '../storage/StorageService';
import type { OperationLogEntry } from '../types/settings';
import { SettingsService } from './SettingsService';

/**
 * Local log of PPSC-initiated Dataverse operations. Stores method, redacted
 * path, status and identity only — never request or response bodies.
 * Writes are batched to avoid storage write storms during paging.
 */
let pending: OperationLogEntry[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

async function flush() {
  timer = null;
  const batch = pending;
  pending = [];
  if (!batch.length) return;
  const { operationLogLimit } = await SettingsService.get();
  if (operationLogLimit === 0) return;
  await StorageService.update<OperationLogEntry[]>(StorageKeys.operations, [], (cur) => [...batch.reverse(), ...cur].slice(0, operationLogLimit));
}

export const OperationLogService = {
  log(entry: OperationLogEntry) {
    pending.push(entry);
    if (!timer) timer = setTimeout(() => void flush(), 400);
  },
  async list(): Promise<OperationLogEntry[]> {
    return StorageService.get<OperationLogEntry[]>(StorageKeys.operations, []);
  },
  async clear() {
    await StorageService.set(StorageKeys.operations, []);
  },
  flush,
};
