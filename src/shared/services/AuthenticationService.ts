import type { DataverseClient } from '../dataverse/DataverseClient';
import { sendBackground } from '../dataverse/transport';
import type { AuthenticatedIdentity } from '../types/environment';

export interface AuthStatus {
  strategy: 'browser-session' | 'entra-pkce';
  /** entra-pkce: a token is held in the service worker's memory (never returned). */
  signedIn: boolean;
  expiresAt?: string;
  account?: string;
}

/**
 * AuthenticationService
 *
 * Strategy 1 — browser-session (default): requests are executed inside a
 * signed-in CRM tab of the same origin, so Dataverse authorises them with the
 * user's existing session cookies. PPSC never sees or stores credentials.
 *
 * Strategy 2 — entra-pkce (optional): OAuth 2.0 authorization code + PKCE via
 * chrome.identity.launchWebAuthFlow against a user-supplied public-client app
 * registration. Access tokens stay in the service worker (chrome.storage.session,
 * memory only) and are never sent to UI pages or logs.
 */
export const AuthenticationService = {
  async getAuthenticatedIdentity(client: DataverseClient): Promise<AuthenticatedIdentity> {
    const who = await client.request<{ UserId: string; BusinessUnitId: string; OrganizationId: string }>({
      method: 'GET',
      path: 'WhoAmI',
      identity: 'authenticated',
      operation: 'WhoAmI (authenticated)',
    });
    const user = await client
      .get<any>(`systemusers(${who.data.UserId})?$select=fullname,domainname,internalemailaddress,azureactivedirectoryobjectid`, { identity: 'authenticated' })
      .catch(() => ({}) as any);
    return {
      userId: who.data.UserId.toLowerCase(),
      businessUnitId: who.data.BusinessUnitId.toLowerCase(),
      organizationId: who.data.OrganizationId.toLowerCase(),
      fullName: user.fullname,
      domainName: user.domainname,
      email: user.internalemailaddress,
      azureObjectId: user.azureactivedirectoryobjectid,
      verifiedAt: new Date().toISOString(),
    };
  },

  signIn(envId: string): Promise<AuthStatus> {
    return sendBackground<AuthStatus>({ type: 'auth.signIn', envId });
  },

  signOut(envId: string): Promise<AuthStatus> {
    return sendBackground<AuthStatus>({ type: 'auth.signOut', envId });
  },

  status(envId: string): Promise<AuthStatus> {
    return sendBackground<AuthStatus>({ type: 'auth.status', envId });
  },
};
