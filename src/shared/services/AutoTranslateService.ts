import type { TranslationItem } from './TranslationService';

/**
 * AutoTranslateService — free machine translation for Translation Manager.
 *
 * Engines (no API keys, no cost):
 *  - 'chrome'   Chrome's built-in Translator API (Chrome 138+). Runs on-device: labels never
 *               leave the browser. Language models are downloaded once by Chrome on first use.
 *  - 'mymemory' MyMemory public web API (api.mymemory.translated.net). Opt-in only, because the
 *               label text is sent to a third-party service. Anonymous quota ~5,000 chars/day.
 *
 * Results are only ever written to the editor's pending changes: the user reviews them and saves
 * through the normal preview → save & publish flow.
 */

export type EngineId = 'chrome' | 'mymemory';
export type AutoScope = 'untranslated' | 'all' | 'selected';

export const ENGINE_LABELS: Record<EngineId, string> = {
  chrome: 'Chrome on-device translator',
  mymemory: 'MyMemory web service',
};

/** Dataverse LCID → BCP 47 tag understood by translation engines. */
export const LCID_TO_BCP47: Record<number, string> = {
  1025: 'ar', 1026: 'bg', 1027: 'ca', 1028: 'zh-Hant', 1029: 'cs', 1030: 'da', 1031: 'de', 1032: 'el', 1033: 'en',
  1035: 'fi', 1036: 'fr', 1037: 'he', 1038: 'hu', 1040: 'it', 1041: 'ja', 1042: 'ko', 1043: 'nl', 1044: 'nb',
  1045: 'pl', 1046: 'pt', 1048: 'ro', 1049: 'ru', 1050: 'hr', 1051: 'sk', 1053: 'sv', 1054: 'th', 1055: 'tr',
  1057: 'id', 1058: 'uk', 1060: 'sl', 1061: 'et', 1062: 'lv', 1063: 'lt', 1066: 'vi', 1069: 'eu', 1081: 'hi',
  1086: 'ms', 1087: 'kk', 1110: 'gl', 2052: 'zh', 2070: 'pt-PT', 2074: 'sr-Latn', 3076: 'zh-Hant', 3082: 'es',
  3098: 'sr',
};

export function lcidToBcp47(lcid: number): string | undefined {
  return LCID_TO_BCP47[lcid];
}

export interface AutoJob {
  item: TranslationItem;
  target: number;
  source: string;
}

export interface PlanOptions {
  scope: AutoScope;
  sourceLanguage: number;
  targetLanguages: number[];
  /** Ids of rows the user ticked (scope 'selected'). */
  selectedIds?: Set<string>;
  /** Current value of a cell, including unsaved edits. */
  valueOf: (item: TranslationItem, lcid: number) => string;
}

export interface Plan {
  jobs: AutoJob[];
  /** Rows skipped because they have no text in the source language. */
  noSource: number;
  /** Rows skipped because they cannot be edited through the API. */
  readOnly: number;
  /** Distinct source strings per target language: what actually gets translated. */
  uniqueTexts: number;
  characters: number;
}

/** Work out which cells to translate. Pure, so it is unit tested. */
export function planAutoTranslation(items: TranslationItem[], o: PlanOptions): Plan {
  const jobs: AutoJob[] = [];
  let noSource = 0;
  let readOnly = 0;
  const targets = o.targetLanguages.filter((l) => l !== o.sourceLanguage);
  for (const item of items) {
    if (o.scope === 'selected' && !o.selectedIds?.has(item.id)) continue;
    if (!item.editable) {
      readOnly++;
      continue;
    }
    const source = o.valueOf(item, o.sourceLanguage).trim();
    if (!source) {
      noSource++;
      continue;
    }
    for (const target of targets) {
      if (o.scope === 'untranslated' && o.valueOf(item, target).trim()) continue;
      jobs.push({ item, target, source });
    }
  }
  const unique = new Set(jobs.map((j) => `${j.target}\u0000${j.source}`));
  let characters = 0;
  unique.forEach((k) => (characters += k.length - k.indexOf('\u0000') - 1));
  return { jobs, noSource, readOnly, uniqueTexts: unique.size, characters };
}

// ---------------- Engines ----------------

export type Availability = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface Engine {
  id: EngineId;
  availability(from: string, to: string): Promise<Availability>;
  /** Returns a translate function for one language pair. Call during a user gesture (model download). */
  open(from: string, to: string, onDownload?: (fraction: number) => void): Promise<{ translate: (text: string) => Promise<string>; close: () => void }>;
}

interface ChromeTranslatorStatic {
  availability(o: { sourceLanguage: string; targetLanguage: string }): Promise<Availability>;
  create(o: { sourceLanguage: string; targetLanguage: string; monitor?: (m: EventTarget) => void }): Promise<{ translate(text: string): Promise<string>; destroy?: () => void }>;
}

function chromeTranslator(): ChromeTranslatorStatic | undefined {
  return (globalThis as unknown as { Translator?: ChromeTranslatorStatic }).Translator;
}

export function chromeTranslatorSupported(): boolean {
  return !!chromeTranslator();
}

/** Chrome's language packs use base tags for some scripts. */
function chromeTag(tag: string): string {
  return tag === 'sr-Latn' ? 'sr' : tag;
}

export const ChromeEngine: Engine = {
  id: 'chrome',
  async availability(from, to) {
    const T = chromeTranslator();
    if (!T) return 'unavailable';
    try {
      return await T.availability({ sourceLanguage: chromeTag(from), targetLanguage: chromeTag(to) });
    } catch {
      return 'unavailable';
    }
  },
  async open(from, to, onDownload) {
    const T = chromeTranslator();
    if (!T) throw new Error('This browser has no built-in translator. Use Chrome 138 or later, or choose the MyMemory web service.');
    const t = await T.create({
      sourceLanguage: chromeTag(from),
      targetLanguage: chromeTag(to),
      monitor: (m) => m.addEventListener('downloadprogress', (e) => onDownload?.((e as unknown as { loaded: number }).loaded)),
    });
    return { translate: (text) => t.translate(text), close: () => t.destroy?.() };
  },
};

export class QuotaError extends Error {}

export const MyMemoryEngine: Engine = {
  id: 'mymemory',
  async availability() {
    return 'available';
  },
  async open(from, to) {
    const pair = `${from.split('-')[0]}|${to === 'zh-Hant' ? 'zh-TW' : to === 'zh' ? 'zh-CN' : to}`;
    return {
      close: () => undefined,
      async translate(text) {
        // MyMemory rejects queries over 500 bytes.
        if (new TextEncoder().encode(text).length > 500) throw new Error('Text longer than 500 bytes is not supported by MyMemory');
        const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(pair)}`);
        if (res.status === 429) throw new QuotaError('MyMemory daily free quota reached. Try again tomorrow or use the Chrome translator.');
        if (!res.ok) throw new Error(`MyMemory HTTP ${res.status}`);
        const body = (await res.json()) as { responseStatus: number | string; responseDetails?: string; quotaFinished?: boolean; responseData?: { translatedText?: string } };
        if (body.quotaFinished || /QUOTA/i.test(body.responseDetails ?? '')) throw new QuotaError('MyMemory daily free quota reached. Try again tomorrow or use the Chrome translator.');
        if (Number(body.responseStatus) !== 200 || !body.responseData?.translatedText) throw new Error(body.responseDetails || 'MyMemory returned no translation');
        return body.responseData.translatedText;
      },
    };
  },
};

export const ENGINES: Record<EngineId, Engine> = { chrome: ChromeEngine, mymemory: MyMemoryEngine };

// ---------------- Runner ----------------

export interface RunResult {
  /** itemId → lcid → translated label */
  translations: Record<string, Record<number, string>>;
  translated: number;
  failed: { context: string; target: number; error: string }[];
  cancelled: boolean;
}

export interface RunOptions {
  engine: Engine;
  sourceLanguage: number;
  signal?: AbortSignal;
  onProgress?: (p: { done: number; total: number; target: number; downloading?: number }) => void;
}

/** Engines trim; keep the label's own leading/trailing whitespace. */
function keepOuterWhitespace(source: string, out: string): string {
  const t = out.trim();
  const lead = source.match(/^\s*/)?.[0] ?? '';
  const trail = source.match(/\s*$/)?.[0] ?? '';
  return lead + t + trail;
}

/**
 * Translate the planned jobs, one target language at a time. Identical source strings are
 * translated once per language. Never throws for single failures: they are reported per row.
 *
 * All engine sessions are opened up front, synchronously from the caller's click: Chrome only
 * allows a language-model download while the user gesture is still fresh.
 */
export async function runAutoTranslation(jobs: AutoJob[], o: RunOptions): Promise<RunResult> {
  const result: RunResult = { translations: {}, translated: 0, failed: [], cancelled: false };
  const from = lcidToBcp47(o.sourceLanguage);
  const byTarget = new Map<number, AutoJob[]>();
  for (const j of jobs) byTarget.set(j.target, [...(byTarget.get(j.target) ?? []), j]);
  const total = new Set(jobs.map((j) => `${j.target} ${j.source}`)).size;
  let done = 0;

  type Session = Awaited<ReturnType<Engine['open']>>;
  const sessions = new Map<number, Promise<Session>>();
  for (const target of byTarget.keys()) {
    const to = lcidToBcp47(target);
    if (!from || !to) continue;
    const p = o.engine.open(from, to, (f) => o.onProgress?.({ done, total, target, downloading: f }));
    p.catch(() => undefined); // handled below; avoid unhandled-rejection noise while earlier languages run
    sessions.set(target, p);
  }

  try {
    for (const [target, group] of byTarget) {
      const fail = (j: AutoJob, error: string) => result.failed.push({ context: j.item.context, target, error });
      const skipGroup = (error: string) => {
        group.forEach((j) => fail(j, error));
        done += new Set(group.map((j) => j.source)).size;
      };
      const pending = sessions.get(target);
      if (!pending) {
        skipGroup(`No machine translation code for language ${!from ? o.sourceLanguage : target}`);
        continue;
      }
      let session: Session;
      try {
        session = await pending;
      } catch (e) {
        skipGroup(`${ENGINE_LABELS[o.engine.id]}: ${(e as Error).message}`);
        continue;
      }
      const cache = new Map<string, string | Error>();
      for (const j of group) {
        if (o.signal?.aborted) {
          result.cancelled = true;
          return result;
        }
        let out = cache.get(j.source);
        if (out === undefined) {
          try {
            out = keepOuterWhitespace(j.source, await session.translate(j.source));
          } catch (e) {
            if (e instanceof QuotaError) {
              fail(j, e.message);
              result.cancelled = true;
              return result;
            }
            out = e as Error;
          }
          cache.set(j.source, out);
          done++;
          o.onProgress?.({ done, total, target });
        }
        if (out instanceof Error) fail(j, out.message);
        else if (!out.trim()) fail(j, 'Empty translation');
        else {
          (result.translations[j.item.id] ??= {})[target] = out.slice(0, 4000);
          result.translated++;
        }
      }
    }
  } finally {
    for (const p of sessions.values()) p.then((s) => s.close(), () => undefined);
  }
  return result;
}
