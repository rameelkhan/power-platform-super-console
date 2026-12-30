import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { ODataCollection } from '../types/dataverse';
import { base64ToBytes } from '../utils/encoding';
import { normalizeGuid } from '../utils/guid';
import { readZippedXml } from './documents/OfficePackage';
import { MetadataService } from './MetadataService';
import { StorageKeys, StorageService } from '../storage/StorageService';

/**
 * Explains the command bar: every classic (ribbon) and modern button of a table, with the rules that decide whether it
 * shows. Rules PPSC can check itself are checked; a rule that runs JavaScript or Power Fx is named, never run.
 */
export type BarLocation = 'Form' | 'HomepageGrid' | 'SubGrid';
/** yes / no = checked; unknown = only the page can tell. */
export type Verdict = 'yes' | 'no' | 'unknown';
/** One thing a rule asks. `any`: alternatives, of which one is enough; each alternative is a list of checks that must all be met. */
export interface Check { title: string; detail?: string; verdict: Verdict; /** JavaScript or Power Fx decides. */ script?: boolean; any?: Check[][] }
/** `text` says all checks in one sentence, for search. */
export interface RuleResult { id: string; kind: 'display' | 'enable'; text: string; verdict: Verdict; script?: boolean; checks: Check[] }
export interface BarButton {
  key: string; id: string; label: string; modern: boolean; group?: string; command?: string; action?: string;
  rules: RuleResult[]; verdict: Verdict;
  /** What the open page shows; undefined when that page has no such command bar. */
  live?: 'shown' | 'disabled' | 'missing';
  /** Known from the page only: its rules have not been read. */
  pending?: boolean;
}
export interface LiveBar { buttons: { id: string; label: string; disabled: boolean; shown: boolean }[]; values: Record<string, string | number | boolean | null>; formType: number | null; entityName: string | null }
export interface RuleFacts {
  table: string; location: BarLocation; formType?: number | null; values?: LiveBar['values'];
  /** Privilege name (lower case) → depth 1–4. Undefined when it could not be read. */
  privileges?: Map<string, number>;
  /** Table logical name → schema name, for privilege names. */
  schemaOf?: (table: string) => string | undefined;
  /** Rights on the open record, e.g. "ReadAccess, WriteAccess". */
  recordRights?: string;
}

const DEPTH: Record<string, number> = { none: 0, basic: 1, user: 1, local: 2, businessunit: 2, deep: 3, parentchild: 3, global: 4, organization: 4 };
const depthOf = (v: unknown) => (typeof v === 'number' ? [1, 2, 3, 4][v] ?? 0 : DEPTH[String(v ?? '').toLowerCase()] ?? 0);
const DEPTH_NAME = ['none', 'user', 'business unit', 'parent and child business units', 'organization'];
const FORM_STATE: Record<number, string> = { 1: 'Create', 2: 'Existing', 3: 'ReadOnly', 4: 'Disabled', 6: 'BulkEdit' };
const attr = (e: Element, n: string) => e.getAttribute(n) ?? undefined;
const tidy = (id: string) => (id.split('.').filter((p) => p && !/^(Mscrm|Button|Command|Form|HomepageGrid|SubGrid)$/i.test(p) && !p.startsWith('{')).pop() ?? id).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();
const labelOf = (raw: string | undefined, id: string) => (raw && !raw.startsWith('$') ? raw : tidy(id));

const say = (c: Check): string => (c.any ? `One of: ${c.any.map((g) => g.map(say).join(' and ')).join('; or ')}` : c.title + (c.detail ? ` (${c.detail})` : ''));
const PRIVILEGE: Record<string, string> = { appendto: 'Append To' };
const privilegeName = (p: string) => PRIVILEGE[p.toLowerCase()] ?? p;
const and = (list: Verdict[]): Verdict => (list.includes('no') ? 'no' : list.includes('unknown') ? 'unknown' : 'yes');
const or = (list: Verdict[]): Verdict => (list.includes('yes') ? 'yes' : list.includes('unknown') ? 'unknown' : 'no');

/** One rule element: what it asks in plain words, and the answer where PPSC knows it. */
export function judgeRule(e: Element, f: RuleFacts): Check {
  const type = attr(e, 'Type');
  const r = judge();
  if (attr(e, 'InvertResult')?.toLowerCase() !== 'true') return r;
  return { title: `Not: ${r.any ? say(r) : r.title}`, ...(r.detail ? { detail: r.detail } : {}), ...(r.script ? { script: true } : {}), verdict: r.verdict === 'yes' ? 'no' : r.verdict === 'no' ? 'yes' : 'unknown' };

  function judge(): Check {
    const table = (attr(e, 'EntityName') ?? f.table).toLowerCase().replace('{!entitylogicalname}', f.table);
    const known = (b: boolean): Verdict => (b ? 'yes' : 'no');
    switch (e.tagName) {
      case 'OrRule': {
        const groups = Array.from(e.children).filter((x) => x.tagName === 'Or').map((g) => Array.from(g.children).map((x) => judgeRule(x, f)));
        const verdict = or(groups.map((g) => and(g.map((x) => x.verdict))));
        // "Create or Existing" reads better than two alternatives.
        const states = Array.from(e.querySelectorAll(':scope > Or > FormStateRule:only-child')).filter((x) => attr(x, 'InvertResult')?.toLowerCase() !== 'true');
        if (states.length && states.length === groups.length) return { title: `Form state is ${states.map((x) => attr(x, 'State')).join(' or ')}`, detail: groups[0][0].detail, verdict };
        if (groups.length === 1 && groups[0].length === 1) return groups[0][0];
        return { title: 'Any one of these', verdict, any: groups, ...(groups.flat().some((x) => x.script) ? { script: true } : {}) };
      }
      case 'CustomRule': return { title: `JavaScript ${attr(e, 'FunctionName') ?? '?'} in ${(attr(e, 'Library') ?? '?').replace('$webresource:', '')} returns true`, verdict: 'unknown', script: true };
      case 'FormStateRule': {
        const now = f.location === 'Form' && f.formType ? FORM_STATE[f.formType] : undefined;
        return { title: `Form state is ${attr(e, 'State')}`, ...(now ? { detail: `now: ${now}` } : {}), verdict: now ? known(now === attr(e, 'State')) : 'unknown' };
      }
      case 'SelectionCountRule': {
        const min = attr(e, 'Minimum'); const max = attr(e, 'Maximum');
        return { title: `Rows selected in the list: ${min && max ? (min === max ? `exactly ${min}` : `${min} to ${max}`) : min ? `at least ${min}` : `at most ${max ?? '?'}`}`, verdict: 'unknown' };
      }
      case 'EntityRule': {
        const place = attr(e, 'Context'); const selected = attr(e, 'AppliesTo') === 'SelectedEntity';
        const text = [attr(e, 'EntityName') && `The table is ${table}`, place && `the button is on the ${place === 'Form' ? 'form' : 'list'}`].filter(Boolean).join(' and ') || 'The table matches';
        const here = f.location === 'Form' ? 'Form' : 'HomePageGrid';
        if (selected || f.location === 'SubGrid') return { title: text, ...(selected ? { detail: 'the table in the list' } : {}), verdict: 'unknown' };
        return { title: text, verdict: known((!attr(e, 'EntityName') || table === f.table) && (!place || place.toLowerCase() === here.toLowerCase())) };
      }
      case 'EntityPrivilegeRule': {
        const p = attr(e, 'PrivilegeType') ?? ''; const need = depthOf(attr(e, 'PrivilegeDepth')); const schema = f.schemaOf?.(table);
        const text = `${privilegeName(p)} privilege on ${table}`; const needs = `needs ${DEPTH_NAME[Math.max(1, need)]} level`;
        if (!f.privileges || !schema || attr(e, 'AppliesTo') === 'SelectedEntity') return { title: text, detail: needs, verdict: 'unknown' };
        // Activity tables share the privileges of the activity table, so "not found" by this name alone proves nothing.
        const have = f.privileges.get(`prv${p}${schema}`.toLowerCase());
        const verdict = have === undefined ? (schema.toLowerCase() === 'activitypointer' || p === '' ? 'unknown' : hasAny(schema) ? 'no' : 'unknown') : known(have >= Math.max(1, need));
        return { title: text, detail: verdict === 'unknown' ? needs : verdict === 'yes' ? `you have ${DEPTH_NAME[have!]} level` : `${needs}, you have ${have ? `${DEPTH_NAME[have]} level` : 'none'}`, verdict };
      }
      case 'RecordPrivilegeRule': {
        const p = attr(e, 'PrivilegeType') ?? '';
        const text = `${privilegeName(p)} right on this record`;
        if (!f.recordRights || attr(e, 'AppliesTo') === 'SelectedEntity') return { title: text, verdict: 'unknown' };
        return { title: text, verdict: known(f.recordRights.toLowerCase().includes(`${p.toLowerCase()}access`)) };
      }
      case 'MiscellaneousPrivilegeRule': {
        const p = attr(e, 'PrivilegeName') ?? '';
        return { title: `Privilege ${p}`, verdict: f.privileges ? known(f.privileges.has(`prv${p}`.toLowerCase()) || f.privileges.has(p.toLowerCase())) : 'unknown' };
      }
      case 'ValueRule': {
        const field = attr(e, 'Field') ?? ''; const want = attr(e, 'Value') ?? 'null'; const have = f.values?.[field];
        const text = `${field} is ${want}`;
        if (have === undefined) return { title: text, detail: 'the column must be on the form or in the list', verdict: 'unknown' };
        const now = have === null ? 'null' : String(have);
        const same = now.toLowerCase() === want.toLowerCase() || (typeof have === 'boolean' && (want === '1') === have && /^[01]$/.test(want));
        return { title: text, detail: `now: ${now === '' ? 'empty text' : now}`, verdict: known(same) };
      }
      case 'CrmClientTypeRule': return { title: `The app runs in ${type === 'Outlook' ? 'Outlook' : 'the browser'}`, verdict: known(type === 'Web') };
      case 'OutlookRenderTypeRule': return { title: `Shown in ${type === 'Outlook' ? 'Outlook' : 'the browser'}`, verdict: known(type === 'Web') };
      case 'CrmOutlookClientTypeRule': case 'CrmOutlookClientVersionRule': case 'OutlookVersionRule': case 'OutlookItemTrackingRule': case 'CrmOfflineAccessStateRule': return { title: 'The old Outlook client is used', verdict: 'no' };
      case 'SkuRule': return { title: `The product is ${attr(e, 'Sku') ?? '?'}`, verdict: known((attr(e, 'Sku') ?? '').toLowerCase() === 'online') };
      case 'CommandClientTypeRule': return { title: `The command bar is drawn as ${type ?? '?'}`, verdict: 'unknown' };
      case 'FormTypeRule': return { title: `The form type is ${type ?? '?'}`, verdict: 'unknown' };
      case 'EntityPropertyRule': return { title: `The table setting ${attr(e, 'PropertyName') ?? '?'} is ${attr(e, 'PropertyValue') ?? 'true'}`, verdict: 'unknown' };
      case 'OrganizationSettingRule': return { title: `The organization setting ${attr(e, 'Setting') ?? '?'} is on`, verdict: 'unknown' };
      case 'PageRule': return { title: `The page is ${attr(e, 'Address') ?? '?'}`, verdict: 'unknown' };
      default: return { title: `${e.tagName.replace(/Rule$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} rule`, verdict: 'unknown' };
    }
  }
  function hasAny(schema: string) { return ['read', 'write', 'create', 'delete'].some((p) => f.privileges!.has(`prv${p}${schema}`.toLowerCase())); }
}

/** The platform's own rules that have no definition to read. */
const BUILT_IN: Record<string, string> = {
  'Mscrm.ShowOnGrid': 'Shown on the main list only, not as a quick action', 'Mscrm.ShowOnQuickAction': 'Shown as a quick action only', 'Mscrm.ShowOnGridAndQuickAction': 'Shown on the main list and as a quick action',
  'Mscrm.HideOnModern': 'Never shown in today’s command bar', 'Mscrm.HideOnCommandBar': 'Never shown in today’s command bar',
};
const CONTROLS = new Set(['Button', 'SplitButton', 'FlyoutAnchor', 'ToggleButton']);

const parse = (xml: string) => {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('The ribbon definition could not be read.');
  return doc;
};
const byId = (doc: Document, parent: string, tag: string) => new Map(Array.from(doc.querySelectorAll(`RuleDefinitions > ${parent} > ${tag}`)).map((e) => [attr(e, 'Id') ?? '', e]));

/** Columns that value rules compare, so the page is asked for those only. */
export function valueColumns(xml: string): string[] {
  return [...new Set(Array.from(parse(xml).querySelectorAll('ValueRule')).map((e) => attr(e, 'Field') ?? '').filter(Boolean))].slice(0, 100);
}

const single = (id: string, kind: RuleResult['kind'], c: Check): RuleResult => ({ id, kind, text: say(c), verdict: c.verdict, checks: [c], ...(c.script ? { script: true } : {}) });

/** Classic buttons of a ribbon definition with their rules judged. Pure. */
export function explainRibbon(xml: string, f: RuleFacts): BarButton[] {
  const doc = parse(xml);
  const display = byId(doc, 'DisplayRules', 'DisplayRule');
  const enable = byId(doc, 'EnableRules', 'EnableRule');
  const commands = new Map(Array.from(doc.querySelectorAll('CommandDefinitions > CommandDefinition')).map((e) => [attr(e, 'Id') ?? '', e]));
  const rulesOf = (command: Element, kind: 'display' | 'enable'): RuleResult[] => {
    const [wrap, tag, defs] = kind === 'display' ? ['DisplayRules', 'DisplayRule', display] as const : ['EnableRules', 'EnableRule', enable] as const;
    return Array.from(command.querySelectorAll(`:scope > ${wrap} > ${tag}`)).map((ref) => {
      const id = attr(ref, 'Id') ?? '';
      const def = defs.get(id) ?? (ref.children.length ? ref : undefined);
      if (BUILT_IN[id]) return single(id, kind, { title: BUILT_IN[id], verdict: id.startsWith('Mscrm.Hide') ? 'no' : 'unknown' });
      if (!def || !def.children.length) return single(id, kind, { title: tidy(id), detail: 'built into the platform', verdict: 'unknown' });
      const parts = Array.from(def.children).map((x) => judgeRule(x, f));
      return { id, kind, checks: parts, text: parts.map(say).join(' and '), verdict: and(parts.map((p) => p.verdict)), ...(parts.some((p) => p.script) ? { script: true } : {}) };
    });
  };
  const out = new Map<string, BarButton>();
  for (const e of Array.from(doc.querySelectorAll('UI *'))) {
    if (!CONTROLS.has(e.tagName)) continue;
    const id = attr(e, 'Id') ?? '';
    const commandId = attr(e, 'Command');
    if (!id || out.has(id)) continue;
    const command = commandId ? commands.get(commandId) : undefined;
    const rules = command ? [...rulesOf(command, 'display'), ...rulesOf(command, 'enable')] : [];
    const js = command?.querySelector(':scope > Actions > JavaScriptFunction');
    const url = command?.querySelector(':scope > Actions > Url');
    const menu = e.parentElement?.closest('FlyoutAnchor, SplitButton');
    out.set(id, {
      key: id, id, label: labelOf(attr(e, 'LabelText') ?? attr(e, 'Alt'), id), modern: false, command: commandId, rules, verdict: and(rules.map((r) => r.verdict)),
      ...(menu ? { group: labelOf(attr(menu, 'LabelText'), attr(menu, 'Id') ?? '') } : {}),
      ...(js ? { action: `${attr(js, 'FunctionName')} in ${(attr(js, 'Library') ?? '').replace('$webresource:', '')}` } : url ? { action: `Opens ${attr(url, 'Address')}` } : {}),
    });
  }
  return [...out.values()];
}

export interface AppAction {
  appactionid: string; name?: string; uniquename?: string; buttonlabeltext?: string; hidden?: boolean; isdisabled?: boolean; visibilitytype?: number; visibilityformulafunctionname?: string;
  onclickeventtype?: number; onclickeventjavascriptfunctionname?: string; onclickeventjavascriptparameters?: string; _onclickeventjavascriptwebresourceid_value?: string | null; location?: number; context?: number; _appmoduleid_value?: string | null; _parentappactionid_value?: string | null;
}
const MODERN_AT: Record<BarLocation, number[]> = { Form: [0], HomepageGrid: [1], SubGrid: [2, 3] };

/** Modern commands (command designer) of a location. Pure. */
export function explainModern(list: AppAction[], location: BarLocation, appId?: string): BarButton[] {
  const names = new Map(list.map((a) => [a.appactionid, a.buttonlabeltext || a.name || '']));
  return list.filter((a) => MODERN_AT[location].includes(a.location ?? -1)).map((a) => {
    const rules: RuleResult[] = [];
    const add = (id: string, text: string, verdict: Verdict, script?: boolean) => rules.push(single(id, 'display', { title: text, verdict, ...(script ? { script } : {}) }));
    add('hidden', a.hidden ? 'The command is set to Hide in the command designer' : 'The command is set to Show in the command designer', a.hidden ? 'no' : 'yes');
    if (a.isdisabled) add('isdisabled', 'The modern version is switched off, so the classic button is used instead', 'no');
    if (a._appmoduleid_value) {
      const same = appId ? normalizeGuid(a._appmoduleid_value) === normalizeGuid(appId) : undefined;
      add('app', same === false ? 'It belongs to another app' : 'It belongs to one app only', same === undefined ? 'unknown' : same ? 'yes' : 'no');
    }
    if (a.visibilitytype === 1) add('formula', `Its Power Fx visibility formula returns true${a.visibilityformulafunctionname ? ` (${a.visibilityformulafunctionname})` : ''}`, 'unknown', true);
    if (a.visibilitytype === 2) add('classic', 'Its classic rules allow it; open it in the command designer to see them', 'unknown');
    const parent = a._parentappactionid_value ? names.get(a._parentappactionid_value) : undefined;
    return {
      key: a.appactionid, id: a.uniquename || a.name || a.appactionid, label: a.buttonlabeltext || a.name || a.uniquename || 'Command', modern: true, rules, verdict: and(rules.map((r) => r.verdict)),
      ...(parent ? { group: parent } : {}),
      ...(a.onclickeventtype === 2 ? { action: a.onclickeventjavascriptfunctionname } : a.onclickeventtype === 1 ? { action: 'Power Fx formula' } : {}),
    };
  });
}

/** Buttons of the open page that belong to this table and location. */
function onBar(live: LiveBar | null, table: string, location: BarLocation) {
  const want = location === 'SubGrid' ? 'subgrid' : location === 'Form' ? 'form' : 'homepagegrid';
  return (live?.buttons ?? []).map((b) => ({ ...b, parts: b.id.toLowerCase().split('|') })).filter((b) => b.parts[0] === table && b.parts[2]?.startsWith(want));
}
const matches = (last: string, b: BarButton) => last === b.id.toLowerCase() || (b.modern && last.includes(b.id.toLowerCase()));

/** What the page shows, for as long as the classic rules are not there: no waiting for Dataverse. Pure. */
export function fromPage(live: LiveBar | null, table: string, location: BarLocation, known: BarButton[]): BarButton[] {
  const out = new Map<string, BarButton>();
  for (const b of onBar(live, table, location)) {
    const last = b.parts[b.parts.length - 1];
    if (out.has(last) || known.some((k) => matches(last, k))) continue;
    const id = b.id.split('|').pop() ?? b.id;
    out.set(last, { key: `page:${last}`, id, label: b.label || tidy(id), modern: false, rules: [], verdict: 'unknown', pending: true, live: b.shown ? (b.disabled ? 'disabled' : 'shown') : 'missing' });
  }
  return [...out.values()];
}

/** Marks what the open page really shows. Without a matching command bar on the page nothing is marked. Pure. */
export function markLive(buttons: BarButton[], live: LiveBar | null, table: string, location: BarLocation): BarButton[] {
  const here = onBar(live, table, location);
  if (!here.length) return buttons;
  return buttons.map((b) => {
    const seen = here.find((h) => matches(h.parts[h.parts.length - 1], b));
    return { ...b, ...(seen?.label && !b.modern ? { label: seen.label } : {}), live: seen?.shown ? (seen.disabled ? 'disabled' : 'shown') : 'missing' };
  });
}

/** The checks of a button, each once, by answer. Alternatives count as one check. Pure. */
export function checksOf(b: BarButton): Record<Verdict, Check[]> {
  const out: Record<Verdict, Check[]> = { no: [], unknown: [], yes: [] };
  const seen = new Set<string>();
  for (const c of b.rules.flatMap((r) => r.checks)) {
    const key = say(c);
    if (seen.has(key)) continue;
    seen.add(key);
    out[c.verdict].push(c);
  }
  return out;
}

/** One sentence that answers "why is it not there?". Pure. */
export function summarize(b: BarButton): string {
  const { no } = checksOf(b);
  if (b.live === 'shown') return 'On the command bar now.';
  if (b.live === 'disabled') return 'On the command bar, but greyed out.';
  if (no.length) return `Hidden because ${no[0].any ? `none of ${no[0].any.length} alternatives is met` : `this is not met: ${say(no[0])}`}.${no.length > 1 ? ` ${no.length - 1} more inside.` : ''}`;
  if (b.pending) return 'Not seen on the bar. Its rules have not been read yet.';
  const script = b.rules.filter((r) => r.script);
  if (b.live === 'missing') return script.length ? `Not seen on the bar. Most likely ${script.length === 1 ? 'this check' : 'one of these checks'} says no: ${script.slice(0, 2).map((r) => r.text).join('; ')}. It can also be under “More commands”.` : 'Not seen on the bar. It can be under “More commands” (⋮), or a rule that PPSC cannot check hides it.';
  if (b.verdict === 'yes') return 'Every rule is met.';
  return script.length ? 'Depends on a script or formula.' : 'Depends on the page.';
}

/** Dataverse assembles the whole ribbon of a table for this request, so it gets far more time than an ordinary read. */
export const RIBBON_TIMEOUT_MS = 180_000;
const RIBBON_KEEP_MS = 60 * 60_000;
const RIBBON_KEEP = 8;
interface KeptRibbon { key: string; at: number; zip: string }
const reading = new Map<string, Promise<KeptRibbon>>();

export const CommandBarService = {
  /**
   * The classic definition. Kept (compressed) in the browser's memory for an hour, for the side panel and the console alike.
   * A read that is still running is shared, so closing and reopening the tool does not start it again.
   */
  async ribbonXml(client: DataverseClient, table: string, location: BarLocation | 'All', fresh = false): Promise<{ xml: string; at: number }> {
    const key = `${client.env.id}|${table}|${location}`;
    const kept = fresh ? undefined : (await StorageService.get<KeptRibbon[]>(StorageKeys.ribbons, [], 'session')).find((r) => r.key === key && Date.now() - r.at < RIBBON_KEEP_MS);
    let job = kept ? Promise.resolve(kept) : reading.get(key);
    if (!job) {
      job = client.get<{ CompressedEntityXml: string }>(`RetrieveEntityRibbon(EntityName=@e,RibbonLocationFilter=@f)?@e=${odataString(table)}&@f=Microsoft.Dynamics.CRM.RibbonLocationFilters'${location}'`, { timeoutMs: RIBBON_TIMEOUT_MS })
        .then(async (r) => {
          const entry: KeptRibbon = { key, at: Date.now(), zip: r.CompressedEntityXml };
          // Keeping it is a convenience: a full store must not lose the answer.
          await StorageService.update<KeptRibbon[]>(StorageKeys.ribbons, [], (l) => [entry, ...l.filter((x) => x.key !== key)].slice(0, RIBBON_KEEP), 'session').catch(() => undefined);
          return entry;
        }).finally(() => reading.delete(key));
      reading.set(key, job);
    }
    const { zip, at } = await job;
    return { xml: await readZippedXml(base64ToBytes(zip)), at };
  },
  async modern(client: DataverseClient, table: string): Promise<AppAction[]> {
    const select = 'appactionid,name,uniquename,buttonlabeltext,hidden,isdisabled,visibilitytype,visibilityformulafunctionname,onclickeventtype,onclickeventjavascriptfunctionname,onclickeventjavascriptparameters,_onclickeventjavascriptwebresourceid_value,location,context,_appmoduleid_value,_parentappactionid_value';
    return (await client.get<ODataCollection<AppAction>>(`appactions?$select=${select}&$filter=statecode eq 0 and (context eq 0 or contextvalue eq ${odataString(table)})&$orderby=sequence`)).value;
  },
  /** What the rules ask about the user. Each part may fail; the rules that need it are then "not certain". */
  async userFacts(client: DataverseClient, table: string, userId: string | undefined, recordId?: string): Promise<Pick<RuleFacts, 'privileges' | 'schemaOf' | 'recordRights'>> {
    const tables = await MetadataService.listEntities(client).catch(() => []);
    const schemaOf = (t: string) => tables.find((x) => x.LogicalName === t)?.SchemaName;
    if (!userId) return { schemaOf };
    const uid = normalizeGuid(userId);
    const set = tables.find((x) => x.LogicalName === table)?.EntitySetName;
    const [privileges, recordRights] = await Promise.all([
      client.get<{ RolePrivileges?: { PrivilegeId: string; PrivilegeName?: string; Depth: unknown }[] }>(`systemusers(${uid})/Microsoft.Dynamics.CRM.RetrieveUserPrivileges()`, { identity: 'authenticated' })
        .then((r) => (r.RolePrivileges?.some((p) => p.PrivilegeName) ? new Map(r.RolePrivileges.map((p) => [String(p.PrivilegeName ?? p.PrivilegeId).toLowerCase(), depthOf(p.Depth)])) : undefined)).catch(() => undefined),
      recordId && set ? client.get<{ AccessRights: string }>(`systemusers(${uid})/Microsoft.Dynamics.CRM.RetrievePrincipalAccess(Target=@t)?@t=${encodeURIComponent(JSON.stringify({ '@odata.id': `${set}(${normalizeGuid(recordId)})` }))}`, { identity: 'authenticated' }).then((r) => r.AccessRights).catch(() => undefined) : undefined,
    ]);
    return { privileges, schemaOf, recordRights };
  },
};
