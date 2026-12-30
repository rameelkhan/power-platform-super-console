import { describe, expect, it } from 'vitest';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';
import { FieldDependencyService, formUsage, viewUsage } from '../src/shared/services/automation/FieldDependencyService';
import { layoutGraph, pathIds } from '../src/shared/services/automation/GraphLayout';
import { buildDependencyGraph } from '../src/shared/services/automation/DependencyIntelligenceService';
import { summarizeFlow, type AutomationDiscovery } from '../src/shared/services/automation/AutomationDiscoveryService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { matchesQuery } from '../src/shared/utils/search';

const FORMXML = `<form><tabs><tab name="general"><labels><label description="General"/></labels><columns><column><sections><section name="s1"><labels><label description="Summary"/></labels><rows><row><cell><control id="adv_status" datafieldname="adv_status"/></cell></row></rows></section></sections></column></columns></tab></tabs><events><event name="onchange" attribute="adv_status"><Handlers><Handler functionName="x" libraryName="l"/></Handlers></event></events></form>`;
const FETCH = `<fetch><entity name="adv_approval"><attribute name="adv_status"/><filter><condition attribute="adv_status" operator="eq" value="1"/></filter><order attribute="adv_name"/></entity></fetch>`;
const LAYOUT = `<grid><row><cell name="adv_name"/><cell name="adv_status"/></row></grid>`;

const ok = <T,>(items: T[]) => ({ items });
const flow = summarizeFlow({ workflowid: 'F1', name: 'Filtered flow', statecode: 1, clientdata: JSON.stringify({ properties: { definition: { triggers: { t: { inputs: { parameters: { 'subscriptionRequest/entityname': 'adv_approval', 'subscriptionRequest/message': 3, 'subscriptionRequest/filteringattributes': 'adv_status' } } } }, actions: {} } } }) });
const flow2 = summarizeFlow({ workflowid: 'F2', name: 'Expr flow', statecode: 1, clientdata: JSON.stringify({ properties: { definition: { triggers: { t: { inputs: { parameters: { 'subscriptionRequest/entityname': 'adv_approval', 'subscriptionRequest/message': 1 } } } }, actions: { c: { inputs: "@{triggerOutputs()?['body/adv_status']}" } } } } }) });
const d = {
  entity: 'adv_approval', entityDisplay: 'Approval', primaryId: 'adv_approvalid', primaryName: 'adv_name', objectTypeCode: 1, entitySet: 'adv_approvals',
  steps: ok([{ id: 'S1', name: 'Status step', message: 'Update', stage: 'Post-operation', mode: 'Asynchronous', filteringAttributes: ['adv_status'], images: [{ id: 'i', name: 'Pre', type: 'PreImage', entityAlias: 'pre', attributes: 'adv_status,adv_name' }], pluginType: 'T', assembly: 'A' }, { id: 'S2', name: 'All fields', message: 'Update', stage: 'Pre-operation', mode: 'Synchronous', filteringAttributes: [], images: [], pluginType: 'T', assembly: 'A' }]),
  processes: ok([]), flows: ok([]), formLibraries: ok([]),
  formHandlers: ok([{ form: 'Main', formId: 'FM1', event: 'onchange', attribute: 'adv_status', functionName: 'App.status', library: 'lib.js', enabled: true, passExecutionContext: false, order: 1 }]),
  customApis: ok([]), relationships: ok([{ kind: 'N:1', schemaName: 'rel_status', relatedEntity: 'adv_state', attribute: 'adv_status' }]),
  coverageNotes: [], allFlows: [flow, flow2],
} as unknown as AutomationDiscovery;

describe('matchesQuery', () => {
  it('matches display and logical names, ignoring case, spaces and underscores', () => {
    expect(matchesQuery('first name', 'First Name', 'firstname')).toBe(true);
    expect(matchesQuery('adv_stat', 'Approval status', 'adv_status')).toBe(true);
    expect(matchesQuery('approval zzz', 'Approval status', 'adv_status')).toBe(false);
    expect(matchesQuery('status approval', 'Approval Status', 'adv_status')).toBe(true);
    expect(matchesQuery('', 'x')).toBe(true);
  });
});

describe('pure usage parsers', () => {
  it('finds where a form and a view use a column', () => {
    expect(formUsage(FORMXML, 'adv_status')).toEqual(['General › Summary', 'onchange event handler(s)']);
    expect(formUsage(FORMXML, 'adv_other')).toEqual([]);
    expect(viewUsage(FETCH, LAYOUT, 'adv_status')).toEqual(['selected', 'filter (eq)', 'column in grid']);
    expect(viewUsage(FETCH, LAYOUT, 'adv_name')).toEqual(['sorted by', 'column in grid']);
  });
});

describe('FieldDependencyService', () => {
  const transport = (failDeps = false) => new MockTransport((r) => {
    const url = decodeURIComponent(r.url);
    if (/EntityDefinitions\(LogicalName='adv_approval'\)\/Attributes/.test(url)) return json({ value: [{ MetadataId: 'AA01', LogicalName: 'adv_status', SchemaName: 'adv_Status', AttributeType: 'Picklist', DisplayName: { UserLocalizedLabel: { Label: 'Approval status' } } }, { MetadataId: 'AA02', LogicalName: 'adv_calc', SchemaName: 'adv_Calc', AttributeType: 'Integer' }] });
    if (url.includes('RetrieveDependentComponents')) return failDeps ? dvError(403, 'prvReadSolution missing') : json({ value: [{ dependentcomponenttype: 26, dependentcomponentobjectid: 'V1' }, { dependentcomponenttype: 29, dependentcomponentobjectid: 'W1' }, { dependentcomponenttype: 2, dependentcomponentobjectid: 'AA02' }] });
    if (url.includes('savedqueries?') && url.includes('savedqueryid eq')) return json({ value: [{ savedqueryid: 'V1', name: 'Active approvals' }] });
    if (url.includes('workflows?')) return json({ value: [{ workflowid: 'W1', name: 'Status rule', category: 2 }] });
    if (url.includes('systemforms?') && url.includes('formxml')) return json({ value: [{ formid: 'FM1', name: 'Main', type: 2, formxml: FORMXML }] });
    if (url.includes('savedqueries?') && url.includes('fetchxml')) return json({ value: [{ savedqueryid: 'V1', name: 'Active approvals', querytype: 0, fetchxml: FETCH, layoutxml: LAYOUT }, { savedqueryid: 'V2', name: 'Unrelated', querytype: 0, fetchxml: '<fetch><entity name="adv_approval"><attribute name="adv_name"/></entity></fetch>', layoutxml: '<grid/>' }] });
    return json({ value: [] });
  });

  it('collects confirmed and inferred usages across components', async () => {
    MetadataService.clearCache();
    const { result: r } = await FieldDependencyService.analyze(makeClient(makeEnv(), transport()), d, 'adv_status');
    const by = (kind: string) => r.rows.filter((x) => x.kind === kind);
    expect(r.displayName).toBe('Approval status');
    expect(by('form').map((x) => [x.name, x.confidence])).toEqual([['Main', 'confirmed']]);
    expect(by('view').some((x) => x.name === 'Active approvals' && /filter/.test(x.usage))).toBe(true);
    expect(by('view').some((x) => x.name === 'Unrelated')).toBe(false);
    expect(by('process')[0]).toMatchObject({ name: 'Status rule (Business rule)', confidence: 'confirmed' });
    expect(by('column')[0].name).toBe('adv_approval.adv_calc');
    expect(by('step').map((x) => x.name)).toEqual(['Status step']); // the no-filter step is not claimed
    expect(by('image')).toHaveLength(1);
    expect(by('handler')).toHaveLength(1);
    expect(by('relationship')[0].name).toBe('rel_status');
    expect(by('flow').map((x) => [x.name, x.confidence])).toEqual([['Expr flow', 'inferred'], ['Filtered flow', 'confirmed']]);
    expect(r.notes.join(' ')).toMatch(/1 such Update step/);
  });

  it('still returns the other sources when Dataverse dependency records are denied', async () => {
    MetadataService.clearCache();
    const { result: r } = await FieldDependencyService.analyze(makeClient(makeEnv(), transport(true)), d, 'adv_status');
    expect(r.sources[0]).toMatchObject({ ok: false });
    expect(r.sources[0].error).toMatch(/Access denied/);
    expect(r.rows.some((x) => x.kind === 'form')).toBe(true);
  });

  it('rejects an unknown column', async () => {
    MetadataService.clearCache();
    await expect(FieldDependencyService.analyze(makeClient(makeEnv(), transport()), d, 'nope')).rejects.toThrow(/not found/);
  });
});

describe('graph layout', () => {
  const g = buildDependencyGraph(d, {});
  it('places the table in column 0 and each hop one column right, and can filter by type', () => {
    const l = layoutGraph(g);
    expect(l.nodes.find((n) => n.id === g.root)!.depth).toBe(0);
    expect(l.nodes.every((n) => n.depth === 0 || l.edges.some((e) => e.to === n.id))).toBe(true);
    const onlyFlows = layoutGraph(g, { types: ['flow'] });
    expect(onlyFlows.nodes.every((n) => n.node.type === 'flow' || n.id === g.root)).toBe(true);
    expect(layoutGraph(g, { maxDepth: 1 }).nodes.every((n) => n.depth <= 1)).toBe(true);
  });
  it('traces the chain from the table to a node', () => {
    const step = [...g.nodes.values()].find((n) => n.type === 'step')!;
    expect(pathIds(g, step.id)[0]).toBe(g.root);
    expect(pathIds(g, step.id).at(-1)).toBe(step.id);
  });
});
