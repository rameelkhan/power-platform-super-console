import * as React from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import type { DataverseClient } from '../../shared/dataverse/DataverseClient';
import type { ImpersonationContext } from '../../shared/types/impersonation';
import { AccessCheckerService } from '../../shared/services/AccessCheckerService';
import { Button } from './ui/primitives';
import { errorText, useAsync } from '../hooks/useEnv';

export type RoleAccess = { state: 'checking' | 'allowed' | 'denied'; /** Role names the user has, own and through teams. */ roles: string[]; error?: unknown; recheck: () => void };

/** Whether one of the names is among the user's roles. By name only; upper and lower case do not matter. */
export const hasRoleNamed = (roles: string[], wanted: readonly string[]) => roles.some((r) => wanted.some((w) => w.toLowerCase() === r.trim().toLowerCase()));

/** Checks the security roles of the user PPSC acts as (the impersonated one while impersonating). Anything but a clear yes is a no. */
export function useRequiredRole(client: DataverseClient, impersonation: ImpersonationContext | null, wanted: readonly string[]): RoleAccess {
  const target = impersonation?.target.systemuserid ?? '';
  const check = useAsync(async () => {
    const id = target || (await client.whoAmI()).UserId;
    const { roles } = await AccessCheckerService.userRoles(client, id);
    return { client, target, roles: Array.from(new Set(roles.map((r) => r.name))).sort((a, b) => a.localeCompare(b)) };
  }, [client, target]);
  // An answer for another user or environment does not count.
  const mine = check.data?.client === client && check.data.target === target ? check.data : undefined;
  const roles = mine?.roles ?? [];
  const state = check.error ? 'denied' : check.loading || !mine ? 'checking' : hasRoleNamed(roles, wanted) ? 'allowed' : 'denied';
  return { state, roles, error: check.error, recheck: check.reload };
}

/** The red box above a locked tool. */
export function RoleLockNotice({ tool, wanted, access, userName }: { tool: string; wanted: readonly string[]; access: RoleAccess; /** The impersonated user, if any. */ userName?: string }) {
  return (
    <div role="alert" className="mx-4 my-3 flex flex-wrap items-start gap-3 rounded-lg border-2 border-destructive bg-destructive/10 p-4 text-destructive">
      <Lock className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 basis-64 space-y-1 text-[13px]">
        <div className="text-[15px] font-semibold">{tool} is locked</div>
        <p>Only users with the security role {wanted.map((w, i) => <React.Fragment key={w}>{i > 0 && ' or '}<b>{w}</b></React.Fragment>)} can use this tool.</p>
        {access.error
          ? <p className="break-words">The security roles could not be read. {errorText(access.error)}</p>
          : <p className="break-words">{userName ? `${userName} (impersonated) has` : 'You have'}: {access.roles.join(', ') || 'no security role'}.</p>}
        <p>{userName ? 'Stop impersonating, or ask' : 'Ask'} your administrator for one of these roles, then check again.</p>
      </div>
      <Button size="sm" variant="outline" className="border-destructive text-destructive hover:bg-destructive/10" onClick={access.recheck}><RefreshCw /> Check again</Button>
    </div>
  );
}
