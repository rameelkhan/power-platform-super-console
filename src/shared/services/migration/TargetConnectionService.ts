import type { DataverseClient } from '../../dataverse/DataverseClient';
import { describeError } from '../../dataverse/errors';
import type { DataverseEnvironment } from '../../types/environment';
import { buildEnvironment } from '../EnvironmentService';
import { createClient } from '../clientFactory';
import { isDataverseUrl, normalizeOrigin } from '../../utils/url';

/**
 * Temporary, in-memory connections (source or target) for the Data Migrator.
 *
 * A connection reuses the existing authentication infrastructure: requests
 * run through DataverseClient → service worker → a signed-in tab of that
 * origin (browser session), or an Entra token for a SAVED environment that
 * uses entra-pkce. Nothing is persisted: no environment record is written,
 * and no token ever reaches this page.
 */

export interface ConnectionInfo {
  env: DataverseEnvironment;
  status: 'unknown' | 'checking' | 'connected' | 'error';
  organizationName?: string;
  organizationId?: string;
  userName?: string;
  version?: string;
  error?: string;
  hint?: string;
  checkedAt?: string;
  /** true when created from a URL (not a saved environment). */
  temporary: boolean;
}

export function temporaryEnvironment(url: string): DataverseEnvironment {
  const origin = normalizeOrigin(url);
  if (!isDataverseUrl(origin)) throw new Error('Enter a Dataverse org URL such as https://contoso-uat.crm.dynamics.com');
  return buildEnvironment({ url: origin });
}

export const TargetConnectionService = {
  client(env: DataverseEnvironment, preferTabId?: number): DataverseClient {
    return createClient(env, { preferTabId });
  },

  async validate(env: DataverseEnvironment, temporary: boolean): Promise<ConnectionInfo> {
    const client = createClient(env);
    try {
      const who = await client.whoAmI();
      const [org, user, ver] = await Promise.all([
        client.get<{ value: { name?: string; organizationid?: string }[] }>('organizations?$select=name,organizationid').catch(() => ({ value: [] })),
        client.get<{ fullname?: string }>(`systemusers(${who.UserId})?$select=fullname`).catch(() => ({}) as { fullname?: string }),
        client.get<{ Version?: string }>('RetrieveVersion()').catch(() => ({}) as { Version?: string }),
      ]);
      return {
        env: { ...env, organizationId: who.OrganizationId?.toLowerCase() },
        status: 'connected',
        organizationName: org.value[0]?.name,
        organizationId: who.OrganizationId?.toLowerCase(),
        userName: user.fullname,
        version: ver.Version,
        checkedAt: new Date().toISOString(),
        temporary,
      };
    } catch (e) {
      const d = describeError(e);
      return {
        env,
        status: 'error',
        error: `${d.title}: ${d.message}`,
        hint: d.hint ?? 'Open the environment in a browser tab and sign in, then validate again.',
        checkedAt: new Date().toISOString(),
        temporary,
      };
    }
  },

  /** Open the environment so the user can sign in (browser-session auth). */
  openSignInTab(env: DataverseEnvironment) {
    void chrome.tabs.create({ url: `${env.url}/main.aspx`, active: true });
  },
};
