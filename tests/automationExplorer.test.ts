import { describe, expect, it } from 'vitest';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { AutomationDiscoveryService, mergeSource, sourceError, classifyFlow, parseFormEvents, summarizeFlow } from '../src/shared/services/automation/AutomationDiscoveryService';
import { DependencyIntelligenceService, buildDependencyGraph, buildTree, chainTo, exportDependencies } from '../src/shared/services/automation/DependencyIntelligenceService';
import { MetadataService } from '../src/shared/services/MetadataService';

const FORM = `<form><formLibraries><Library name="adv_/js/approval.js" libraryUniqueId="{1}"/></formLibraries><events>
<event name="onload" application="false" active="false"><Handlers><Handler functionName="App.onLoad" libraryName="adv_/js/approval.js" handlerUniqueId="{a}" enabled="true" parameters="" passExecutionContext="true"/><Handler functionName="App.second" libraryName="adv_/js/approval.js" handlerUniqueId="{b}" enabled="false"/></Handlers></event>
<event name="onchange" application="false" active="false" attribute="adv_status"><Handlers><Handler functionName="App.status" libraryName="adv_/js/approval.js" handlerUniqueId="{c}" enabled="true"/></Handlers></event></events></form>`;

const flowJson = (entity: string, message = 3, action?: string) => JSON.stringify({ properties: {
  connectionReferences: { shared_commondataserviceforapps: { connection: { connectionReferenceLogicalName: 'adv_dataverse' } } },
  definition: {
    triggers: { When_a_row_is_added: { inputs: { parameters: { 'subscriptionRequest/entityname': entity, 'subscriptionRequest/message': message, 'subscriptionRequest/scope': 4, 'subscriptionRequest/filteringattributes': 'adv_status,name' } } } },
    actions: action ? { Update: { inputs: { parameters: { entityName: action } } } } : {},
  } } });

describe('form events', () => {
  it('reads libraries, handler order, enabled state, attribute events and execution context', () => {
    const r = parseFormEvents(FORM, 'Main', 'f1');
    expect(r.libraries.map((l) => l.name)).toEqual(['adv_/js/approval.js']);
    expect(r.handlers.map((h) => [h.event, h.functionName, h.order, h.enabled, h.passExecutionContext, h.attribute])).toEqual([
      ['onload', 'App.onLoad', 1, true, true, undefined],
      ['onload', 'App.second', 2, false, false, undefined],
      ['onchange', 'App.status', 1, true, false, 'adv_status'],
    ]);
  });
});

describe('flow classification', () => {
  const mk = (id: string, clientdata: string) => summarizeFlow({ workflowid: id, name: `Flow ${id}`, statecode: 1, clientdata });
  it('separates confirmed trigger, confirmed action target and inferred text mention', () => {
    const trig = mk('1', flowJson('adv_approval'));
    expect(trig).toMatchObject({ triggerEntity: 'adv_approval', triggerMessage: 'Update', triggerScope: 'User', filteringAttributes: ['adv_status', 'name'], connectionReferences: ['adv_dataverse'] });
    expect(classifyFlow(trig, 'adv_approval')).toMatchObject({ relation: 'trigger', confidence: 'confirmed' });
    const act = mk('2', flowJson('account', 1, 'adv_approval'));
    expect(classifyFlow(act, 'adv_approval')).toMatchObject({ relation: 'action', confidence: 'confirmed' });
    const mention = mk('3', JSON.stringify({ properties: { definition: { triggers: {}, actions: { Compose: { inputs: "@{outputs('x')?['adv_approval']}" } } } } }));
    expect(classifyFlow(mention, 'adv_approval')).toMatchObject({ relation: 'mention', confidence: 'inferred' });
    expect(classifyFlow(mk('4', flowJson('contact')), 'adv_approval')).toBeNull();
    expect(classifyFlow(mk('5', flowJson('adv_approval_line')), 'adv_approval')).toBeNull(); // no prefix false-positives
  });
  it('tolerates unparseable definitions', () => {
    expect(mk('9', 'not json').triggerEntity).toBeUndefined();
  });
});

const ENT = { MetadataId: 'ee11', LogicalName: 'adv_approval', EntitySetName: 'adv_approvals', PrimaryIdAttribute: 'adv_approvalid', PrimaryNameAttribute: 'adv_name', ObjectTypeCode: 10001, DisplayName: { UserLocalizedLabel: { Label: 'Approval' } } };

function transport(overrides: (url: string) => unknown | undefined = () => undefined) {
  return new MockTransport((r) => {
    const url = decodeURIComponent(r.url);
    const o = overrides(url);
    if (o !== undefined) return o as any;
    if (/EntityDefinitions\?/.test(url)) return json({ value: [ENT, { ...ENT, MetadataId: 'ee22', LogicalName: 'adv_line', EntitySetName: 'adv_lines' }] });
    if (url.includes('/OneToManyRelationships')) return json({ value: [{ SchemaName: 'adv_approval_lines', ReferencingEntity: 'adv_line', ReferencingAttribute: 'adv_approvalid' }] });
    if (url.includes('/ManyToOneRelationships') || url.includes('/ManyToManyRelationships')) return json({ value: [] });
    if (url.includes('sdkmessageprocessingsteps?')) return json({ value: [{ sdkmessageprocessingstepid: 'S1', name: 'Approval: Create', stage: 40, mode: 1, rank: 1, filteringattributes: 'adv_status', statecode: 0, supporteddeployment: 0, ismanaged: false, configuration: 'x', _sdkmessageprocessingstepsecureconfigid_value: 'sc1', _plugintypeid_value: 'PT1', sdkmessageid: { name: 'Create' }, sdkmessagefilterid: { primaryobjecttypecode: 'adv_approval', secondaryobjecttypecode: 'none' } }] });
    if (url.includes('plugintypes?')) return json({ value: [{ plugintypeid: 'PT1', typename: 'Adv.Plugins.CreateApproval', _pluginassemblyid_value: 'A1' }] });
    if (url.includes('pluginassemblies?')) return json({ value: [{ pluginassemblyid: 'A1', name: 'Adv.Plugins', version: '1.0.0.0' }] });
    if (url.includes('sdkmessageprocessingstepimages?')) return json({ value: [{ sdkmessageprocessingstepimageid: 'I1', name: 'Pre', entityalias: 'pre', imagetype: 0, attributes: 'adv_status', _sdkmessageprocessingstepid_value: 'S1' }] });
    if (url.includes('workflows?') && url.includes('category eq 5')) return json({ value: [
      { workflowid: 'F1', name: 'Notify on approval', statecode: 1, clientdata: flowJson('adv_approval', 1) },
      { workflowid: 'F2', name: 'Line flow', statecode: 1, clientdata: flowJson('adv_line', 1) },
      { workflowid: 'F3', name: 'Mentions', statecode: 0, clientdata: '{"x":"adv_approval"}' },
    ] });
    if (url.includes('workflows?')) return json({ value: [{ workflowid: 'W1', name: 'Approval RT', category: 0, mode: 1, statecode: 1, statuscode: 2, scope: 4, ismanaged: false, triggeroncreate: true, triggeronupdateattributelist: 'adv_status', primaryentity: 'adv_approval' }] });
    if (url.includes('systemforms?')) return json({ value: [{ formid: 'FM1', name: 'Main', type: 2, formxml: FORM }] });
    if (url.includes('webresourceset?')) return json({ value: [{ webresourceid: 'WR1', name: 'adv_/js/approval.js', displayname: 'Approval script' }] });
    if (url.includes('customapirequestparameters?') && url.includes('logicalentityname')) return json({ value: [{ _customapiid_value: 'CA2' }] });
    if (url.includes('customapirequestparameters?')) return json({ value: [{ uniquename: 'Target', type: 5, logicalentityname: 'adv_approval', isoptional: false, _customapiid_value: 'CA1' }] });
    if (url.includes('customapiresponseproperties?')) return json({ value: [{ uniquename: 'Result', type: 7, _customapiid_value: 'CA1' }] });
    if (url.includes('customapis?') && url.includes('boundentitylogicalname eq')) return json({ value: [{ customapiid: 'CA1', uniquename: 'adv_Approve', displayname: 'Approve', boundentitylogicalname: 'adv_approval', bindingtype: 1, isfunction: false, isprivate: false, statecode: 0, _plugintypeid_value: 'PT1' }] });
    if (url.includes('customapis?')) return json({ value: [{ customapiid: 'CA2', uniquename: 'adv_Other', bindingtype: 0, isfunction: true, statecode: 0 }] });
    return json({ value: [] });
  });
}

describe('AutomationDiscoveryService', () => {
  it('discovers every source and never reads secure configuration', async () => {
    MetadataService.clearCache();
    const t = transport();
    const d = await AutomationDiscoveryService.discover(makeClient(makeEnv(), t), 'adv_approval');
    expect(d.steps.items[0]).toMatchObject({ message: 'Create', stage: 'Post-operation', mode: 'Asynchronous', assembly: 'Adv.Plugins (1.0.0.0)', pluginType: 'Adv.Plugins.CreateApproval', hasSecureConfig: true, filteringAttributes: ['adv_status'] });
    expect(d.steps.items[0].images[0]).toMatchObject({ name: 'Pre', type: 'PreImage' });
    expect(t.calls.some((r) => /sdkmessageprocessingstepsecureconfigs/.test(r.url))).toBe(false);
    expect(d.processes.items[0]).toMatchObject({ category: 'Workflow', mode: 'Real-time', state: 'Activated', triggers: ['On create', 'On update of: adv_status'] });
    expect(d.flows.items.map((f) => [f.name, f.relation, f.confidence])).toEqual([['Notify on approval', 'trigger', 'confirmed'], ['Mentions', 'mention', 'inferred']]);
    expect(d.formHandlers.items).toHaveLength(3);
    expect(d.formLibraries.items[0]).toMatchObject({ displayName: 'Approval script' });
    expect(d.customApis.items.map((a) => [a.uniqueName, a.relation])).toEqual([['adv_Approve', 'bound'], ['adv_Other', 'parameter']]);
    expect(d.customApis.items[0]).toMatchObject({ binding: 'Entity', pluginType: 'Adv.Plugins.CreateApproval', responseProperties: [{ name: 'Result', type: 'Integer' }] });
    expect(d.relationships.items[0]).toMatchObject({ kind: '1:N', relatedEntity: 'adv_line' });
    expect(d.coverageNotes.join(' ')).toMatch(/not a tenant-wide inventory/);
  });

  it('degrades per source when permission is missing', async () => {
    MetadataService.clearCache();
    const t = transport((u) => (u.includes('category eq 5') ? dvError(403, 'Principal user is missing prvReadWorkflow privilege') : undefined));
    const d = await AutomationDiscoveryService.discover(makeClient(makeEnv(), t), 'adv_approval');
    expect(d.flows.error).toMatch(/Access denied/);
    expect(d.flows.items).toEqual([]);
    expect(d.steps.items).toHaveLength(1); // other sources unaffected
  });
});

describe('DependencyIntelligenceService', () => {
  it('builds confirmed vs inferred edges, direct vs indirect chains, and exports', async () => {
    MetadataService.clearCache();
    const d = await AutomationDiscoveryService.discover(makeClient(makeEnv(), transport()), 'adv_approval');
    const g = buildDependencyGraph(d, { dependencies: [{ type: 29, id: 'w1' }, { type: 26, id: 'v1' }] });
    const edge = (rel: RegExp, conf?: string) => g.edges.find((e) => rel.test(e.relation) && (!conf || e.confidence === conf))!;
    expect(edge(/mentions/).confidence).toBe('inferred');
    expect(edge(/triggered by changes/, 'confirmed').direct).toBe(true);
    // chain: table → Custom API → plug-in type → assembly
    const asm = [...g.nodes.values()].find((n) => n.type === 'assembly')!;
    expect(chainTo(g, asm.id)).toEqual(['adv_approval', 'Approval: Create', 'Adv.Plugins.CreateApproval', 'Adv.Plugins (1.0.0.0)']);
    const api = [...g.nodes.values()].find((n) => n.type === 'customapi' && n.label === 'adv_Approve')!;
    expect(chainTo(g, api.id)).toEqual(['adv_approval', 'adv_Approve']);
    expect(g.edges.some((e) => e.from === api.id && /implemented by/.test(e.relation))).toBe(true); // table → Custom API → plug-in
  });

  it('shows related-table flows as indirect, confirmed hops', async () => {
    MetadataService.clearCache();
    const d = await AutomationDiscoveryService.discover(makeClient(makeEnv(), transport()), 'adv_approval');
    const g = buildDependencyGraph(d);
    const lineFlow = [...g.nodes.values()].find((n) => n.label === 'Line flow')!;
    const e = g.edges.find((x) => x.to === lineFlow.id)!;
    expect(e).toMatchObject({ confidence: 'confirmed', direct: false });
    expect(chainTo(g, lineFlow.id)).toEqual(['adv_approval', 'adv_line', 'Line flow']);
    expect(g.notes.join(' ')).toMatch(/Dataverse dependency records .* were not loaded/);
  });

  it('expands to a tree without cycles and exports JSON and CSV', async () => {
    MetadataService.clearCache();
    const d = await AutomationDiscoveryService.discover(makeClient(makeEnv(), transport()), 'adv_approval');
    const g = buildDependencyGraph(d, { dependencies: [{ type: 99999, id: 'zzzzzzzz-1' }] });
    const tree = buildTree(g);
    expect(tree.node.label).toBe('adv_approval');
    expect(tree.children.length).toBeGreaterThan(3);
    const out = exportDependencies(g);
    expect((out.json as any).edges.length).toBe(g.edges.length);
    expect(out.csv.split('\n')[0]).toContain('confidence');
    expect(out.csv).toContain('inferred');
    expect(g.nodes.get('component:99999:zzzzzzzz-1')?.detail).toMatch(/type 99999/);
  });

  it('loads Dataverse dependencies through RetrieveDependentComponents and reports failures', async () => {
    MetadataService.clearCache();
    const t = transport((u) => (u.includes('RetrieveDependentComponents') ? json({ value: [{ dependentcomponenttype: 60, dependentcomponentobjectid: 'ABC' }] }) : undefined));
    const r = await DependencyIntelligenceService.loadDependencies(makeClient(makeEnv(), t), 'adv_approval');
    expect(r.items).toEqual([{ type: 60, id: 'abc' }]);
    expect(t.calls.find((c) => c.url.includes('RetrieveDependentComponents'))!.url).toContain('ObjectId=ee11,ComponentType=1');
    MetadataService.clearCache();
    const bad = await DependencyIntelligenceService.loadDependencies(makeClient(makeEnv(), transport((u) => (u.includes('RetrieveDependentComponents') ? dvError(403, 'Principal user is missing prvReadEntity privilege') : undefined))), 'adv_approval');
    expect(bad.error).toMatch(/Access denied/);
  });
});

describe('on-demand loading', () => {
  it('start() reads only table metadata; each source is loaded and merged independently', async () => {
    MetadataService.clearCache();
    const t = transport((u) => (u.includes('workflows?') && !u.includes('category eq 5') ? dvError(500, 'Request timed out after 30 s') : undefined));
    const c = makeClient(makeEnv(), t);
    const base = await AutomationDiscoveryService.start(c, 'adv_approval');
    expect(t.calls.some((r) => /sdkmessageprocessingsteps|workflows|systemforms|customapis/.test(r.url))).toBe(false);
    expect(base.steps.items).toEqual([]);
    const [steps, procs, flows] = await Promise.all([AutomationDiscoveryService.load(c, base, 'steps'), AutomationDiscoveryService.load(c, base, 'processes'), AutomationDiscoveryService.load(c, base, 'flows')]);
    let d = mergeSource(base, steps, 'steps');
    d = mergeSource(d, procs, 'processes');
    d = mergeSource(d, flows, 'flows');
    expect(d.steps.items).toHaveLength(1); // one failing source does not disturb the others
    expect(sourceError(d, 'processes')).toBeTruthy();
    expect(d.flows.items.length).toBeGreaterThan(0);
    expect(d.allFlows.length).toBe(3);
    // the graph reflects whatever is loaded
    const g = buildDependencyGraph(d);
    expect([...g.nodes.values()].some((n) => n.type === 'step')).toBe(true);
    expect([...g.nodes.values()].some((n) => n.type === 'process')).toBe(false);
  });
});
