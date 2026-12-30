/**
 * Copies or moves components between solutions of one environment. A solution only references its components: adding and
 * removing never changes or deletes the component itself. A move removes a component from the source only after the target
 * was read again and really contains it.
 */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { RequestAbortedError, describeError } from '../dataverse/errors';
import { normalizeGuid } from '../utils/guid';
import { MetadataService } from './MetadataService';
import { groupsOf, mapLimit } from '../utils/parallel';

export interface MoverSolution { id: string; uniqueName: string; name: string; version: string; managed: boolean; publisher: string }
export interface SolutionComponent {
  id: string; objectId: string; type: number; typeName: string; name: string; schemaName?: string;
  /** 0 with all subcomponents, 1 without, 2 shell only. */
  behavior: number; /** Row id of the table this belongs to, when it is listed as its part. */ rootId?: string;
}
export type TransferStatus = 'added' | 'already' | 'moved' | 'kept' | 'failed' | 'skipped';
export interface TransferResult { component: SolutionComponent; status: TransferStatus; message?: string }

export const TABLE_TYPE = 1;
export const BEHAVIOR = ['All subcomponents', 'Selected subcomponents', 'Shell only'];
type Row = Record<string, any>;
const g = (v: unknown) => normalizeGuid(String(v ?? ''));
const keyOf = (c: Pick<SolutionComponent, 'objectId' | 'type'>) => `${c.type}:${c.objectId}`;

/** Common types whose names are read directly when the component summary is not available. */
const NAMES: Record<number, [set: string, id: string, name: string, label: string]> = {
  20: ['roles', 'roleid', 'name', 'Security role'], 26: ['savedqueries', 'savedqueryid', 'name', 'View'], 29: ['workflows', 'workflowid', 'name', 'Process / flow'],
  36: ['templates', 'templateid', 'title', 'Email template'], 59: ['savedqueryvisualizations', 'savedqueryvisualizationid', 'name', 'Chart'], 60: ['systemforms', 'formid', 'name', 'Form'],
  61: ['webresourceset', 'webresourceid', 'name', 'Web resource'], 70: ['fieldsecurityprofiles', 'fieldsecurityprofileid', 'name', 'Column security profile'], 91: ['pluginassemblies', 'pluginassemblyid', 'name', 'Plug-in assembly'],
  92: ['sdkmessageprocessingsteps', 'sdkmessageprocessingstepid', 'name', 'Plug-in step'], 95: ['serviceendpoints', 'serviceendpointid', 'name', 'Service endpoint'], 300: ['canvasapps', 'canvasappid', 'displayname', 'Canvas app'],
  380: ['environmentvariabledefinitions', 'environmentvariabledefinitionid', 'schemaname', 'Environment variable'],
};
const LABELS: Record<number, string> = { 1: 'Table', 2: 'Column', 3: 'Relationship', 9: 'Choice', 10: 'Relationship', 14: 'Key', 62: 'Site map', 66: 'Custom control', 80: 'Model-driven app' };

export const isDefaultSolution = (s: MoverSolution) => s.uniqueName.toLowerCase() === 'default' || s.id === 'fd140aaf-4df4-11dd-bd17-0019b9312238';
export const canReceive = (s: MoverSolution) => !s.managed && !isDefaultSolution(s);

async function rows(client: DataverseClient, solutionId: string, signal?: AbortSignal): Promise<SolutionComponent[]> {
  const list = await client.getAll<Row>(`solutioncomponents?$filter=_solutionid_value eq ${g(solutionId)}`, { signal });
  return list.map((r) => ({
    id: g(r.solutioncomponentid), objectId: g(r.objectid), type: r.componenttype, typeName: LABELS[r.componenttype] ?? NAMES[r.componenttype]?.[3] ?? r['componenttype@OData.Community.Display.V1.FormattedValue'] ?? `Type ${r.componenttype}`,
    name: '', behavior: r.rootcomponentbehavior ?? 0, rootId: g(r.rootsolutioncomponentid ?? r._rootsolutioncomponentid_value) || undefined,
  }));
}

/** A move takes the parts of a selected table along: they would leave the source together with the table. */
export function withParts(selected: SolutionComponent[], all: SolutionComponent[]): SolutionComponent[] {
  const ids = new Set(selected.map((c) => c.id));
  return all.filter((c) => ids.has(c.id) || (c.rootId && ids.has(c.rootId)));
}

export const SolutionMoverService = {
  async solutions(client: DataverseClient): Promise<MoverSolution[]> {
    const list = await client.getAll<Row>('solutions?$select=solutionid,uniquename,friendlyname,version,ismanaged&$expand=publisherid($select=friendlyname)&$filter=isvisible eq true&$orderby=friendlyname');
    return list.map((s) => ({ id: g(s.solutionid), uniqueName: s.uniquename, name: s.friendlyname ?? s.uniquename, version: s.version ?? '', managed: !!s.ismanaged, publisher: s.publisherid?.friendlyname ?? '' }));
  },

  /** Components with names. A name that cannot be read is left out, never guessed. */
  async components(client: DataverseClient, solutionId: string, signal?: AbortSignal): Promise<SolutionComponent[]> {
    const list = await rows(client, solutionId, signal);
    const byKey = new Map(list.map((c) => [keyOf(c), c]));
    try {
      for (const s of await client.getAll<Row>(`msdyn_solutioncomponentsummaries?$filter=(msdyn_solutionid eq ${g(solutionId)})`, { signal })) {
        const c = byKey.get(`${s.msdyn_componenttype}:${g(s.msdyn_objectid)}`);
        if (!c) continue;
        c.name = s.msdyn_displayname || s.msdyn_name || '';
        c.schemaName = s.msdyn_schemaname || s.msdyn_name || undefined;
        if (/^Type \d+$/.test(c.typeName) && s.msdyn_componenttypename) c.typeName = s.msdyn_componenttypename;
      }
    } catch (e) { if (e instanceof RequestAbortedError) throw e; /* the direct reads below cover the common types */ }
    const unnamed = list.filter((c) => !c.name);
    if (unnamed.some((c) => c.type === TABLE_TYPE)) {
      const tables = new Map((await MetadataService.listEntities(client)).map((e) => [e.MetadataId.toLowerCase(), e]));
      for (const c of unnamed.filter((x) => x.type === TABLE_TYPE)) { const e = tables.get(c.objectId); if (e) { c.name = e.DisplayName?.UserLocalizedLabel?.Label ?? e.LogicalName; c.schemaName = e.LogicalName; } }
    }
    // One queue for all types: a large solution has many of them.
    const parts = Object.entries(NAMES).flatMap(([type, look]) => groupsOf(unnamed.filter((c) => c.type === Number(type)), 15).map((part) => ({ part, look })));
    await mapLimit(parts, async ({ part, look: [set, id, name] }) => {
      const found = await client.getAll<Row>(`${set}?$select=${id},${name}&$filter=${part.map((c) => `${id} eq ${c.objectId}`).join(' or ')}`, { signal }).catch(() => [] as Row[]);
      for (const r of found) { const c = part.find((x) => x.objectId === g(r[id])); if (c) c.name = r[name] ?? ''; }
    }, 10);
    return list.sort((a, b) => a.typeName.localeCompare(b.typeName) || a.name.localeCompare(b.name));
  },

  async transfer(client: DataverseClient, o: {
    source: MoverSolution; target: MoverSolution; all: SolutionComponent[]; selected: SolutionComponent[]; move: boolean; addRequired: boolean;
    onProgress?: (text: string, done: number, total: number) => void; signal?: AbortSignal;
  }): Promise<TransferResult[]> {
    if (!canReceive(o.target)) throw new Error('Choose an unmanaged target solution other than the default solution.');
    if (o.source.id === o.target.id) throw new Error('The source and the target are the same solution.');
    if (o.move && !canReceive(o.source)) throw new Error('Components can only be copied from a managed or the default solution, not moved.');
    const byId = new Map(o.all.map((c) => [c.id, c]));
    const chosen = (o.move ? withParts(o.selected, o.all) : o.selected).sort((a, b) => Number(!!a.rootId) - Number(!!b.rootId)); // tables before their parts
    const results = new Map<string, TransferResult>();
    const set = (component: SolutionComponent, status: TransferStatus, message?: string) => results.set(component.id, { component, status, message });

    let inTarget = new Map((await rows(client, o.target.id, o.signal)).map((c) => [keyOf(c), c]));
    /** In the target at least as completely as in the source. */
    const covered = (c: SolutionComponent): boolean => {
      const there = inTarget.get(keyOf(c));
      if (there) return c.type !== TABLE_TYPE || there.behavior === 0 || (c.behavior !== 0 && there.behavior <= Math.max(1, c.behavior));
      const table = c.rootId ? byId.get(c.rootId) : undefined;
      return !!table && inTarget.get(keyOf(table))?.behavior === 0;
    };

    for (const [i, c] of chosen.entries()) {
      if (o.signal?.aborted) { set(c, 'skipped', 'Cancelled.'); continue; }
      o.onProgress?.(`Adding ${c.name || c.typeName}`, i, chosen.length);
      if (covered(c)) { set(c, 'already'); continue; }
      try {
        await client.action('AddSolutionComponent', {
          ComponentId: c.objectId, ComponentType: c.type, SolutionUniqueName: o.target.uniqueName, AddRequiredComponents: o.addRequired,
          ...(c.type === TABLE_TYPE ? { DoNotIncludeSubcomponents: c.behavior !== 0 } : {}),
        });
        set(c, 'added');
      } catch (e) { set(c, 'failed', describeError(e).message); }
    }

    // From here on the outcome is what Dataverse says it holds, not what the requests returned.
    o.onProgress?.('Checking the target solution', chosen.length, chosen.length);
    inTarget = new Map((await rows(client, o.target.id)).map((c) => [keyOf(c), c]));
    for (const c of chosen) if (results.get(c.id)!.status === 'added' && !covered(c)) set(c, 'failed', 'Dataverse accepted the request, but the target does not contain the component as completely as the source.');
    if (!o.move) return [...results.values()];

    const safe = (c: SolutionComponent) => ['added', 'already'].includes(results.get(c.id)?.status ?? '');
    const removable = chosen.filter((c) => safe(c) && o.all.filter((x) => x.rootId === c.id).every(safe)).reverse(); // parts before their table
    for (const c of chosen) if (safe(c) && !removable.includes(c)) set(c, 'kept', 'In the target, but kept in the source because some of its parts could not be added.');
    const asked: SolutionComponent[] = [];
    for (const [i, c] of removable.entries()) {
      if (o.signal?.aborted) { set(c, 'kept', 'Cancelled: it is now in both solutions.'); continue; }
      o.onProgress?.(`Removing ${c.name || c.typeName} from the source`, i, removable.length);
      try {
        // The action expects the id of the component itself here, as in Microsoft's SDK sample.
        await client.action('RemoveSolutionComponent', { SolutionComponent: { '@odata.type': 'Microsoft.Dynamics.CRM.solutioncomponent', solutioncomponentid: c.objectId }, ComponentType: c.type, SolutionUniqueName: o.source.uniqueName });
        asked.push(c);
      } catch (e) { set(c, 'kept', `In the target, but not removed from the source: ${describeError(e).message}`); }
    }
    const left = new Set((await rows(client, o.source.id)).map(keyOf));
    for (const c of asked) if (left.has(keyOf(c))) set(c, 'kept', 'In the target, but Dataverse still lists it in the source.'); else set(c, 'moved');
    return [...results.values()];
  },
};
