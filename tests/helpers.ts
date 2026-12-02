import { DataverseClient } from '../src/shared/dataverse/DataverseClient';
import type { DataverseTransport } from '../src/shared/dataverse/transport';
import type { TransportRequest, TransportResponse } from '../src/shared/types/dataverse';
import type { DataverseEnvironment } from '../src/shared/types/environment';
import type { ImpersonationContext, DataverseUser } from '../src/shared/types/impersonation';
import { DEFAULT_SETTINGS, type PpscSettings } from '../src/shared/types/settings';

/** MOCKED Dataverse transport: routes requests to a handler and records them. */
export class MockTransport implements DataverseTransport {
  calls: TransportRequest[] = [];
  aborted: string[] = [];
  constructor(public handler: (req: TransportRequest, n: number) => Partial<TransportResponse> | Promise<Partial<TransportResponse>>) {}
  async send(_envUrl: string, req: TransportRequest): Promise<TransportResponse> {
    this.calls.push(JSON.parse(JSON.stringify(req)));
    const r = await this.handler(req, this.calls.length);
    return { status: 200, statusText: 'OK', headers: { 'content-type': 'application/json; odata.metadata=minimal' }, durationMs: 5, via: 'tab-proxy', ...r };
  }
  async abort(id: string) {
    this.aborted.push(id);
  }
  get last() {
    return this.calls[this.calls.length - 1];
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Partial<TransportResponse> {
  return { status, statusText: status < 400 ? 'OK' : 'Error', bodyText: JSON.stringify(body), headers: { 'content-type': 'application/json; odata.metadata=minimal', ...headers } };
}

export function dvError(status: number, message: string, code = '0x80040220'): Partial<TransportResponse> {
  return json({ error: { code, message } }, status);
}

export function makeEnv(partial: Partial<DataverseEnvironment> = {}): DataverseEnvironment {
  const url = partial.url ?? 'https://contoso-dev.crm.dynamics.com';
  return { id: url, url, name: 'Contoso DEV', type: 'DEV', color: '#22c55e', apiVersion: 'v9.2', authStrategy: 'browser-session', createdOn: new Date().toISOString(), ...partial };
}

export const ADMIN = { userId: 'aaaaaaaa-0000-0000-0000-000000000001', name: 'John Administrator' };

export function makeUser(partial: Partial<DataverseUser> = {}): DataverseUser {
  return {
    systemuserid: 'bbbbbbbb-0000-0000-0000-000000000002',
    fullname: 'Sarah Developer',
    internalemailaddress: 'sarah@contoso.com',
    domainname: 'sarah@contoso.com',
    azureactivedirectoryobjectid: 'cccccccc-0000-0000-0000-000000000003',
    isdisabled: false,
    ...partial,
  };
}

export function makeContext(env: DataverseEnvironment, partial: Partial<ImpersonationContext> = {}): ImpersonationContext {
  return {
    environmentId: env.id,
    target: makeUser(),
    header: 'CallerObjectId',
    authenticatedUserId: ADMIN.userId,
    authenticatedUserName: ADMIN.name,
    activatedAt: new Date().toISOString(),
    verifiedUserId: makeUser().systemuserid,
    verifiedAt: new Date().toISOString(),
    sessionOnly: true,
    ...partial,
  };
}

export function makeClient(
  env: DataverseEnvironment,
  transport: MockTransport,
  opts: { impersonation?: ImpersonationContext | null | ((id: string) => Promise<ImpersonationContext | null>); settings?: Partial<PpscSettings>; log?: (e: unknown) => void } = {},
) {
  const settings: PpscSettings = { ...DEFAULT_SETTINGS, ...opts.settings, impersonation: { ...DEFAULT_SETTINGS.impersonation, ...(opts.settings?.impersonation ?? {}) } };
  const imp = opts.impersonation;
  return new DataverseClient(env, {
    transport,
    getImpersonation: typeof imp === 'function' ? imp : async () => imp ?? null,
    getSettings: async () => settings,
    log: opts.log,
    sleep: async () => undefined,
  });
}

export function header(req: TransportRequest, name: string): string | undefined {
  const k = Object.keys(req.headers).find((h) => h.toLowerCase() === name.toLowerCase());
  return k ? req.headers[k] : undefined;
}
