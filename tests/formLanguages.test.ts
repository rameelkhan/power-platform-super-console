import { beforeEach, describe, expect, it } from 'vitest';
import { ChoiceService } from '../src/shared/services/ChoiceService';
import { MetadataService } from '../src/shared/services/MetadataService';
import { TranslationService, type TranslationItem } from '../src/shared/services/TranslationService';
import { UiLanguageService, uiLanguageTiming } from '../src/shared/services/UiLanguageService';
import { StorageKeys, StorageService } from '../src/shared/storage/StorageService';
import { MockTransport, dvError, json, makeClient, makeEnv } from './helpers';

const USER = '11111111-1111-1111-1111-111111111111';
const FORM = '22222222-2222-2222-2222-222222222222';

/** A form that behaves like Dataverse: labels come and go only in the display language of the user. */
function world(opts: { failRestore?: boolean; denySwitch?: boolean } = {}) {
  let ui = 1033;
  const switches: number[] = [];
  const store = () => ({ T1: { 1033: 'General', 1025: 'عام' } as Record<number, string>, S1: { 1033: 'Summary' } as Record<number, string> });
  const working = store(); let published = store(); const actions: string[] = [];
  const xml = (s: ReturnType<typeof store>) => {
    const l = (k: 'T1' | 'S1') => `<labels><label description="${s[k][ui] ?? s[k][1033]}" languagecode="${s[k][ui] ? ui : 1033}"/></labels>`;
    return `<form><tabs><tab id="{T1}" name="general">${l('T1')}<columns><column><sections><section id="{S1}" name="summary">${l('S1')}</section></sections></column></columns></tab></tabs></form>`;
  };
  const t = new MockTransport((r) => {
    const u = decodeURIComponent(r.url);
    if (u.endsWith('/WhoAmI')) return json({ UserId: USER });
    if (u.includes('usersettingscollection')) {
      if (r.method === 'GET') return json({ uilanguageid: ui });
      if (opts.denySwitch) return dvError(403, 'no privilege');
      const next = JSON.parse(r.bodyText!).uilanguageid;
      if (opts.failRestore && switches.length && next === 1033) return dvError(500, 'restore failed');
      ui = next; switches.push(ui); return { status: 204 };
    }
    if (u.includes('systemforms') && r.method === 'PATCH') {
      const doc = new DOMParser().parseFromString(JSON.parse(r.bodyText!).formxml, 'text/xml');
      for (const k of ['T1', 'S1'] as const) {
        const el = Array.from(doc.querySelectorAll('tab,section')).find((e) => e.getAttribute('id') === `{${k}}`)!;
        const lbl = Array.from(el.children).find((c) => c.tagName === 'labels')!.querySelector(`label[languagecode="${ui}"]`);
        if (lbl) working[k][ui] = lbl.getAttribute('description')!;
      }
      return { status: 204 };
    }
    if (u.includes('systemforms')) return json({ formxml: xml(u.includes('RetrieveUnpublished') ? working : published), name: 'Main' });
    if (u.includes('RetrieveLocLabels')) return json({ Label: { LocalizedLabels: [] } });
    if (/Publish/.test(u)) { actions.push(u.split('/').pop()!); published = JSON.parse(JSON.stringify(working)); return { status: 204 }; }
    if (/EntityDefinitions\(LogicalName='account'\)\?/.test(u)) return json({ LogicalName: 'account' });
    return json({ value: [] });
  });
  return { client: makeClient(makeEnv(), t), t, working, switches, actions, ui: () => ui };
}
const load = (w: ReturnType<typeof world>, warnings: string[] = []) =>
  TranslationService.loadEntity(w.client, 'account', { includeChoices: false, formIds: [FORM], languages: [1033, 1025], baseLanguage: 1033, onWarning: (m) => warnings.push(m) });
const section = (items: TranslationItem[]) => items.find((i) => i.kind === 'form-section')!;

beforeEach(() => { uiLanguageTiming.settleMs = 0; MetadataService.clearCache(); });

describe('form labels per display language', () => {
  it('reads tab and section labels in every language and sets the display language back', async () => {
    const w = world(); const items = await load(w);
    expect(items.find((i) => i.kind === 'form-tab')!.labels).toEqual({ 1033: 'General', 1025: 'عام' });
    expect(section(items).labels).toEqual({ 1033: 'Summary' });
    expect(w.switches).toEqual([1025, 1033]);
    expect(await StorageService.get(StorageKeys.uiLanguageRestore, null)).toEqual({});
  });

  it('saves an Arabic label in Arabic, keeps the English one, and confirms it without publishing everything', async () => {
    const w = world(); const items = await load(w);
    const r = await TranslationService.applyChanges(w.client, [{ item: section(items), languageCode: 1025, before: '', after: 'ملخص' }], undefined, 1033);
    expect(r).toMatchObject({ failed: [], published: true, verified: 1, unverified: [], republishedAll: false });
    expect(w.working).toEqual({ T1: { 1033: 'General', 1025: 'عام' }, S1: { 1033: 'Summary', 1025: 'ملخص' } });
    expect(w.actions).toEqual(['PublishXml']);
    expect(w.ui()).toBe(1033);
    expect(section(await load(w)).labels[1025]).toBe('ملخص');
  });

  it('says so when the language cannot be switched, and never publishes everything because of it', async () => {
    const w = world({ denySwitch: true }); const warnings: string[] = []; const items = await load(w, warnings);
    expect(warnings[0]).toMatch(/your own display language only/);
    const r = await TranslationService.applyChanges(w.client, [{ item: section(items), languageCode: 1025, before: '', after: 'ملخص' }], undefined, 1033);
    expect(r.notChecked).toMatch(/no privilege/);
    expect(w.actions).toEqual(['PublishXml']);
  });

  it('reports a failed restore and repairs it later', async () => {
    const o = { failRestore: true }; const w = world(o); const warnings: string[] = [];
    await load(w, warnings);
    expect(warnings.join()).toMatch(/could not be set back to 1033/);
    expect(w.ui()).toBe(1025);
    expect(await UiLanguageService.recover(w.client)).toBe(false); // may still be running
    o.failRestore = false; uiLanguageTiming.staleMs = 0;
    expect(await UiLanguageService.recover(w.client)).toBe(true);
    expect(w.ui()).toBe(1033);
    uiLanguageTiming.staleMs = 300_000;
  });
});

describe('choice labels', () => {
  const NAME = 'moj_case_moj_penaltytype';
  it('recognises a local choice that Dataverse also returns as GlobalOptionSet', async () => {
    const os = { Name: NAME, IsGlobal: false, Options: [{ Value: 1, Label: { LocalizedLabels: [] } }] };
    const t = new MockTransport((r) => json({ value: r.url.includes('.PicklistAttributeMetadata') ? [{ LogicalName: 'moj_penaltytype', OptionSet: os, GlobalOptionSet: os }, { LogicalName: 'moj_shared', OptionSet: null, GlobalOptionSet: { ...os, Name: 'moj_shared', IsGlobal: true } }] : [] }));
    const [a, b] = await ChoiceService.listForEntity(makeClient(makeEnv(), t), 'moj_case');
    expect([a.isGlobal, a.globalName, b.isGlobal, b.globalName]).toEqual([false, undefined, true, 'moj_shared']);
  });
  it('updates the column when Dataverse says the choice is not global, and does not publish it as global', async () => {
    const t = new MockTransport((r) => (r.bodyText?.includes('OptionSetName') ? dvError(400, `For OptionSet ${NAME}: Cannot access directly the option set and option values using option set name because the option set is not Global`) : { status: 204 }));
    const item: TranslationItem = { id: 'o', kind: 'option', entity: 'moj_case', key: 'moj_penaltytype:1', context: 'x', labels: {}, editable: true, optionTarget: { attribute: 'moj_penaltytype', globalName: NAME, value: 1, kind: 'Picklist' } };
    const r = await TranslationService.applyChanges(makeClient(makeEnv(), t), [{ item, languageCode: 1025, before: '', after: 'غرامة' }]);
    expect(r).toMatchObject({ failed: [], published: true });
    const sent = t.calls.filter((c) => c.url.endsWith('/UpdateOptionValue')).map((c) => JSON.parse(c.bodyText!));
    expect(sent[1]).toMatchObject({ EntityLogicalName: 'moj_case', AttributeLogicalName: 'moj_penaltytype', Value: 1, MergeLabels: true });
    expect(t.calls.find((c) => c.url.endsWith('/PublishXml'))!.bodyText).not.toContain('optionset');
  });
});
