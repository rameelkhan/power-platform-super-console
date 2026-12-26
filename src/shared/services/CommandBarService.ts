import type { DataverseClient } from '../dataverse/DataverseClient';
import { odataString } from '../dataverse/DataverseClient';
import type { ODataCollection } from '../types/dataverse';
import { base64ToBytes } from '../utils/encoding';
import { normalizeGuid } from '../utils/guid';
import { readZippedXml } from './documents/OfficePackage';
import { MetadataService } from './MetadataService';

/**
 * Explains the command bar: every classic (ribbon) and modern button of a table, with the rules that decide whether it
 * shows. Rules PPSC can check itself are checked; a rule that runs JavaScript or Power Fx is named, never run.
 */
export type BarLocation = 'Form' | 'HomepageGrid' | 'SubGrid';
/** yes / no = checked; unknown = only the page can tell. */
export type Verdict = 'yes' | 'no' | 'unknown';
export interface RuleResult { id: string; kind: 'display' | 'enable'; text: string; verdict: Verdict; /** JavaScript or Power Fx decides. */ script?: boolean }
export interface BarButton {
  key: string; id: string; label: string; modern: boolean; group?: string; command?: string; action?: string;
  rules: RuleResult[]; verdict: Verdict;
  /** What the open page shows; undefined when that page has no such command bar. */
  live?: 'shown' | 'disabled' | 'missing';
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

type Judged = { text: string; verdict: Verdict; script?: boolean };
const and = (list: Verdict[]): Verdict => (list.includes('no') ? 'no' : list.includes('unknown') ? 'unknown' : 'yes');
const or = (list: Verdict[]): Verdict => (list.includes('yes') ? 'yes' : list.includes('unknown') ? 'unknown' : 'no');

/** One rule element: what it asks in plain words, and the answer where PPSC knows it. */
export function judgeRule(e: Element, f: RuleFacts): Judged {
  const type = attr(e, 'Type');
  const r = judge();
  if (attr(e, 'InvertResult')?.toLowerCase() !== 'true') return r;
  return { ...r, text: `Not: ${r.text}`, verdict: r.verdict === 'yes' ? 'no' : r.verdict === 'no' ? 'yes' : 'unknown' };

  function judge(): Judged {
    const table = (attr(e, 'EntityName') ?? f.table).toLowerCase().replace('{!entitylogicalname}', f.table);
    const known = (b: boolean): Verdict => (b ? 'yes' : 'no');
    switch (e.tagName) {
      case 'OrRule': {
        const groups = Array.from(e.children).filter((x) => x.tagName === 'Or').map((g) => Array.from(g.children).map((x) => judgeRule(x, f)));
        return { text: `One of: ${groups.map((g) => g.map((x) => x.text).join(' and ')).join('; or ')}`, verdict: or(groups.map((g) => and(g.map((x) => x.verdict)))), script: groups.flat().some((x) => x.script) };
      }
      case 'CustomRule': return { text: `JavaScript ${attr(e, 'FunctionName') ?? '?'} in ${(attr(e, 'Library') ?? '?').replace('$webresource:', '')} returns true`, verdict: 'unknown', script: true };
      case 'FormStateRule': {
        const now = f.location === 'Form' && f.formType ? FORM_STATE[f.formType] : undefined;
        return { text: `The form is in the state ${attr(e, 'State')}${now ? ` (now: ${now})` : ''}`, verdict: now ? known(now === attr(e, 'State')) : 'unknown' };
      }
      case 'SelectionCountRule': {
        const min = attr(e, 'Minimum'); const max = attr(e, 'Maximum');
        return { text: `Rows selected in the list: ${min && max ? (min === max ? `exactly ${min}` : `${min} to ${max}`) : min ? `at least ${min}` : `at most ${max ?? '?'}`}`, verdict: 'unknown' };
      }
      case 'EntityRule': {
        const place = attr(e, 'Context'); const selected = attr(e, 'AppliesTo') === 'SelectedEntity';
        const text = [attr(e, 'EntityName') && `The table is ${table}`, place && `the button is on the ${place === 'Form' ? 'form' : 'list'}`].filter(Boolean).join(' and ') || 'The table matches';
        const here = f.location === 'Form' ? 'Form' : 'HomePageGrid';
        if (selected || f.location === 'SubGrid') return { text: selected ? `${text} (the table in the list)` : text, verdict: 'unknown' };
        return { text, verdict: known((!attr(e, 'EntityName') || table === f.table) && (!place || place.toLowerCase() === here.toLowerCase())) };
      }
      case 'EntityPrivilegeRule': {
        const p = attr(e, 'PrivilegeType') ?? ''; const need = depthOf(attr(e, 'PrivilegeDepth')); const schema = f.schemaOf?.(table);
        const text = `You may ${p.toLowerCase()} ${table} (${DEPTH_NAME[need] ?? 'any'} level)`;
        if (!f.privileges || !schema || attr(e, 'AppliesTo') === 'SelectedEntity') return { text, verdict: 'unknown' };
        // Activity tables share the privileges of the activity table, so "not found" by this name alone proves nothing.
        const have = f.privileges.get(`prv${p}${schema}`.toLowerCase());
        return { text: `${text}${have ? `; you have ${DEPTH_NAME[have]} level` : ''}`, verdict: have === undefined ? (schema.toLowerCase() === 'activitypointer' || p === '' ? 'unknown' : hasAny(schema) ? 'no' : 'unknown') : known(have >= Math.max(1, need)) };
      }
      case 'RecordPrivilegeRule': {
        const p = attr(e, 'PrivilegeType') ?? '';
        const text = `You may ${p.toLowerCase()} this record`;
        if (!f.recordRights || attr(e, 'AppliesTo') === 'SelectedEntity') return { text, verdict: 'unknown' };
        return { text, verdict: known(f.recordRights.toLowerCase().includes(`${p.toLowerCase()}access`)) };
      }
      case 'MiscellaneousPrivilegeRule': {
        const p = attr(e, 'PrivilegeName') ?? '';
        return { text: `You have the privilege ${p}`, verdict: f.privileges ? known(f.privileges.has(`prv${p}`.toLowerCase()) || f.privileges.has(p.toLowerCase())) : 'unknown' };
      }
      case 'ValueRule': {
        const field = attr(e, 'Field') ?? ''; const want = attr(e, 'Value') ?? 'null'; const have = f.values?.[field];
        const text = `${field} is ${want}`;
        if (have === undefined) return { text: `${text} (the column must be on the form or in the list)`, verdict: 'unknown' };
        const now = have === null ? 'null' : String(have);
        const same = now.toLowerCase() === want.toLowerCase() || (typeof have === 'boolean' && (want === '1') === have && /^[01]$/.test(want));
        return { text: `${text} (now: ${now})`, verdict: known(same) };
      }
      case 'CrmClientTypeRule': return { text: `The app runs in ${type === 'Outlook' ? 'Outlook' : 'the browser'}`, verdict: known(type === 'Web') };
      case 'OutlookRenderTypeRule': return { text: `Shown in ${type === 'Outlook' ? 'Outlook' : 'the browser'}`, verdict: known(type === 'Web') };
      case 'CrmOutlookClientTypeRule': case 'CrmOutlookClientVersionRule': case 'OutlookVersionRule': case 'OutlookItemTrackingRule': case 'CrmOfflineAccessStateRule': return { text: 'The old Outlook client is used', verdict: 'no' };
      case 'SkuRule': return { text: `The product is ${attr(e, 'Sku') ?? '?'}`, verdict: known((attr(e, 'Sku') ?? '').toLowerCase() === 'online') };
      case 'CommandClientTypeRule': return { text: `The command bar is drawn as ${type ?? '?'}`, verdict: 'unknown' };
      case 'FormTypeRule': return { text: `The form type is ${type ?? '?'}`, verdict: 'unknown' };
      case 'EntityPropertyRule': return { text: `The table setting ${attr(e, 'PropertyName') ?? '?'} is ${attr(e, 'PropertyValue') ?? 'true'}`, verdict: 'unknown' };
      case 'OrganizationSettingRule': return { text: `The organization setting ${attr(e, 'Setting') ?? '?'} is on`, verdict: 'unknown' };
      case 'PageRule': return { text: `The page is ${attr(e, 'Address') ?? '?'}`, verdict: 'unknown' };
      default: return { text: `${e.tagName.replace(/Rule$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} rule`, verdict: 'unknown' };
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
      if (BUILT_IN[id]) return { id, kind, text: BUILT_IN[id], verdict: id.startsWith('Mscrm.Hide') ? 'no' : 'unknown' };
      if (!def || !def.children.length) return { id, kind, text: `${tidy(id)} (built into the platform)`, verdict: 'unknown' };
      const parts = Array.from(def.children).map((x) => judgeRule(x, f));
      return { id, kind, text: parts.map((p) => p.text).join(' and '), verdict: and(parts.map((p) => p.verdict)), ...(parts.some((p) => p.script) ? { script: true } : {}) };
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
  onclickeventtype?: number; onclickeventjavascriptfunctionname?: string; location?: number; context?: number; _appmoduleid_value?: string | null; _parentappactionid_value?: string | null;
}
const MODERN_AT: Record<BarLocation, number[]> = { Form: [0], HomepageGrid: [1], SubGrid: [2, 3] };

/** Modern commands (command designer) of a location. Pure. */
export function explainModern(list: AppAction[], location: BarLocation, appId?: string): BarButton[] {
  const names = new Map(list.map((a) => [a.appactionid, a.buttonlabeltext || a.name || '']));
  return list.filter((a) => MODERN_AT[location].includes(a.location ?? -1)).map((a) => {
    const rules: RuleResult[] = [];
    const add = (id: string, text: string, verdict: Verdict, script?: boolean) => rules.push({ id, kind: 'display', text, verdict, ...(script ? { script } : {}) });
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

/** Marks what the open page really shows. Without a matching command bar on the page nothing is marked. Pure. */
export function markLive(buttons: BarButton[], live: LiveBar | null, table: string, location: BarLocation): BarButton[] {
  const want = location === 'SubGrid' ? 'subgrid' : location === 'Form' ? 'form' : 'homepagegrid';
  const here = (live?.buttons ?? []).map((b) => ({ ...b, parts: b.id.toLowerCase().split('|') })).filter((b) => b.parts[0] === table && b.parts[2]?.startsWith(want));
  if (!here.length) return buttons;
  return buttons.map((b) => {
    const id = b.id.toLowerCase();
    const seen = here.find((h) => h.parts[h.parts.length - 1] === id || (b.modern && h.parts[h.parts.length - 1].includes(id)));
    return { ...b, ...(seen?.label && !b.modern ? { label: seen.label } : {}), live: seen?.shown ? (seen.disabled ? 'disabled' : 'shown') : 'missing' };
  });
}

/** One sentence that answers "why is it not there?". Pure. */
export function summarize(b: BarButton): string {
  const no = b.rules.filter((r) => r.verdict === 'no');
  if (b.live === 'shown') return 'On the command bar now.';
  if (b.live === 'disabled') return 'On the command bar, but greyed out.';
  if (no.length) return `Hidden because this is not the case: ${no[0].text}.${no.length > 1 ? ` ${no.length - 1} more below.` : ''}`;
  const script = b.rules.filter((r) => r.script);
  if (b.live === 'missing') return script.length ? `Not seen on the bar. Most likely ${script.length === 1 ? 'this check' : 'one of these checks'} says no: ${script.slice(0, 2).map((r) => r.text).join('; ')}. It can also be under “More commands”.` : 'Not seen on the bar. It can be under “More commands” (⋮), or a rule that PPSC cannot check hides it.';
  if (b.verdict === 'yes') return 'Every rule is met.';
  return script.length ? 'Depends on a script or formula.' : 'Depends on the page.';
}

export const CommandBarService = {
  async ribbonXml(client: DataverseClient, table: string, location: BarLocation): Promise<string> {
    const r = await client.get<{ CompressedEntityXml: string }>(`RetrieveEntityRibbon(EntityName=@e,RibbonLocationFilter=@f)?@e=${odataString(table)}&@f=Microsoft.Dynamics.CRM.RibbonLocationFilters'${location}'`);
    return readZippedXml(base64ToBytes(r.CompressedEntityXml));
  },
  async modern(client: DataverseClient, table: string): Promise<AppAction[]> {
    const select = 'appactionid,name,uniquename,buttonlabeltext,hidden,isdisabled,visibilitytype,visibilityformulafunctionname,onclickeventtype,onclickeventjavascriptfunctionname,location,context,_appmoduleid_value,_parentappactionid_value';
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
