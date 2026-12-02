import type { ImpersonationApplied, RequestIdentity } from '../types/dataverse';
import type { ImpersonationContext } from '../types/impersonation';
import type { DataverseEnvironment } from '../types/environment';
import { isWebApiUrlFor } from '../utils/url';
import { ImpersonationUnsupportedError } from './errors';

export const IMPERSONATION_HEADERS = ['CallerObjectId', 'MSCRMCallerID'] as const;

/** Dataverse operations that do not honour caller impersonation (documented or by nature). */
const NOT_APPLICABLE: { test: RegExp; reason: string }[] = [
  { test: /\/\$metadata(\?|$)/i, reason: 'The $metadata CSDL document is identity independent.' },
];

/**
 * Centralised impersonation decision for one outgoing request. Pure: mutates
 * nothing but the supplied headers object, which makes it fully unit testable.
 *
 * Rules
 *  1. Never touches requests outside the environment's /api/data/vX.Y/ path
 *     (identity endpoints, navigation, web resources, other hosts).
 *  2. Only applies a context that belongs to the request's environment.
 *  3. `identity: 'authenticated'` strips impersonation headers explicitly.
 *  4. CallerObjectId (Entra object id) is preferred; MSCRMCallerID only when the
 *     user enabled the legacy compatibility option.
 */
export function applyImpersonation(
  headers: Record<string, string>,
  url: string,
  env: DataverseEnvironment,
  ctx: ImpersonationContext | null,
  identity: RequestIdentity | undefined,
  allowLegacyHeader: boolean,
): ImpersonationApplied {
  const stripAll = () => {
    for (const key of Object.keys(headers)) {
      if (IMPERSONATION_HEADERS.some((h) => h.toLowerCase() === key.toLowerCase())) delete headers[key];
    }
  };

  if (!isWebApiUrlFor(url, env.url)) {
    stripAll();
    return { applied: false, reason: 'Not a Dataverse Web API endpoint of this environment — impersonation headers are never sent here.' };
  }
  if (!ctx) return { applied: false };
  if (ctx.environmentId !== env.id) {
    stripAll();
    return { applied: false, reason: 'Impersonation is active for a different environment.' };
  }
  if (identity === 'authenticated') {
    stripAll();
    return { applied: false, reason: 'Explicitly sent as the authenticated user.' };
  }
  const na = NOT_APPLICABLE.find((n) => n.test.test(url));
  if (na) {
    stripAll();
    return { applied: false, reason: na.reason };
  }

  stripAll();
  if (ctx.header === 'MSCRMCallerID') {
    if (!allowLegacyHeader) {
      throw new ImpersonationUnsupportedError('The legacy MSCRMCallerID header is disabled. Enable it in Settings → Impersonation or switch to CallerObjectId.');
    }
    headers['MSCRMCallerID'] = ctx.target.systemuserid;
    return { applied: true, header: 'MSCRMCallerID', targetId: ctx.target.systemuserid, targetName: ctx.target.fullname };
  }
  const oid = ctx.target.azureactivedirectoryobjectid;
  if (!oid) {
    throw new ImpersonationUnsupportedError(
      `${ctx.target.fullname} has no Microsoft Entra object ID, so CallerObjectId cannot be used. Enable the legacy MSCRMCallerID option or choose another user.`,
    );
  }
  headers['CallerObjectId'] = oid;
  return { applied: true, header: 'CallerObjectId', targetId: ctx.target.systemuserid, targetName: ctx.target.fullname };
}
