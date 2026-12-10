import type { DataverseClient } from '../dataverse/DataverseClient';

/**
 * The Power Platform environment GUID (the one in make.powerapps.com/environments/<id>/) is not the Dataverse
 * organization id. RetrieveCurrentOrganization returns it as Detail.EnvironmentId on current Dataverse versions;
 * when it is missing the user can paste the GUID from any portal URL.
 */
export const PlatformEnvironmentService = {
  async detectId(client: DataverseClient): Promise<string | undefined> {
    const r = await client.get<{ Detail?: { EnvironmentId?: string } }>("RetrieveCurrentOrganization(AccessType='Default')", { identity: 'authenticated', operation: 'RetrieveCurrentOrganization' });
    const id = r.Detail?.EnvironmentId;
    return id && /^[0-9a-f-]{36}$/i.test(id) ? id.toLowerCase() : undefined;
  },
};
