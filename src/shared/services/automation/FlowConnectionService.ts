import type { DataverseClient } from '../../dataverse/DataverseClient';
import { DataverseError, ReadOnlyModeError, RequestAbortedError, RequestTimeoutError, describeError } from '../../dataverse/errors';
import type { DataverseUser, ImpersonationContext, ImpersonationDelivery } from '../../types/impersonation';
import { isGuid, sameGuid } from '../../utils/guid';
import { mapLimit } from '../../utils/parallel';
import { normalizeOrigin } from '../../utils/url';
import { probeCaller } from '../ImpersonationService';
import { changeFlowRefs, connectorKey, readFlowRefs, sameName, type FlowRef, type RefChange } from './FlowClientData';

export interface ConnectionRef {
  name: string;
  displayName: string;
  connector: string;
  owner: string;
  managed: boolean;
  /** Whether a connection is chosen for it. Without one, flows that use it cannot run. */
  connected: boolean;
  active: boolean;
  /** Used by a flow, but not (or no longer) in the environment. */
  missing: boolean;
  /** Number of flows that use it. */
  flows: number;
}
export type FlowState = 'On' | 'Off' | 'Suspended';
export interface SwitchFlow { id: string; name: string; state: FlowState; managed: boolean; ownerId: string; owner: string; teamOwned: boolean; modifiedOn?: string; refs: FlowRef[] }
export interface FlowInventory { refs: ConnectionRef[]; flows: SwitchFlow[]; /** Flows whose definition could not be read. */ unreadable: string[] }

/** `owner` saves each flow as its owner, `me` as the identity PPSC uses now. */
export type SaveAs = 'owner' | 'me';
export type SwitchStatus = 'switched' | 'check' | 'unchanged' | 'failed' | 'cancelled';
export interface SwitchResult { id: string; name: string; status: SwitchStatus; message: string; savedAs: string; changes: RefChange[] }
/** What to do with one flow, decided on its connections as they are at that moment. */
export interface SwitchJob { id: string; name: string; plan: (refs: FlowRef[]) => RefChange[] }

export const BACKUP_FORMAT = 'ppsc-flow-connections';
export interface FlowBackup {
  format: typeof BACKUP_FORMAT; version: 1; environment: string; createdOn: string;
  flows: { id: string; name: string; changes: RefChange[]; /** The whole definition before the change. */ clientdata: string }[];
}

interface FlowRow {
  workflowid: string; name: string | null; statecode?: number; ismanaged?: boolean; clientdata?: string | null; modifiedon?: string; _ownerid_value?: string;
  '_ownerid_value@OData.Community.Display.V1.FormattedValue'?: string; '_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname'?: string;
}
interface RefRow {
  connectionreferencelogicalname: string; connectionreferencedisplayname?: string | null; connectorid?: string | null; connectionid?: string | null; statecode?: number; ismanaged?: boolean;
  '_ownerid_value@OData.Community.Display.V1.FormattedValue'?: string;
}

const FLOW_COLUMNS = 'workflowid,name,statecode,ismanaged,clientdata,modifiedon,_ownerid_value';
const FORMATTED_OWNER = '_ownerid_value@OData.Community.Display.V1.FormattedValue';
/** Saving a flow that is on registers its trigger again, which can take long. */
const SAVE_TIMEOUT = 120_000;

function toFlow(r: FlowRow): SwitchFlow {
  return {
    id: r.workflowid.toLowerCase(), name: r.name || r.workflowid, state: r.statecode === 1 ? 'On' : r.statecode === 2 ? 'Suspended' : 'Off', managed: !!r.ismanaged,
    ownerId: (r._ownerid_value ?? '').toLowerCase(), owner: r[FORMATTED_OWNER] ?? '', teamOwned: r['_ownerid_value@Microsoft.Dynamics.CRM.lookuplogicalname'] === 'team',
    modifiedOn: r.modifiedon, refs: r.clientdata ? readFlowRefs(r.clientdata) : [],
  };
}

const readFlow = async (client: DataverseClient, id: string, signal?: AbortSignal) => {
  const row = await client.get<FlowRow>(`workflows(${id})?$select=${FLOW_COLUMNS}`, { signal, operation: 'Read flow' });
  if (!row.clientdata) throw new Error('The flow has no definition that can be read.');
  return { ...toFlow(row), text: row.clientdata };
};
const holds = (refs: FlowRef[], changes: RefChange[]) => changes.every((c) => refs.some((r) => r.key === c.key && sameName(r.name, c.to)));

/** Dataverse's answer, with what to do about it for the refusals that flows are known for. */
function explain(e: unknown, state: FlowState): string {
  const d = describeError(e);
  if (/ConnectionAuthorizationFailed|permission.{0,60}connection|connection.{0,60}permission/i.test(d.message)) return `${d.message} The user who saves the flow needs access to the connection behind the new reference: share that connection, or choose another option under “Who saves the flows?”.`;
  if (e instanceof DataverseError && e.code?.toLowerCase() === '0x80040203' && state !== 'On') return `Dataverse does not accept the change while this flow is ${state === 'Off' ? 'off' : 'suspended'}. Turn it on and try again. (${d.message})`;
  return d.hint ? `${d.message} ${d.hint}` : d.message;
}

/** Finds a way to run requests as this user, and proves it. Throws when Dataverse does not run them as the user. */
async function contextFor(client: DataverseClient, ownerId: string, ownerName: string, me: string): Promise<ImpersonationContext> {
  const u = await client.get<DataverseUser>(`systemusers(${ownerId})?$select=systemuserid,fullname,azureactivedirectoryobjectid,isdisabled`, { operation: 'Read flow owner' });
  const advice = 'Choose “Me” under “Who saves the flows?”, or change the owner of the flow.';
  if (u.isdisabled) throw new Error(`The owner ${u.fullname || ownerName} is disabled, so PPSC cannot save as them. ${advice}`);
  if (!isGuid(u.azureactivedirectoryobjectid ?? '')) throw new Error(`The owner ${u.fullname || ownerName} has no Microsoft Entra object ID, so PPSC cannot save as them. ${advice}`);
  const now = new Date().toISOString();
  const context = (delivery: ImpersonationDelivery): ImpersonationContext => ({
    environmentId: client.env.id, target: { ...u, fullname: u.fullname || ownerName }, header: 'CallerObjectId', authenticatedUserId: me, authenticatedUserName: '',
    activatedAt: now, verifiedUserId: ownerId, verifiedAt: now, sessionOnly: true, delivery,
  });
  for (const delivery of ['fetch-header', 'extension-worker'] as const) {
    const ctx = context(delivery);
    let probe;
    try { probe = await probeCaller(client, ctx); } catch (e) {
      if (e instanceof DataverseError && e.isForbidden) throw new Error(`Saving as ${ctx.target.fullname} was refused: ${e.message} You need the privilege “Act on Behalf of Another User” (Delegate role). Or choose “Me” under “Who saves the flows?”.`);
      throw e;
    }
    if (sameGuid(probe.userId, ownerId)) return ctx;
    if (probe.via === 'entra-token') break;
  }
  throw new Error(`Dataverse did not run the test request as ${ownerName}, so nothing was saved. ${advice}`);
}

export const FlowConnectionService = {
  /** Every connection reference with the cloud flows that use it, including references that flows use but that are gone. */
  async load(client: DataverseClient, opts: { signal?: AbortSignal; onProgress?: (flows: number) => void } = {}): Promise<FlowInventory> {
    const unreadable: string[] = [];
    const [refRows, flowRows] = await Promise.all([
      client.getAll<RefRow>('connectionreferences?$select=connectionreferencelogicalname,connectionreferencedisplayname,connectorid,connectionid,statecode,ismanaged,_ownerid_value&$orderby=connectionreferencedisplayname', { signal: opts.signal }),
      client.getAll<FlowRow>(`workflows?$select=${FLOW_COLUMNS}&$filter=category eq 5 and type eq 1&$orderby=name`, { pageSize: 100, signal: opts.signal, onPage: (_, total) => opts.onProgress?.(total) }),
    ]);
    const flows: SwitchFlow[] = [];
    for (const row of flowRows) {
      try { flows.push(toFlow(row)); } catch { unreadable.push(row.name || row.workflowid); }
    }
    const refs = new Map<string, ConnectionRef>();
    for (const r of refRows) {
      refs.set(r.connectionreferencelogicalname.toLowerCase(), {
        name: r.connectionreferencelogicalname, displayName: r.connectionreferencedisplayname || r.connectionreferencelogicalname, connector: connectorKey(r.connectorid), owner: r[FORMATTED_OWNER] ?? '',
        managed: !!r.ismanaged, connected: !!r.connectionid, active: r.statecode !== 1, missing: false, flows: 0,
      });
    }
    for (const f of flows) {
      const seen = new Set<string>();
      for (const r of f.refs) {
        const k = r.name.toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        if (!refs.has(k)) refs.set(k, { name: r.name, displayName: r.name, connector: r.connector, owner: '', managed: false, connected: false, active: false, missing: true, flows: 0 });
        refs.get(k)!.flows++;
      }
    }
    return { refs: [...refs.values()], flows, unreadable };
  },

  /** Replaces the source references by the target in one flow. */
  switchJob(flow: Pick<SwitchFlow, 'id' | 'name'>, sources: string[], target: string): SwitchJob {
    return { id: flow.id, name: flow.name, plan: (refs) => refs.filter((r) => !sameName(r.name, target) && sources.some((s) => sameName(s, r.name))).map((r) => ({ key: r.key, from: r.name, to: target })) };
  },

  /** Puts the earlier references back, only where the flow still has the one PPSC wrote. Later edits of the flow stay. */
  undoJob(done: { id: string; name: string; changes: RefChange[] }): SwitchJob {
    return { id: done.id, name: done.name, plan: (refs) => done.changes.filter((c) => refs.some((r) => r.key === c.key && sameName(r.name, c.to))).map((c) => ({ key: c.key, from: c.to, to: c.from })) };
  },

  /**
   * Changes the flows one by one. All flows are read first and handed to `onBackup` before anything is written; each one
   * is read again just before it is saved (somebody may have edited it) and after it. A flow that fails does not stop the others.
   */
  async run(client: DataverseClient, jobs: SwitchJob[], opts: { saveAs: SaveAs; signal?: AbortSignal; onBackup?: (b: FlowBackup) => void; onProgress?: (done: number, total: number, text: string) => void }): Promise<SwitchResult[]> {
    const results = new Map<string, SwitchResult>();
    const set = (j: SwitchJob, status: SwitchStatus, message = '', changes: RefChange[] = [], savedAs = '') => { results.set(j.id, { id: j.id, name: j.name, status, message, changes, savedAs }); };
    const finish = () => jobs.map((j) => results.get(j.id) ?? { id: j.id, name: j.name, status: 'cancelled' as const, message: 'Not started.', changes: [], savedAs: '' });
    const stopped = () => !!opts.signal?.aborted;

    let read = 0;
    const plans = await mapLimit(jobs, async (job) => {
      if (stopped()) return undefined;
      try {
        const flow = await readFlow(client, job.id, opts.signal);
        const changes = job.plan(flow.refs);
        if (!changes.length) { set(job, 'unchanged', 'The flow no longer uses the reference to replace.'); return undefined; }
        return { job, flow, changes, text: changeFlowRefs(flow.text, changes) };
      } catch (e) {
        if (!(e instanceof RequestAbortedError)) set(job, 'failed', describeError(e).message);
        return undefined;
      } finally { opts.onProgress?.(++read, jobs.length, 'Reading flows'); }
    });
    const todo = plans.filter((p): p is NonNullable<typeof p> => !!p);
    if (stopped() || !todo.length) return finish();
    opts.onBackup?.({
      format: BACKUP_FORMAT, version: 1, environment: normalizeOrigin(client.env.url), createdOn: new Date().toISOString(),
      flows: todo.map((p) => ({ id: p.flow.id, name: p.flow.name, changes: p.changes, clientdata: p.flow.text })),
    });

    const me = opts.saveAs === 'owner' ? (await client.whoAmI({ impersonationOverride: null })).UserId : '';
    // One attempt per owner: a refusal is the same for all flows of that owner.
    const owners = new Map<string, Promise<ImpersonationContext>>();
    const contextOf = (f: SwitchFlow) => {
      if (!owners.has(f.ownerId)) owners.set(f.ownerId, contextFor(client, f.ownerId, f.owner, me));
      return owners.get(f.ownerId)!;
    };

    for (const [i, { job, flow, changes, text }] of todo.entries()) {
      if (stopped()) break;
      opts.onProgress?.(i, todo.length, flow.name);
      // A team cannot be impersonated; its flows are saved as the current user.
      const asOwner = opts.saveAs === 'owner' && !!flow.ownerId && !flow.teamOwned && !sameGuid(flow.ownerId, me);
      const savedAs = asOwner ? flow.owner : 'Me';
      try {
        const ctx = asOwner ? await contextOf(flow) : undefined;
        if ((await readFlow(client, job.id)).text !== flow.text) { set(job, 'failed', 'Somebody changed this flow in the meantime. Nothing was saved; refresh and try again.'); continue; }
        let unknown = '';
        try {
          await client.request({ method: 'PATCH', path: `workflows(${job.id})`, body: { clientdata: text }, headers: { 'If-Match': '*' }, timeoutMs: SAVE_TIMEOUT, operation: 'Switch flow connection' }, ctx ? { impersonationOverride: ctx } : {});
        } catch (e) {
          // Without an answer the flow may still have been saved; reading it back tells.
          if (!(e instanceof RequestTimeoutError) && !(e instanceof DataverseError && e.status === 0)) throw e;
          unknown = describeError(e).message;
        }
        let after;
        try { after = await readFlow(client, job.id); } catch (e) { set(job, 'check', `${unknown || 'Saved'}, but the flow could not be read afterwards: ${describeError(e).message}`, changes, savedAs); continue; }
        if (!holds(after.refs, changes)) set(job, 'failed', unknown || 'Dataverse accepted the change, but the flow still has the earlier reference.', [], savedAs);
        else if (after.state !== flow.state) set(job, 'check', `Switched, but the flow is now ${after.state.toLowerCase()} (it was ${flow.state.toLowerCase()}). Open it in Power Automate and check its connections.`, changes, savedAs);
        else set(job, 'switched', '', changes, savedAs);
      } catch (e) {
        if (e instanceof ReadOnlyModeError) throw e;
        set(job, 'failed', explain(e, flow.state), [], savedAs);
      }
    }
    return finish();
  },

  /** Reads a backup file for undo. Throws when it is not one, or belongs to another environment. */
  parseBackup(text: string, envUrl: string): FlowBackup {
    let b: Partial<FlowBackup> | null;
    try { b = JSON.parse(text) as Partial<FlowBackup>; } catch { throw new Error('This file is not JSON.'); }
    const valid = b?.format === BACKUP_FORMAT && Array.isArray(b.flows) && b.flows.every((f) => isGuid(f?.id ?? '') && Array.isArray(f.changes) && f.changes.every((c) => [c?.key, c?.from, c?.to].every((v) => typeof v === 'string' && v)));
    if (!valid) throw new Error('This is not a backup file of Flow Connection Reference Switcher.');
    if (b!.version !== 1) throw new Error('This backup was made by a newer version of PPSC.');
    if (normalizeOrigin(b!.environment ?? '') !== normalizeOrigin(envUrl)) throw new Error(`This backup belongs to ${b!.environment}. Switch to that environment first.`);
    return b as FlowBackup;
  },
};

const CONNECTORS: Record<string, string> = {
  shared_commondataserviceforapps: 'Microsoft Dataverse', shared_commondataservice: 'Microsoft Dataverse (legacy)', shared_sharepointonline: 'SharePoint', shared_office365: 'Office 365 Outlook', shared_office365users: 'Office 365 Users',
  shared_office365groups: 'Office 365 Groups', shared_teams: 'Microsoft Teams', shared_onedriveforbusiness: 'OneDrive for Business', shared_excelonlinebusiness: 'Excel Online (Business)', shared_sql: 'SQL Server', shared_sendmail: 'Mail',
  shared_approvals: 'Approvals', shared_flowmanagement: 'Power Automate Management', shared_azureblob: 'Azure Blob Storage', shared_keyvault: 'Azure Key Vault', shared_servicebus: 'Service Bus', shared_wordonlinebusiness: 'Word Online (Business)', shared_microsoftforms: 'Microsoft Forms', shared_planner: 'Planner',
};
/** Well-known connectors by their product name, others by their id without the prefix. */
export const connectorName = (key: string) => CONNECTORS[key] ?? (key.replace(/^shared_/, '') || 'Unknown connector');
