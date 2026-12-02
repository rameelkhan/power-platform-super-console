import { StorageKeys, StorageService } from '../storage/StorageService';
import type { DataverseClient } from '../dataverse/DataverseClient';
import { DataverseError, ImpersonationUnsupportedError } from '../dataverse/errors';
import type {
  DataverseUser,
  ImpersonationContext,
  ImpersonationFailure,
  ImpersonationHeaderMode,
  ImpersonationHistoryEntry,
} from '../types/impersonation';
import type { AuthenticatedIdentity } from '../types/environment';
import { isGuid, sameGuid } from '../utils/guid';

type ContextMap = Record<string, ImpersonationContext>;

export class ImpersonationActivationError extends Error {
  readonly failure: ImpersonationFailure;
  constructor(failure: ImpersonationFailure) {
    super(failure.message);
    this.name = 'ImpersonationActivationError';
    this.failure = failure;
  }
}

export function troubleshootingFor(status: number, header: ImpersonationHeaderMode): string[] {
  const steps: string[] = [];
  if (status === 403) {
    steps.push('Your (authenticated) user needs the prvActOnBehalfOfAnotherUser privilege — assign the Delegate security role or a role that contains "Act on Behalf of Another User".');
    steps.push('The target user must be enabled, licensed and have at least one security role in this environment.');
  } else if (status === 401) {
    steps.push('Your Dataverse session expired. Refresh a tab of this environment (or sign in again) and retry.');
  } else if (status === 404) {
    steps.push('The target user was not found. They may have been deleted or the Entra object ID does not map to a Dataverse user in this environment.');
  } else if (status === 0) {
    steps.push('PPSC could not reach Dataverse. Open a signed-in tab of this environment and retry.');
  }
  if (header === 'CallerObjectId') {
    steps.push('CallerObjectId requires the target’s Microsoft Entra object ID (azureactivedirectoryobjectid). Users created before Entra sync may lack it; try the legacy MSCRMCallerID option.');
  } else {
    steps.push('MSCRMCallerID is a legacy header. Prefer CallerObjectId where the target has an Entra object ID.');
  }
  steps.push('Impersonation only affects PPSC Web API requests. It never changes your browser session or the native CRM UI identity.');
  return steps;
}

async function readMaps(): Promise<{ session: ContextMap; persisted: ContextMap }> {
  const [session, persisted] = await Promise.all([
    StorageService.get<ContextMap>(StorageKeys.impersonationActive, {}, 'session'),
    StorageService.get<ContextMap>(StorageKeys.impersonationPersisted, {}, 'local'),
  ]);
  return { session, persisted };
}

async function addHistory(entry: ImpersonationHistoryEntry) {
  await StorageService.update<ImpersonationHistoryEntry[]>(StorageKeys.impersonationHistory, [], (h) => [entry, ...h].slice(0, 200));
}

export function validateTarget(target: DataverseUser, header: ImpersonationHeaderMode, allowLegacy: boolean): string | null {
  if (!target || !isGuid(target.systemuserid)) return 'The selected user has no valid SystemUser ID.';
  if (target.isdisabled) return `${target.fullname} is disabled. Disabled users cannot be impersonated.`;
  if (header === 'CallerObjectId' && !isGuid(target.azureactivedirectoryobjectid ?? '')) {
    return `${target.fullname} has no Microsoft Entra object ID, which CallerObjectId requires. ${allowLegacy ? 'Switch the header mode to MSCRMCallerID.' : 'Enable the legacy MSCRMCallerID option in Settings to impersonate this user.'}`;
  }
  if (header === 'MSCRMCallerID' && !allowLegacy) return 'The legacy MSCRMCallerID header is disabled in Settings.';
  return null;
}

/**
 * ImpersonationService — owns the single source of truth for the active
 * impersonation context per environment.
 *
 * Active contexts live in chrome.storage.session (memory, cleared on browser
 * restart) unless the user disables session-only mode. Nothing here ever
 * changes the authenticated identity; it only decides which caller header the
 * centralised DataverseClient adds to eligible Web API requests.
 */
export const ImpersonationService = {
  async getActive(environmentId: string): Promise<ImpersonationContext | null> {
    const { session, persisted } = await readMaps();
    return session[environmentId] ?? persisted[environmentId] ?? null;
  },

  async getAll(): Promise<ContextMap> {
    const { session, persisted } = await readMaps();
    return { ...persisted, ...session };
  },

  /**
   * Validate the target, then prove impersonation works by calling WhoAmI with
   * the caller header. Only when Dataverse returns the target's UserId is the
   * context stored. Never claims success on selection alone.
   */
  async activate(opts: {
    client: DataverseClient;
    target: DataverseUser;
    header: ImpersonationHeaderMode;
    allowLegacyHeader: boolean;
    authenticated: AuthenticatedIdentity & { fullName?: string };
    sessionOnly: boolean;
  }): Promise<ImpersonationContext> {
    const { client, target, header, authenticated } = opts;
    const envId = client.env.id;
    const authName = authenticated.fullName ?? authenticated.userId;
    const fail = async (status: number, message: string, code?: string): Promise<never> => {
      const failure: ImpersonationFailure = {
        targetName: target?.fullname ?? 'unknown',
        targetId: target?.systemuserid ?? '',
        authenticatedUserName: authName,
        status,
        message,
        code,
        troubleshooting: troubleshootingFor(status, header),
      };
      await addHistory({ environmentId: envId, targetId: failure.targetId, targetName: failure.targetName, action: 'failed', at: new Date().toISOString(), detail: `${status} ${message}` });
      throw new ImpersonationActivationError(failure);
    };

    const invalid = validateTarget(target, header, opts.allowLegacyHeader);
    if (invalid) return fail(400, invalid, 'PPSC_VALIDATION');
    if (sameGuid(target.systemuserid, authenticated.userId)) return fail(400, 'You cannot impersonate yourself — select a different user.', 'PPSC_SELF');

    const now = new Date().toISOString();
    const candidate: ImpersonationContext = {
      environmentId: envId,
      target,
      header,
      authenticatedUserId: authenticated.userId,
      authenticatedUserName: authName,
      activatedAt: now,
      verifiedUserId: '',
      verifiedAt: '',
      sessionOnly: opts.sessionOnly,
    };

    let who;
    try {
      who = await client.whoAmI({ impersonationOverride: candidate });
    } catch (e) {
      if (e instanceof DataverseError) return fail(e.status, e.message, e.code);
      if (e instanceof ImpersonationUnsupportedError) return fail(400, e.message, 'PPSC_UNSUPPORTED');
      return fail(0, (e as Error).message);
    }
    if (!sameGuid(who.UserId, target.systemuserid)) {
      return fail(
        409,
        `Dataverse executed the verification request as ${who.UserId}, not as ${target.fullname} (${target.systemuserid}). Impersonation was NOT activated.`,
        'PPSC_VERIFY_MISMATCH',
      );
    }

    const previous = await ImpersonationService.getActive(envId);
    const ctx: ImpersonationContext = { ...candidate, verifiedUserId: who.UserId.toLowerCase(), verifiedAt: new Date().toISOString() };
    const { session, persisted } = await readMaps();
    delete session[envId];
    delete persisted[envId];
    if (opts.sessionOnly) session[envId] = ctx;
    else persisted[envId] = ctx;
    await Promise.all([
      StorageService.set(StorageKeys.impersonationActive, session, 'session'),
      StorageService.set(StorageKeys.impersonationPersisted, persisted, 'local'),
      ImpersonationService.rememberTarget(envId, target),
    ]);
    await addHistory({
      environmentId: envId,
      targetId: target.systemuserid,
      targetName: target.fullname,
      action: previous ? 'switched' : 'activated',
      at: ctx.verifiedAt,
      detail: previous ? `from ${previous.target.fullname}` : `via ${header}`,
    });
    return ctx;
  },

  /** Clear the context for one environment (or all). Subsequent requests use the authenticated identity. */
  async deactivate(environmentId?: string): Promise<void> {
    const { session, persisted } = await readMaps();
    const ids = environmentId ? [environmentId] : Array.from(new Set([...Object.keys(session), ...Object.keys(persisted)]));
    for (const id of ids) {
      const ctx = session[id] ?? persisted[id];
      delete session[id];
      delete persisted[id];
      if (ctx) await addHistory({ environmentId: id, targetId: ctx.target.systemuserid, targetName: ctx.target.fullname, action: 'deactivated', at: new Date().toISOString() });
    }
    await Promise.all([
      StorageService.set(StorageKeys.impersonationActive, session, 'session'),
      StorageService.set(StorageKeys.impersonationPersisted, persisted, 'local'),
    ]);
  },

  async rememberTarget(environmentId: string, target: DataverseUser): Promise<void> {
    await StorageService.update<Record<string, DataverseUser>>(StorageKeys.impersonationLastTarget, {}, (m) => ({ ...m, [environmentId]: target }));
  },

  async getLastTarget(environmentId: string): Promise<DataverseUser | null> {
    const m = await StorageService.get<Record<string, DataverseUser>>(StorageKeys.impersonationLastTarget, {});
    return m[environmentId] ?? null;
  },

  async history(): Promise<ImpersonationHistoryEntry[]> {
    return StorageService.get<ImpersonationHistoryEntry[]>(StorageKeys.impersonationHistory, []);
  },

  async clearHistory(): Promise<void> {
    await StorageService.set(StorageKeys.impersonationHistory, []);
  },
};
