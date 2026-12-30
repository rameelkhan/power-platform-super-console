/** Add, change, reorder and remove the options of global choices and of a column's own choice, in every enabled language. */
import type { DataverseClient } from '../dataverse/DataverseClient';
import { describeError } from '../dataverse/errors';
import type { DataverseUpdateExecutionOptions, ODataCollection } from '../types/dataverse';
import { languageName } from '../utils/format';
import { ChoiceService, type ChoiceOption, type ChoiceSet } from './ChoiceService';
import { MetadataService } from './MetadataService';

export type Texts = Record<number, string>;

/** One option as it is being edited. */
export interface OptionDraft {
  id: string;
  isNew: boolean;
  /** The value the option has in Dataverse; not set for a new option. */
  from?: number;
  /** The value as typed. Empty means, for a new option: use the suggested value. */
  value: string;
  labels: Texts;
  descriptions: Texts;
  color: string;
  state?: number;
  removed?: boolean;
}

export type ChoiceChange =
  | { type: 'add'; value: number; title: string; labels: Texts; descriptions: Texts; color: string; state?: number }
  | { type: 'update'; value: number; title: string; labels: Texts; descriptions: Texts; color?: string; /** False when a text was cleared: the complete set of texts is sent then. */ merge: boolean; details: string[] }
  | { type: 'renumber'; value: number; to: number; title: string; labels: Texts; descriptions: Texts; color: string; state?: number; externalValue?: string; hidden?: boolean; details: string[] }
  | { type: 'remove'; value: number; title: string }
  | { type: 'order'; values: number[]; title: string };

export interface ChangeResult { change: ChoiceChange; ok: boolean; message?: string }
export interface ChoiceColumnRef { table: string; column: string; multi: boolean; entitySet: string; idColumn: string }
export interface UsageCount { value: number; column: string; count?: number; more?: boolean; error?: string }
export interface ChoiceSolution { uniqueName: string; friendlyName: string; valuePrefix?: number }

const MAX_VALUE = 2_147_483_647;
const HEX = /^#[0-9a-f]{6}$/i;
const COUNT_LIMIT = 5000;
/** Records changed at the same time, and failures after which the rest is not tried. */
const PARALLEL = 4;
const MAX_ERRORS = 20;
const usesValue = (col: ChoiceColumnRef, value: number) => (col.multi ? `Microsoft.Dynamics.CRM.ContainValues(PropertyName='${col.column}',PropertyValues=['${value}'])` : `${col.column} eq ${value}`);

/** What Dataverse allows for this kind of choice. */
export function choiceAbilities(c: Pick<ChoiceSet, 'kind' | 'twoOptions'>): { list: boolean; color: boolean } {
  return { list: c.kind !== 'State' && c.kind !== 'Boolean' && !c.twoOptions, color: c.kind !== 'State' };
}

export function draftsOf(c: ChoiceSet): OptionDraft[] {
  return c.options.map((o) => ({ id: `v${o.value}`, isNew: false, from: o.value, value: String(o.value), labels: { ...o.labels }, descriptions: { ...o.descriptions }, color: o.color ?? '', state: o.state ?? undefined }));
}

/** Free value for the next new option: in the range of the solution's publisher, otherwise after the highest value. */
export function suggestValue(used: number[], valuePrefix?: number): number {
  const taken = new Set(used);
  const from = valuePrefix ? valuePrefix * 10_000 : 100_000_000;
  const inRange = valuePrefix ? used.filter((v) => v >= from && v < from + 10_000) : used;
  let next = inRange.length ? Math.max(...inRange) + 1 : from;
  if (next > MAX_VALUE || (valuePrefix && next >= from + 10_000)) next = from;
  while (taken.has(next)) next++;
  return next;
}

/** The value every new row gets, by row id. Values of removed options are not used again. */
export function newValues(c: ChoiceSet, rows: OptionDraft[], valuePrefix?: number): Map<string, number> {
  const added = rows.filter((r) => r.isNew && !r.removed);
  const used = [...c.options.map((o) => o.value), ...rows.filter((r) => !r.removed && (r.isNew || r.value.trim() !== String(r.from))).filter((r) => /^\d+$/.test(r.value.trim())).map((r) => Number(r.value))];
  const out = new Map<string, number>();
  for (const r of added) {
    const v = r.value.trim() ? Number(r.value) : suggestValue(used, valuePrefix);
    if (!r.value.trim()) used.push(v);
    out.set(r.id, v);
  }
  return out;
}

const clean = (t: Texts): Texts => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)) as Texts;
/** Languages whose text is not the same any more. */
const changedLanguages = (before: Texts, after: Texts) => [...new Set([...Object.keys(before), ...Object.keys(after)])].map(Number).filter((l) => (before[l] ?? '') !== (after[l] ?? ''));
const pick = (t: Texts, langs: number[]): Texts => Object.fromEntries(langs.filter((l) => t[l]).map((l) => [l, t[l]]));
const sameList = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

type Renumber = Extract<ChoiceChange, { type: 'renumber' }>;
export interface RenumberStep { change: Renumber; from: number; to: number; /** Only makes room, because options exchange their values. */ temporary: boolean }

/**
 * Value changes in the order in which they are safe: an option takes a value only after the option that had it has left.
 * The steps of one round do not depend on each other. Options that exchange values need one temporary value.
 */
export function scheduleRenumbers(renumbers: Renumber[], current: number[]): RenumberStep[][] {
  const occupied = new Set(current);
  const rounds: RenumberStep[][] = [];
  let waiting = renumbers.map((change) => ({ change, from: change.value }));
  while (waiting.length) {
    let round: RenumberStep[] = waiting.filter((w) => !occupied.has(w.change.to)).map((w) => ({ ...w, to: w.change.to, temporary: false }));
    if (!round.length) {
      const w = waiting.find((x) => x.from === x.change.value && waiting.some((y) => y.change.to === x.from));
      if (!w) throw new Error('Two options cannot have the same value.');
      const to = suggestValue([...occupied, ...renumbers.map((r) => r.to)]);
      round = [{ ...w, to, temporary: true }];
      waiting = waiting.map((x) => (x === w ? { ...x, from: to } : x));
    } else waiting = waiting.filter((w) => !round.some((r) => r.change === w.change));
    for (const r of round) { occupied.add(r.to); occupied.delete(r.from); }
    rounds.push(round);
  }
  return rounds;
}

/** Compare the edited rows with the choice as it was read. Nothing may be saved while there are problems. */
export function planChanges(c: ChoiceSet, rows: OptionDraft[], baseLanguage: number, valuePrefix?: number): { changes: ChoiceChange[]; problems: string[] } {
  const problems: string[] = [];
  const renumbers: Renumber[] = [], adds: ChoiceChange[] = [], updates: ChoiceChange[] = [], removals: ChoiceChange[] = [];
  const before = new Map(c.options.map((o) => [o.value, o]));
  const values = newValues(c, rows, valuePrefix);
  // What counts is the result: a value is free when the option that has it now gets another one in the same save.
  const finals = rows.filter((r) => !r.removed).map((r) => (r.isNew ? values.get(r.id) : Number(r.value)));
  const leaving = new Set(rows.filter((r) => r.removed && !r.isNew).map((r) => r.from));
  const order: number[] = [];
  for (const r of rows) {
    const labels = clean(r.labels), descriptions = clean(r.descriptions), color = r.color.trim();
    const old = r.isNew ? undefined : before.get(r.from!);
    const value = r.isNew ? values.get(r.id) : Number(r.value);
    const title = labels[baseLanguage] || Object.values(labels)[0] || old?.label || `Option ${value ?? ''}`.trim();
    if (r.removed) {
      if (!r.isNew) removals.push({ type: 'remove', value: r.from!, title: old?.label || String(r.from) });
      continue;
    }
    const texts = old ? { label: changedLanguages(clean(old.labels), labels), description: changedLanguages(clean(old.descriptions ?? {}), descriptions) } : undefined;
    const recolor = !!old && color.toLowerCase() !== (old.color ?? '').toLowerCase();
    const renumbered = !r.isNew && r.value.trim() !== String(r.from);
    order.push(value!);
    if (!r.isNew && !renumbered && !texts?.label.length && !texts?.description.length && !recolor) continue;
    if (!labels[baseLanguage]) problems.push(`${title}: enter the label in the base language, ${languageName(baseLanguage)}.`);
    if (color && !HEX.test(color)) problems.push(`${title}: the colour must look like #1F6FEB.`);
    if (r.isNew || renumbered) {
      if ((renumbered && !r.value.trim()) || !Number.isInteger(value) || (r.value.trim() && !/^\d+$/.test(r.value.trim())) || value! > MAX_VALUE) problems.push(`${title}: the value must be a whole number from 0 to ${MAX_VALUE.toLocaleString('en-US')}.`);
      else if (finals.filter((v) => v === value).length > 1) problems.push(`${title}: the value ${value} is already used in this choice.`);
      // Records left with the removed option would silently show the label of this one.
      else if (leaving.has(value)) problems.push(`${title}: the value ${value} belongs to an option you are removing. Save the removal first, then use the value.`);
    }
    if (r.isNew) {
      if (c.kind === 'Status' && r.state === undefined) problems.push(`${title}: choose the status this status reason belongs to.`);
      adds.push({ type: 'add', value: value!, title, labels, descriptions, color, state: r.state });
      continue;
    }
    const details = [
      ...texts!.label.map((l) => `${languageName(l)} label: “${old!.labels[l] ?? ''}” → “${labels[l] ?? ''}”`),
      ...texts!.description.map((l) => `${languageName(l)} description: “${old!.descriptions?.[l] ?? ''}” → “${descriptions[l] ?? ''}”`),
      ...(recolor ? [`Colour: ${old!.color || 'none'} → ${color || 'none'}`] : []),
    ];
    if (renumbered) {
      renumbers.push({ type: 'renumber', value: r.from!, to: value!, title, labels, descriptions, color, state: r.state, externalValue: old!.externalValue, hidden: old!.hidden, details });
      continue;
    }
    const cleared = [...texts!.label.filter((l) => !labels[l]), ...texts!.description.filter((l) => !descriptions[l])].length > 0;
    updates.push({
      type: 'update', value: value!, title, merge: !cleared, ...(recolor ? { color } : {}),
      labels: cleared ? labels : pick(labels, texts!.label), descriptions: cleared ? descriptions : pick(descriptions, texts!.description), details,
    });
  }
  if (choiceAbilities(c).list && !order.length) problems.push('A choice needs at least one option.');
  if (c.kind === 'Status') {
    for (const s of new Set(c.options.map((o) => o.state))) {
      if (!rows.some((r) => !r.removed && r.state === s)) problems.push(`Status ${s} needs at least one status reason.`);
    }
  }
  // Dataverse puts new options at the end, so an order request is only needed for another position.
  const gone = new Set([...removals, ...renumbers].map((r) => (r as { value: number }).value));
  const natural = [...c.options.map((o) => o.value).filter((v) => !gone.has(v)), ...(problems.length ? [] : scheduleRenumbers(renumbers, c.options.map((o) => o.value)).flat().filter((s) => !s.temporary).map((s) => s.to)), ...adds.map((a) => (a as { value: number }).value)];
  const orders: ChoiceChange[] = sameList(natural, order) ? [] : [{ type: 'order', values: order, title: 'Order of the options' }];
  return { changes: [...renumbers, ...adds, ...updates, ...removals, ...orders], problems };
}

const toLabel = (t: Texts) => ({ LocalizedLabels: Object.entries(t).map(([code, text]) => ({ Label: text, LanguageCode: Number(code) })) });
const has = (t: Texts) => Object.keys(t).length > 0;

/** Why the choice, read again after publishing, does not show the change. */
function notKept(change: ChoiceChange, now: ChoiceSet, reused: Set<number>): string | undefined {
  if (change.type === 'order') return sameList(change.values, now.options.map((o) => o.value)) ? undefined : 'Dataverse accepted the order but reports another one.';
  if (change.type === 'renumber' && !reused.has(change.value) && now.options.some((x) => x.value === change.value)) return 'Dataverse accepted the removal of the old value but still reports it.';
  const target = change.type === 'renumber' ? change.to : change.value;
  const o = now.options.find((x) => x.value === target);
  if (change.type === 'remove') return o ? 'Dataverse accepted the removal but still reports the option.' : undefined;
  if (!o) return 'Dataverse accepted the option but does not report it.';
  const differs = (want: Texts, got: Texts, all: boolean) => (all ? changedLanguages(want, clean(got)) : Object.keys(want).map(Number).filter((l) => want[l] !== (got[l] ?? '').trim()));
  const all = change.type === 'update' && !change.merge;
  const langs = [...new Set([...differs(change.labels, o.labels, all), ...differs(change.descriptions, o.descriptions ?? {}, all)])];
  if (langs.length) return `Dataverse accepted the texts but reports others in ${langs.map(languageName).join(', ')}.`;
  if (change.color !== undefined && change.color.toLowerCase() !== (o.color ?? '').toLowerCase()) return 'Dataverse accepted the colour but reports another one.';
  return undefined;
}

const snapshot = (options: ChoiceOption[]) => JSON.stringify(options.map((o) => [o.value, Object.entries(o.labels).sort(), Object.entries(o.descriptions ?? {}).sort(), o.color ?? '', o.state ?? null]));

export const ChoiceEditService = {
  async solutions(client: DataverseClient): Promise<ChoiceSolution[]> {
    const r = await client.get<ODataCollection<{ uniquename: string; friendlyname: string; publisherid?: { customizationoptionvalueprefix?: number } }>>(
      'solutions?$select=uniquename,friendlyname&$expand=publisherid($select=customizationoptionvalueprefix)&$filter=ismanaged eq false and isvisible eq true&$orderby=friendlyname',
    );
    return r.value.map((s) => ({ uniqueName: s.uniquename, friendlyName: s.friendlyname, valuePrefix: s.publisherid?.customizationoptionvalueprefix }));
  },

  /** The columns that show this choice: the column itself, or every column bound to the global choice. */
  async columnsOf(client: DataverseClient, c: ChoiceSet): Promise<ChoiceColumnRef[]> {
    type Table = { LogicalName: string; EntitySetName: string; PrimaryIdAttribute: string };
    const tableSelect = '$select=LogicalName,EntitySetName,PrimaryIdAttribute';
    if (!c.isGlobal) {
      const t = await client.get<Table>(`EntityDefinitions(LogicalName='${c.entity}')?${tableSelect}`);
      return [{ table: t.LogicalName, column: c.attribute!, multi: c.kind === 'MultiSelectPicklist', entitySet: t.EntitySetName, idColumn: t.PrimaryIdAttribute }];
    }
    const deps = await client.get<ODataCollection<{ dependentcomponenttype: number; dependentcomponentobjectid: string; dependentcomponentparentid?: string }>>(`RetrieveDependentComponents(ObjectId=${c.metadataId},ComponentType=9)`);
    // A column that cannot be identified must not pass as “not used”.
    if (deps.value.some((d) => d.dependentcomponenttype === 2 && !d.dependentcomponentparentid)) throw new Error('Dataverse did not name every column that uses this choice.');
    const attributes = [...new Map(deps.value.filter((d) => d.dependentcomponenttype === 2 && d.dependentcomponentparentid).map((d) => [d.dependentcomponentobjectid, d])).values()];
    const tables = new Map<string, Promise<Table>>();
    const refs = await Promise.all(attributes.map(async (d) => {
      const path = `EntityDefinitions(${d.dependentcomponentparentid})`;
      if (!tables.has(path)) tables.set(path, client.get<Table>(`${path}?${tableSelect}`));
      const [t, a] = await Promise.all([tables.get(path)!, client.get<{ LogicalName: string; AttributeTypeName?: { Value: string } }>(`${path}/Attributes(${d.dependentcomponentobjectid})?$select=LogicalName,AttributeTypeName`)]);
      return { table: t.LogicalName, column: a.LogicalName, multi: a.AttributeTypeName?.Value === 'MultiSelectPicklistType', entitySet: t.EntitySetName, idColumn: t.PrimaryIdAttribute };
    }));
    // Dataverse can report a column's own choice as a global one; then it is not among the dependencies.
    if (c.entity && c.attribute && !refs.some((r) => r.table === c.entity && r.column === c.attribute)) refs.push(...await this.columnsOf(client, { ...c, isGlobal: false }));
    return refs.sort((a, b) => `${a.table}.${a.column}`.localeCompare(`${b.table}.${b.column}`));
  },

  /** How many records use the values, per column. Dataverse stops counting at 5,000. */
  async usage(client: DataverseClient, columns: ChoiceColumnRef[], values: number[]): Promise<UsageCount[]> {
    const out: UsageCount[] = [];
    for (const col of columns) {
      out.push(...await Promise.all(values.map(async (value): Promise<UsageCount> => {
        const column = `${col.table}.${col.column}`;
        try {
          const r = await client.get<ODataCollection<unknown> & { '@odata.count'?: number }>(`${col.entitySet}?$select=${col.idColumn}&$filter=${encodeURIComponent(usesValue(col, value))}&$count=true&$top=1`);
          const count = Math.max(r['@odata.count'] ?? 0, r.value.length);
          return { value, column, count, more: count >= COUNT_LIMIT };
        } catch (e) { return { value, column, error: describeError(e).message }; }
      })));
    }
    return out;
  },

  /** Columns whose default value is one of these values. Only a hint: a column that cannot be read is left out. */
  async defaults(client: DataverseClient, columns: ChoiceColumnRef[], values: number[]): Promise<string[]> {
    const found = await Promise.all(columns.filter((c) => !c.multi && c.column !== 'statuscode').map(async (c) => {
      const a = await client.get<{ DefaultFormValue?: number }>(`EntityDefinitions(LogicalName='${c.table}')/Attributes(LogicalName='${c.column}')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?$select=DefaultFormValue`).catch(() => undefined);
      return a && values.includes(a.DefaultFormValue ?? NaN) ? `${c.table}.${c.column}` : '';
    }));
    return found.filter(Boolean);
  },

  /**
   * Give every record that has one value another one, one request per record. Throws unless Dataverse confirms
   * afterwards that no record has the old value, so that the caller never removes an option that is still used.
   */
  async moveRecords(client: DataverseClient, columns: ChoiceColumnRef[], change: { value: number; to: number; state?: number }, opts: { signal?: AbortSignal; execution?: DataverseUpdateExecutionOptions; onProgress?: (text: string) => void } = {}): Promise<number> {
    let moved = 0;
    for (const col of columns) {
      const where = `${col.table}.${col.column}`;
      const rows = await client.getAll<Record<string, unknown>>(`${col.entitySet}?$select=${col.idColumn},${col.column}&$filter=${encodeURIComponent(usesValue(col, change.value))}`, { pageSize: 1000, maxRecords: Infinity, signal: opts.signal });
      const errors: string[] = [];
      let next = 0, done = 0;
      const worker = async () => {
        while (next < rows.length && errors.length < MAX_ERRORS && !opts.signal?.aborted) {
          const row = rows[next++];
          const value = col.multi ? [...new Set(String(row[col.column]).split(',').map((v) => (Number(v) === change.value ? change.to : Number(v))))].join(',') : change.to;
          try {
            await client.updateRecord(col.entitySet, String(row[col.idColumn]), { ...(change.state !== undefined ? { statecode: change.state } : {}), [col.column]: value }, opts.execution, { signal: opts.signal, operation: `Change ${where} from ${change.value} to ${change.to}` });
            moved++;
          } catch (e) { errors.push(describeError(e).message); }
          opts.onProgress?.(`${where}: ${++done} of ${rows.length} record(s)`);
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      if (opts.signal?.aborted) throw new Error(`Cancelled after ${moved} record(s) were changed.`);
      if (errors.length) throw new Error(`${errors.length}${errors.length >= MAX_ERRORS ? ' or more' : ''} record(s) of ${where} could not be changed (${moved} were): ${errors[0]}`);
    }
    const left = (await this.usage(client, columns, [change.value])).filter((u) => u.count || u.error);
    if (left.length) throw new Error(left.map((u) => (u.error ? `${u.column} could not be checked: ${u.error}` : `${u.column} still has ${u.count} record(s) with ${u.value}.`)).join(' '));
    return moved;
  },

  /**
   * Apply the changes one after the other, because Dataverse locks its metadata, then publish and read the choice again to check.
   * A change that fails does not stop the others. Dataverse cannot change the value of an option: a new option takes
   * its place, the records are moved to it, and only then the old option is removed.
   */
  async apply(client: DataverseClient, c: ChoiceSet, changes: ChoiceChange[], opts: { solution?: string; signal?: AbortSignal; execution?: DataverseUpdateExecutionOptions; onItem?: (n: number, title: string) => void; onProgress?: (text: string) => void } = {}): Promise<{ results: ChangeResult[]; publishError?: string; checkError?: string; current?: ChoiceSet; applied: Applied }> {
    if (snapshot((await ChoiceService.read(client, c)).options) !== snapshot(c.options)) {
      throw new Error('This choice was changed by someone else since you opened it. Close the editor and open it again.');
    }
    const local = { EntityLogicalName: c.entity, AttributeLogicalName: c.attribute };
    let global = c.isGlobal ? c.globalName : undefined;
    const send = async (action: string, body: Record<string, unknown>) => {
      const solution = opts.solution && action !== 'UpdateStateValue' ? { SolutionUniqueName: opts.solution } : {};
      const call = () => client.action(action, { ...(global ? { OptionSetName: global } : local), ...body, ...solution }, { operation: action });
      try { await call(); } catch (e) {
        // Dataverse can report a column's own choice as a global one.
        if (!global || !c.entity || !c.attribute || !/option set is not global/i.test((e as Error).message)) throw e;
        global = undefined;
        await call();
      }
    };
    const insert = (change: { labels: Texts; descriptions: Texts; color: string; state?: number; externalValue?: string; hidden?: boolean }, value: number) => send(c.kind === 'Status' ? 'InsertStatusValue' : 'InsertOptionValue', {
      Value: value, Label: toLabel(change.labels), ...(has(change.descriptions) ? { Description: toLabel(change.descriptions) } : {}), ...(change.color ? { Color: change.color } : {}),
      ...(c.kind === 'Status' ? { StateCode: change.state } : { ...(change.externalValue ? { ExternalValue: change.externalValue } : {}), ...(change.hidden ? { IsHidden: true } : {}) }),
    });
    const publish = () => MetadataService.publish(client, global ? { optionSets: [global], entities: c.entity ? [c.entity] : undefined } : { entities: [c.entity!] });
    const present = new Set(c.options.map((o) => o.value));
    const results: ChangeResult[] = [];

    const applied: Applied = { at: new Map(), added: new Set() };

    // Value changes come first, round by round. Records can only be given a value that is published.
    const failed = new Map<ChoiceChange, string>();
    const renumbers = changes.filter((x): x is Renumber => x.type === 'renumber');
    const columns = renumbers.length ? await this.columnsOf(client, c) : [];
    for (const round of scheduleRenumbers(renumbers, c.options.map((o) => o.value))) {
      const ready: RenumberStep[] = [];
      for (const step of round.filter((x) => !failed.has(x.change))) {
        opts.onProgress?.(`Adding ${step.to}`);
        try {
          if (opts.signal?.aborted) throw new Error('Cancelled before it was changed.');
          // The option that had this value could not leave it: its records must not be mixed with these.
          if (present.has(step.to)) throw new Error(`The value ${step.to} is still used by another option, so nothing was changed here.`);
          await insert(step.change, step.to);
          present.add(step.to);
          ready.push(step);
        } catch (e) { failed.set(step.change, `${describeError(e).message}${step.from !== step.change.value ? ` The option has the temporary value ${step.from} now.` : ''}`); }
      }
      if (!ready.length) continue;
      opts.onProgress?.('Publishing the new values');
      try { await publish(); } catch (e) {
        for (const step of ready) failed.set(step.change, `The option ${step.to} was added, but not published, so no record was changed and ${step.from} was kept. ${describeError(e).message}`);
        continue;
      }
      for (const { change, from, to } of ready) {
        try {
          await this.moveRecords(client, columns, { value: from, to, state: c.kind === 'Status' ? change.state : undefined }, opts);
        } catch (e) { failed.set(change, `${describeError(e).message} The new option ${to} exists and the old option ${from} was kept.`); continue; }
        try {
          await send('DeleteOptionValue', { Value: from });
          present.delete(from);
          applied.at.set(change.value, to);
        } catch (e) { failed.set(change, `The records now have ${to}, but the old option ${from} could not be removed: ${describeError(e).message}`); }
      }
    }
    for (const [n, change] of changes.entries()) {
      opts.onItem?.(n, change.title);
      try {
        if (change.type === 'add') {
          if (present.has(change.value)) throw new Error(`The value ${change.value} is still used by another option.`);
          await insert(change, change.value);
          present.add(change.value);
          applied.added.add(change.value);
        } else if (change.type === 'renumber') {
          if (failed.has(change)) throw new Error(failed.get(change));
        } else if (change.type === 'update') {
          const full = !change.merge;
          await send(c.kind === 'State' ? 'UpdateStateValue' : 'UpdateOptionValue', {
            Value: change.value, MergeLabels: change.merge,
            ...(full || has(change.labels) ? { Label: toLabel(change.labels) } : {}), ...(full || has(change.descriptions) ? { Description: toLabel(change.descriptions) } : {}),
            ...(change.color !== undefined ? { Color: change.color } : {}),
          });
        } else if (change.type === 'remove') {
          await send('DeleteOptionValue', { Value: change.value });
          present.delete(change.value);
        } else {
          // The order must name exactly the options that exist, also when an earlier change failed.
          const wanted = change.values.filter((v) => present.has(v));
          change.values = [...wanted, ...[...present].filter((v) => !wanted.includes(v))];
          await send('OrderOption', { Values: change.values });
        }
        results.push({ change, ok: true });
      } catch (e) { results.push({ change, ok: false, message: describeError(e).message }); }
    }
    MetadataService.clearCache(client.env.id);
    let publishError: string | undefined;
    if (results.some((r) => r.ok) || applied.at.size) {
      opts.onProgress?.('Publishing');
      try { await publish(); } catch (e) { publishError = describeError(e).message; }
    }
    try {
      const current = await ChoiceService.read(client, c);
      // Without a publish the old texts may still be reported, so there is nothing to compare.
      const reused = new Set(changes.flatMap((x) => (x.type === 'renumber' ? [x.to] : x.type === 'add' ? [x.value] : [])));
      return { publishError, current, applied, results: publishError ? results : results.map((r) => { const message = r.ok ? notKept(r.change, current, reused) : undefined; return message ? { ...r, ok: false, message } : r; }) };
    } catch (e) { return { results, publishError, applied, checkError: describeError(e).message }; }
  },
};

/** Where the options are after a save: the present value of each option whose value was to change, and the options added. */
export interface Applied { at: Map<number, number>; added: Set<number> }

/** After a save that was not complete: what was saved becomes the starting point, what failed stays in the editor. */
export function rebase(rows: OptionDraft[], now: ChoiceSet, applied: Applied): OptionDraft[] {
  const exists = new Set(now.options.map((o) => o.value));
  const kept = rows.flatMap((r): OptionDraft[] => {
    const value = Number(r.value);
    if (r.isNew) return [r.value.trim() && applied.added.has(value) && exists.has(value) ? { ...r, id: `v${value}`, isNew: false, from: value } : r];
    const from = applied.at.get(r.from!) ?? r.from!;
    if (!exists.has(from)) return [];
    // A value that is taken now, for example by the new option of a change that stopped halfway, has to be chosen again.
    return [{ ...r, id: `v${from}`, from, value: exists.has(value) ? String(from) : r.value }];
  });
  const shown = new Set(kept.map((r) => r.from));
  return [...kept, ...draftsOf(now).filter((r) => !shown.has(r.from))];
}
