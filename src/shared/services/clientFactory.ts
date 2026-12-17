import { DataverseClient } from '../dataverse/DataverseClient';
import { ChromeRuntimeTransport, type DataverseTransport } from '../dataverse/transport';
import type { DataverseEnvironment } from '../types/environment';
import { ImpersonationService } from './ImpersonationService';
import { OperationLogService } from './OperationLogService';
import { SettingsService } from './SettingsService';

let transport: DataverseTransport = new ChromeRuntimeTransport();

/** Override the transport (tests). */
export function setTransport(t: DataverseTransport) {
  transport = t;
}

/**
 * Every surface (popup, console, background) builds its client here, so the
 * same impersonation provider, settings and logging apply everywhere.
 */
export function createClient(env: DataverseEnvironment, opts: { preferTabId?: number } = {}): DataverseClient {
  return new DataverseClient(env, {
    transport,
    // A temporary connection is a different identity: an impersonation chosen for the browser session must never leak into it.
    getImpersonation: (id) => (env.authStrategy === 'temp-connection' ? Promise.resolve(null) : ImpersonationService.getActive(id)),
    getSettings: () => SettingsService.get(),
    log: (e) => OperationLogService.log(e),
    preferTabId: opts.preferTabId,
  });
}
