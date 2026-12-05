import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  ChromeEngine,
  MyMemoryEngine,
  lcidToBcp47,
  planAutoTranslation,
  runAutoTranslation,
  type Engine,
} from '../src/shared/services/AutoTranslateService';
import type { TranslationItem } from '../src/shared/services/TranslationService';
import { AutoTranslateDialog } from '../src/ui/features/translations/AutoTranslateDialog';

const item = (id: string, labels: Record<number, string>, editable = true): TranslationItem => ({ id, kind: 'attribute-display', entity: 'account', key: id, context: id, labels, editable });
const items = [
  item('name', { 1033: 'Account Name', 1031: 'Firmenname' }),
  item('phone', { 1033: 'Main Phone' }),
  item('fax', { 1033: 'Main Phone' }), // same source text as "phone": translated once
  item('empty', {}),
  item('grid', { 1033: 'x' }, false),
];
const valueOf = (it: TranslationItem, l: number) => it.labels[l] ?? '';

/** Fake engine: "de:<text>", records calls. */
function fakeEngine(over: Partial<Engine> = {}) {
  const calls: string[] = [];
  const engine: Engine = {
    id: 'chrome',
    availability: async () => 'available',
    open: async (_from, to) => ({ translate: async (t) => { calls.push(`${to}:${t}`); return ` ${to}:${t} `; }, close: () => undefined }),
    ...over,
  };
  return { engine, calls };
}

describe('planAutoTranslation', () => {
  it('untranslated only fills empty target labels and skips rows without source text or read-only rows', () => {
    const p = planAutoTranslation(items, { scope: 'untranslated', sourceLanguage: 1033, targetLanguages: [1031, 1036], valueOf });
    expect(p.jobs.map((j) => `${j.item.id}>${j.target}`)).toEqual(['name>1036', 'phone>1031', 'phone>1036', 'fax>1031', 'fax>1036']);
    expect(p.noSource).toBe(1);
    expect(p.readOnly).toBe(1);
    expect(p.uniqueTexts).toBe(3); // Account Name>fr, Main Phone>de, Main Phone>fr
  });

  it('all overwrites existing translations; selected limits to ticked rows; source language is never a target', () => {
    const all = planAutoTranslation(items, { scope: 'all', sourceLanguage: 1033, targetLanguages: [1031, 1033], valueOf });
    expect(all.jobs.map((j) => j.item.id)).toEqual(['name', 'phone', 'fax']);
    const sel = planAutoTranslation(items, { scope: 'selected', sourceLanguage: 1033, targetLanguages: [1031], selectedIds: new Set(['phone', 'grid']), valueOf });
    expect(sel.jobs.map((j) => j.item.id)).toEqual(['phone']);
    expect(sel.readOnly).toBe(1);
  });

  it('maps Dataverse LCIDs to engine language codes', () => {
    expect(lcidToBcp47(1033)).toBe('en');
    expect(lcidToBcp47(2052)).toBe('zh');
    expect(lcidToBcp47(1028)).toBe('zh-Hant');
    expect(lcidToBcp47(9999)).toBeUndefined();
  });
});

describe('runAutoTranslation', () => {
  it('translates each unique text once per language, keeps outer whitespace, reports progress', async () => {
    const { engine, calls } = fakeEngine();
    const plan = planAutoTranslation(items, { scope: 'untranslated', sourceLanguage: 1033, targetLanguages: [1031], valueOf });
    const progress = vi.fn();
    const r = await runAutoTranslation(plan.jobs, { engine, sourceLanguage: 1033, onProgress: progress });
    expect(calls).toEqual(['de:Main Phone']);
    expect(r.translations).toEqual({ phone: { 1031: 'de:Main Phone' }, fax: { 1031: 'de:Main Phone' } });
    expect(r.translated).toBe(2);
    expect(progress).toHaveBeenLastCalledWith({ done: 1, total: 1, target: 1031 });
  });

  it('reports per-row failures, unsupported pairs and languages without a code, without throwing', async () => {
    const { engine } = fakeEngine({
      open: async (_f, to) => {
        if (to === 'fr') throw new Error('pair not supported');
        return { translate: async (t) => { if (t === 'Main Phone') throw new Error('boom'); return `x${t}`; }, close: () => undefined };
      },
    });
    const its = [item('a', { 1033: 'Main Phone' }), item('b', { 1033: 'Name' })];
    const plan = planAutoTranslation(its, { scope: 'all', sourceLanguage: 1033, targetLanguages: [1031, 1036, 9999], valueOf });
    const r = await runAutoTranslation(plan.jobs, { engine, sourceLanguage: 1033 });
    expect(r.translations).toEqual({ b: { 1031: 'xName' } });
    expect(r.failed.map((f) => `${f.context}/${f.target}`).sort()).toEqual(['a/1031', 'a/1036', 'a/9999', 'b/1036', 'b/9999']);
    expect(r.failed.find((f) => f.target === 1036)?.error).toMatch(/pair not supported/);
    expect(r.failed.find((f) => f.target === 9999)?.error).toMatch(/No machine translation code/);
  });

  it('opens every language session before translating (Chrome needs the click gesture for downloads)', async () => {
    const order: string[] = [];
    const { engine } = fakeEngine({
      open: async (_f, to) => { order.push(`open ${to}`); return { translate: async (t) => { order.push(`tr ${to}`); return t; }, close: () => undefined }; },
    });
    const plan = planAutoTranslation([item('a', { 1033: 'A' })], { scope: 'all', sourceLanguage: 1033, targetLanguages: [1031, 1036], valueOf });
    await runAutoTranslation(plan.jobs, { engine, sourceLanguage: 1033 });
    expect(order.slice(0, 2)).toEqual(['open de', 'open fr']);
  });

  it('stops when aborted', async () => {
    const ctrl = new AbortController();
    const { engine } = fakeEngine({ open: async () => ({ translate: async (t) => { ctrl.abort(); return t; }, close: () => undefined }) });
    const plan = planAutoTranslation([item('a', { 1033: 'A' }), item('b', { 1033: 'B' })], { scope: 'all', sourceLanguage: 1033, targetLanguages: [1031], valueOf });
    const r = await runAutoTranslation(plan.jobs, { engine, sourceLanguage: 1033, signal: ctrl.signal });
    expect(r.cancelled).toBe(true);
    expect(Object.keys(r.translations)).toEqual(['a']);
  });
});

describe('engines (mocked)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as any).Translator;
  });

  it('Chrome engine uses the built-in Translator API', async () => {
    const create = vi.fn(async () => ({ translate: async (t: string) => `[${t}]`, destroy: vi.fn() }));
    (globalThis as any).Translator = { availability: vi.fn(async () => 'downloadable'), create };
    expect(await ChromeEngine.availability('en', 'de')).toBe('downloadable');
    const s = await ChromeEngine.open('en', 'sr-Latn');
    expect(await s.translate('Name')).toBe('[Name]');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ sourceLanguage: 'en', targetLanguage: 'sr' }));
  });

  it('Chrome engine reports unavailable without the API', async () => {
    expect(await ChromeEngine.availability('en', 'de')).toBe('unavailable');
    await expect(ChromeEngine.open('en', 'de')).rejects.toThrow(/Chrome 138/);
  });

  it('MyMemory engine calls the free endpoint and stops the run on quota', async () => {
    const fetchMock = vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url.includes('Quota') ? { responseStatus: 429, quotaFinished: true } : { responseStatus: 200, responseData: { translatedText: 'Kontoname' } }) }));
    vi.stubGlobal('fetch', fetchMock);
    const s = await MyMemoryEngine.open('en', 'zh-Hant');
    expect(await s.translate('Account name')).toBe('Kontoname');
    expect(fetchMock.mock.calls[0][0]).toContain('langpair=en%7Czh-TW');
    const plan = planAutoTranslation([item('a', { 1033: 'Quota' }), item('b', { 1033: 'Other' })], { scope: 'all', sourceLanguage: 1033, targetLanguages: [1031], valueOf });
    const r = await runAutoTranslation(plan.jobs, { engine: MyMemoryEngine, sourceLanguage: 1033 });
    expect(r.cancelled).toBe(true);
    expect(r.failed[0].error).toMatch(/quota/i);
    expect(fetchMock).toHaveBeenCalledTimes(2); // stopped before "Other"
  });
});

describe('AutoTranslateDialog', () => {
  afterEach(() => delete (globalThis as any).Translator);

  it('translates untranslated labels with the on-device translator and hands them to the editor', async () => {
    (globalThis as any).Translator = { availability: async () => 'available', create: async (o: any) => ({ translate: async (t: string) => `${o.targetLanguage}:${t}` }) };
    const onApply = vi.fn();
    render(<AutoTranslateDialog open onOpenChange={() => {}} rows={items} items={items} selectedIds={new Set()} languages={[1033, 1031]} baseLanguage={1033} valueOf={valueOf} onApply={onApply} />);
    await waitFor(() => expect(screen.getByText('Ready')).toBeInTheDocument());
    const btn = screen.getByRole('button', { name: 'Translate 2 labels' });
    await act(async () => { fireEvent.click(btn); });
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0][0].translations).toEqual({ phone: { 1031: 'de:Main Phone' }, fax: { 1031: 'de:Main Phone' } });
  });

  it('requires consent before sending labels to the web service', async () => {
    render(<AutoTranslateDialog open onOpenChange={() => {}} rows={items} items={items} selectedIds={new Set()} languages={[1033, 1031]} baseLanguage={1033} valueOf={valueOf} onApply={() => {}} />);
    // no built-in translator in jsdom → web service is preselected and blocked until consent
    const btn = screen.getByRole('button', { name: 'Translate 2 labels' });
    expect(btn).toBeDisabled();
    fireEvent.click(screen.getByText(/Send these labels to api.mymemory.translated.net/));
    expect(btn).toBeEnabled();
  });
});
