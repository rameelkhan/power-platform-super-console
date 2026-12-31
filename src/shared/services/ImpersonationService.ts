import { StorageKeys, StorageService } from '../storage/StorageService';
import type { DataverseClient } from '../dataverse/DataverseClient';
import { DataverseError, ImpersonationUnsupportedError } from '../dataverse/errors';
import type {
  DataverseUser,
  ImpersonationContext,
  ImpersonationFailure,
  ImpersonationDelivery,
  ImpersonationHeaderMode,
  ImpersonationHistoryEntry,
} from '../types/impersonation';
import { sendBackground } from '../dataverse/transport';
import type { AuthenticatedIdentity } from '../types/environment';
import type { WhoAmIResponse } from '../types/dataverse';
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
  steps.push('Impersonation only affects Web API requests. It never changes who you are signed in as.');
  return steps;
}

export const DELIVERY_LABEL: Record<ImpersonationDelivery, string> = {
  'fetch-header': 'header on requests sent from the CRM tab',
  'extension-worker': 'header on requests sent from the PPSC service worker',
  'network-rule': 'network rule for the whole CRM tab',
};

/** Returns the user a query executes as (honours impersonation for data access). */
const EQ_USERID_FETCH = '<fetch top="1"><entity name="systemuser"><attribute name="systemuserid"/><filter><condition attribute="systemuserid" operator="eq-userid"/></filter></entity></fetch>';

/**
 * Which user Dataverse really runs requests as with this context. WhoAmI can report the signed-in user even when data
 * operations run as the impersonated user; eq-userid resolves to the user the query actually executes as, which is what
 * impersonation is for.
 */
export async function probeCaller(client: DataverseClient, ctx: ImpersonationContext): Promise<{ userId: string; queryUserId?: string; via?: string; check: string }> {
  const who = await client.request<WhoAmIResponse>({ method: 'GET', path: 'WhoAmI', operation: 'WhoAmI' }, { impersonationOverride: ctx });
  const userId = who.data?.UserId ?? '';
  if (sameGuid(userId, ctx.target.systemuserid)) return { userId, via: who.via, check: 'WhoAmI' };
  const q = await client.request<{ value?: { systemuserid?: string }[] }>(
    { method: 'GET', path: `systemusers?fetchXml=${encodeURIComponent(EQ_USERID_FETCH)}`, operation: 'Verify impersonation (eq-userid)' },
    { impersonationOverride: ctx },
  );
  const queryUserId = q.data?.value?.[0]?.systemuserid ?? '';
  return sameGuid(queryUserId, ctx.target.systemuserid) ? { userId: queryUserId, via: q.via, check: 'eq-userid' } : { userId, queryUserId, via: who.via, check: 'WhoAmI' };
}

function describeAttempt(a: { delivery: ImpersonationDelivery; userId?: string; queryUserId?: string; error?: unknown }): string {
  const what = a.error
    ? `failed: ${(a.error as Error).message ?? String(a.error)}`
    : `WhoAmI ran as ${a.userId}${a.queryUserId !== undefined ? `, queries ran as ${a.queryUserId || '(no result)'}` : ''}`;
  return `Tried ${DELIVERY_LABEL[a.delivery]}: ${what}.`;
}

/** Guidance when Dataverse answered but ran the request as someone other than the target. */
export function mismatchTroubleshooting(header: ImpersonationHeaderMode, allowNetworkRule: boolean, attempts: string[] = []): string[] {
  const steps = [...attempts];
  if (!allowNetworkRule) {
    steps.push('Turn on "Also impersonate the CRM page" in Impersonation Manager and activate again. PPSC then sets the header at the network level for the whole tab, like other Dynamics extensions do.');
  } else {
    steps.push('Even the network-level header was ignored. Check that your user has the Delegate role (prvActOnBehalfOfAnotherUser) and that the target user is enabled, licensed and has a security role.');
  }
  if (header === 'CallerObjectId') steps.push('CallerObjectId uses the target’s Microsoft Entra object ID (azureactivedirectoryobjectid).');
  return steps;
}

/** Installs / removes the per-org header rule (implemented in the service worker). */
export interface NetworkRuleController {
  set(envUrl: string, header: ImpersonationHeaderMode, value: string): Promise<void>;
  clear(envUrl?: string): Promise<void>;
  /** Reload this org's CRM tabs so the page picks up (or drops) the impersonated identity. */
  reloadTabs(envUrl: string): Promise<void>;
}

export const ImpersonationNetworkRule: NetworkRuleController = {
  async set(envUrl, header, value) {
    await sendBackground({ type: 'imp.rule.set', envUrl, header, value });
  },
  async clear(envUrl) {
    await sendBackground({ type: 'imp.rule.clear', envUrl });
  },
  async reloadTabs(envUrl) {
    await sendBackground({ type: 'imp.tabs.reload', envUrl });
  },
};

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
    /** Allow the tab-wide declarativeNetRequest fallback (also changes the CRM page identity). */
    allowNetworkRule?: boolean;
    /** Injected for tests; defaults to the service-worker backed rule manager. */
    networkRule?: NetworkRuleController;
    authenticated: AuthenticatedIdentity & { fullName?: string };
    sessionOnly: boolean;
  }): Promise<ImpersonationContext> {
    const { client, target, header, authenticated } = opts;
    const envId = client.env.id;
    const authName = authenticated.fullName ?? authenticated.userId;
    const fail = async (status: number, message: string, code?: string, troubleshooting?: string[]): Promise<never> => {
      const failure: ImpersonationFailure = {
        targetName: target?.fullname ?? 'unknown',
        targetId: target?.systemuserid ?? '',
        authenticatedUserName: authName,
        status,
        message,
        code,
        troubleshooting: troubleshooting ?? troubleshootingFor(status, header),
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

    // A rule left by a previous network-rule context would leak into verification.
    const before = await ImpersonationService.getActive(envId);
    if (before?.delivery === 'network-rule') await (opts.networkRule ?? ImpersonationNetworkRule).clear(client.env.url).catch(() => undefined);

    type Attempt = { delivery: ImpersonationDelivery; userId?: string; queryUserId?: string; via?: string; check?: string; error?: unknown };
    const attempts: Attempt[] = [];
    /** WhoAmI with the candidate's caller header over one delivery path. */
    const verify = async (delivery: ImpersonationDelivery): Promise<Attempt> => {
      const c: ImpersonationContext = { ...candidate, delivery };
      let a: Attempt;
      try {
        a = { delivery, ...(await probeCaller(client, c)) };
      } catch (e) {
        a = { delivery, error: e };
      }
      attempts.push(a);
      return a;
    };
    const ok = (a: Attempt) => !a.error && sameGuid(a.userId ?? '', target.systemuserid);

    const report = (e: unknown): Promise<never> => {
      if (e instanceof DataverseError) return fail(e.status, e.message, e.code);
      if (e instanceof ImpersonationUnsupportedError) return fail(400, e.message, 'PPSC_UNSUPPORTED');
      return fail(0, (e as Error).message);
    };
    const rules = opts.networkRule ?? ImpersonationNetworkRule;
    let who: Attempt;

    if (opts.allowNetworkRule) {
      // Whole-tab mode (like other Dynamics extensions): a declarativeNetRequest
      // rule sets the header on every /api/ request to this org, so PPSC AND the
      // CRM page's own requests run as the target.
      const value = header === 'MSCRMCallerID' ? target.systemuserid : target.azureactivedirectoryobjectid ?? '';
      try {
        await rules.set(client.env.url, header, value);
      } catch (e) {
        return fail(0, `Could not install the impersonation network rule: ${(e as Error).message}`, 'PPSC_RULE');
      }
      who = await verify('network-rule');
      if (!ok(who)) await rules.clear(client.env.url).catch(() => undefined);
      if (who.error) return report(who.error);
    } else {
      // PPSC-only mode: the CRM page keeps running as the signed-in user.
      // 1) Header on the request PPSC sends from the CRM tab. A real error
      //    (403 missing privilege, 401, 404 …) is final and reported as is.
      who = await verify('fetch-header');
      if (who.error) return report(who.error);
      // 2) The Dynamics page can drop custom headers from in-tab fetches;
      //    requests from the PPSC service worker do not pass through the page.
      if (!ok(who) && who.via !== 'entra-token') {
        const viaWorker = await verify('extension-worker');
        if (ok(viaWorker)) who = viaWorker;
      }
    }

    if (!ok(who)) {
      const first = attempts[0];
      const ignoredAsSelf = sameGuid(first.userId ?? '', authenticated.userId);
      return fail(
        409,
        `Dataverse executed the verification request as ${ignoredAsSelf ? `yourself (${authName}, ${first.userId})` : first.userId}, not as ${target.fullname} (${target.systemuserid}). The ${header} header did not take effect, so impersonation was NOT activated.`,
        'PPSC_VERIFY_MISMATCH',
        mismatchTroubleshooting(header, opts.allowNetworkRule ?? false, attempts.map(describeAttempt)),
      );
    }
    const verified: ImpersonationContext = { ...candidate, delivery: who.delivery, envUrl: client.env.url, sessionOnly: who.delivery === 'network-rule' ? true : candidate.sessionOnly };

    const previous = await ImpersonationService.getActive(envId);
    // The rule only reaches the CRM page's requests after it reloads.
    if (verified.delivery === 'network-rule') await rules.reloadTabs(client.env.url).catch(() => undefined);
    const ctx: ImpersonationContext = { ...verified, verifiedUserId: (who.userId ?? "").toLowerCase(), verifiedAt: new Date().toISOString() };
    const { session, persisted } = await readMaps();
    delete session[envId];
    delete persisted[envId];
    if (ctx.sessionOnly) session[envId] = ctx;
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
      detail: `${previous ? `from ${previous.target.fullname}, ` : ''}via ${ctx.header} (${DELIVERY_LABEL[ctx.delivery ?? 'fetch-header']})`,
    });
    return ctx;
  },

  /** Clear the context for one environment (or all). Subsequent requests use the authenticated identity. */
  async deactivate(environmentId?: string, networkRule?: NetworkRuleController): Promise<void> {
    const { session, persisted } = await readMaps();
    const ids = environmentId ? [environmentId] : Array.from(new Set([...Object.keys(session), ...Object.keys(persisted)]));
    for (const id of ids) {
      const ctx = session[id] ?? persisted[id];
      delete session[id];
      delete persisted[id];
      if (ctx?.delivery === 'network-rule') {
        const r = networkRule ?? ImpersonationNetworkRule;
        await r.clear(ctx.envUrl).catch(() => undefined);
        if (ctx.envUrl) await r.reloadTabs(ctx.envUrl).catch(() => undefined);
      }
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
