import * as React from 'react';
import { Loader2 } from 'lucide-react';
import type { TranslationItem } from '../../../shared/services/TranslationService';
import {
  ENGINES,
  ENGINE_LABELS,
  chromeTranslatorSupported,
  lcidToBcp47,
  planAutoTranslation,
  runAutoTranslation,
  type Availability,
  type AutoScope,
  type EngineId,
  type RunResult,
} from '../../../shared/services/AutoTranslateService';
import { languageName } from '../../../shared/utils/format';
import { Button, Checkbox, Select } from '../../components/ui/primitives';
import { Notice } from '../../components/common';
import { Dialog } from '../../components/Dialog';
import { cn } from '../../lib/cn';

const AVAIL_TEXT: Record<Availability | 'no-code', string> = {
  available: 'Ready',
  downloadable: 'Downloads on first use',
  downloading: 'Downloading',
  unavailable: 'Not supported',
  'no-code': 'No machine translation',
};

export function AutoTranslateDialog({
  open,
  onOpenChange,
  rows,
  items,
  selectedIds,
  languages,
  baseLanguage,
  valueOf,
  onApply,
  place = 'the current filter',
  saveStep = 'Preview & save',
  selectedCount = selectedIds.size,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Rows in the current filter. */
  rows: TranslationItem[];
  /** Every loaded row (selection may include rows hidden by the filter). */
  items: TranslationItem[];
  selectedIds: Set<string>;
  languages: number[];
  baseLanguage: number;
  valueOf: (item: TranslationItem, lcid: number) => string;
  onApply: (r: RunResult) => void;
  /** What `rows` are, in words. */
  place?: string;
  /** The button that saves the reviewed labels. */
  saveStep?: string;
  /** Rows ticked, when a row on the screen has more than one label. */
  selectedCount?: number;
}) {
  const chromeOk = chromeTranslatorSupported();
  const [scope, setScope] = React.useState<AutoScope>('untranslated');
  const [source, setSource] = React.useState(baseLanguage);
  const [targets, setTargets] = React.useState<Set<number>>(new Set());
  const [engine, setEngine] = React.useState<EngineId>(chromeOk ? 'chrome' : 'mymemory');
  const [webConsent, setWebConsent] = React.useState(false);
  const [avail, setAvail] = React.useState<Record<number, Availability | 'no-code'>>({});
  const [running, setRunning] = React.useState(false);
  const [progress, setProgress] = React.useState('');
  const [outcome, setOutcome] = React.useState<RunResult | null>(null);
  const abort = React.useRef<AbortController | null>(null);

  // Defaults each time the dialog opens: selected rows if any, all other languages as targets.
  React.useEffect(() => {
    if (!open) return;
    setScope(selectedIds.size ? 'selected' : 'untranslated');
    setSource(baseLanguage);
    setTargets(new Set(languages.filter((l) => l !== baseLanguage)));
    setOutcome(null);
    setProgress('');
  }, [open, baseLanguage, languages, selectedIds.size]);

  React.useEffect(() => {
    if (!open) return;
    let live = true;
    void (async () => {
      const from = lcidToBcp47(source);
      const next: Record<number, Availability | 'no-code'> = {};
      for (const l of languages) {
        if (l === source) continue;
        const to = lcidToBcp47(l);
        next[l] = !from || !to ? 'no-code' : await ENGINES[engine].availability(from, to);
      }
      if (live) setAvail(next);
    })();
    return () => {
      live = false;
    };
  }, [open, source, engine, languages]);

  const plan = React.useMemo(
    () => planAutoTranslation(scope === 'selected' ? items : rows, { scope, sourceLanguage: source, targetLanguages: Array.from(targets), selectedIds, valueOf }),
    [scope, items, rows, source, targets, selectedIds, valueOf],
  );

  const blockedByConsent = engine === 'mymemory' && !webConsent;
  const run = async () => {
    abort.current = new AbortController();
    setRunning(true);
    setOutcome(null);
    try {
      const r = await runAutoTranslation(plan.jobs, {
        engine: ENGINES[engine],
        sourceLanguage: source,
        signal: abort.current.signal,
        onProgress: ({ done, total, target, downloading }) =>
          setProgress(downloading !== undefined && downloading < 1 ? `Downloading ${languageName(target)} language model ${Math.round(downloading * 100)}%` : `Translating ${languageName(target)} · ${done} of ${total}`),
      });
      onApply(r);
      setOutcome(r);
      if (!r.failed.length && !r.cancelled) onOpenChange(false);
    } finally {
      setRunning(false);
      setProgress('');
      abort.current = null;
    }
  };

  const toggleTarget = (l: number, v: boolean) => {
    const s = new Set(targets);
    if (v) s.add(l);
    else s.delete(l);
    setTargets(s);
  };

  const scopeOptions: { value: AutoScope; label: string; hint: string; disabled?: boolean }[] = [
    { value: 'untranslated', label: 'Untranslated only', hint: `Empty labels in the ${rows.length.toLocaleString()} rows of ${place}` },
    { value: 'all', label: 'All', hint: `Every label in ${place}, overwriting existing translations` },
    { value: 'selected', label: `Selected rows (${selectedCount})`, hint: 'Rows ticked in the table, overwriting existing translations', disabled: !selectedIds.size },
  ];

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) abort.current?.abort();
        onOpenChange(v);
      }}
      title="Auto-translate labels"
      description={`Machine translations go into your unsaved edits. Review them, then use ${saveStep}`}
      footer={
        <>
          {progress && <span className="mr-auto flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin" />{progress}</span>}
          {running ? (
            <Button variant="outline" onClick={() => abort.current?.abort()}>Stop</Button>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          )}
          <Button disabled={running || !plan.jobs.length || blockedByConsent} onClick={() => void run()}>
            Translate {plan.jobs.length.toLocaleString()} label{plan.jobs.length === 1 ? '' : 's'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <fieldset className="space-y-2" disabled={running}>
          <legend className="mb-2 text-[12px] font-medium text-muted-foreground">What to translate</legend>
          {scopeOptions.map((o) => (
            <label key={o.value} className={cn('flex cursor-pointer items-start gap-2 text-[13px]', o.disabled && 'cursor-not-allowed opacity-50')}>
              <input type="radio" name="auto-scope" className="mt-1 accent-[hsl(var(--primary))]" checked={scope === o.value} disabled={o.disabled} onChange={() => setScope(o.value)} />
              <span>
                {o.label}
                <span className="block text-[12px] text-muted-foreground">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="space-y-2" disabled={running}>
          <legend className="mb-2 text-[12px] font-medium text-muted-foreground">Languages</legend>
          <div className="flex items-center gap-3 text-[13px]">
            <span className="w-12 text-muted-foreground">From</span>
            <Select className="w-64" value={source} onChange={(e) => setSource(Number(e.target.value))} aria-label="Source language">
              {languages.map((l) => <option key={l} value={l}>{languageName(l)} ({l}){l === baseLanguage ? ' · base' : ''}</option>)}
            </Select>
          </div>
          <div className="flex items-start gap-3 text-[13px]">
            <span className="w-12 pt-1 text-muted-foreground">To</span>
            <div className="flex-1 space-y-1">
              {languages.filter((l) => l !== source).map((l) => (
                <div key={l} className="flex items-center justify-between gap-3">
                  <Checkbox checked={targets.has(l)} onChange={(v) => toggleTarget(l, v)} label={`${languageName(l)} (${l})`} />
                  <span className={cn('text-[12px]', avail[l] === 'unavailable' || avail[l] === 'no-code' ? 'text-warning' : 'text-muted-foreground')}>{avail[l] ? AVAIL_TEXT[avail[l]] : '…'}</span>
                </div>
              ))}
              {languages.length < 2 && <span className="text-[12px] text-muted-foreground">Only one language is provisioned in this environment</span>}
            </div>
          </div>
        </fieldset>

        <fieldset className="space-y-2" disabled={running}>
          <legend className="mb-2 text-[12px] font-medium text-muted-foreground">Translator</legend>
          <label className={cn('flex cursor-pointer items-start gap-2 text-[13px]', !chromeOk && 'cursor-not-allowed opacity-50')}>
            <input type="radio" name="auto-engine" className="mt-1 accent-[hsl(var(--primary))]" checked={engine === 'chrome'} disabled={!chromeOk} onChange={() => setEngine('chrome')} />
            <span>
              {ENGINE_LABELS.chrome}
              <span className="block text-[12px] text-muted-foreground">
                {chromeOk ? 'Free and private: runs on this computer, labels never leave the browser. Chrome downloads each language model once' : 'Not available in this browser. Needs Chrome 138 or later on desktop'}
              </span>
            </span>
          </label>
          <label className="flex cursor-pointer items-start gap-2 text-[13px]">
            <input type="radio" name="auto-engine" className="mt-1 accent-[hsl(var(--primary))]" checked={engine === 'mymemory'} onChange={() => setEngine('mymemory')} />
            <span>
              {ENGINE_LABELS.mymemory}
              <span className="block text-[12px] text-muted-foreground">Free public service, about 5,000 characters a day without an account. Labels up to 500 bytes</span>
            </span>
          </label>
          {engine === 'mymemory' && (
            <div className="ml-6">
              <Checkbox checked={webConsent} onChange={setWebConsent} label={<span className="text-[12px]">Send these labels to api.mymemory.translated.net, a third-party service</span>} />
            </div>
          )}
        </fieldset>

        <div className="rounded-md border border-border bg-secondary px-3 py-2 font-mono text-[12px] text-muted-foreground">
          <span className="text-foreground">{plan.jobs.length.toLocaleString()}</span> labels · {plan.uniqueTexts.toLocaleString()} unique texts · {plan.characters.toLocaleString()} characters
          {plan.noSource > 0 && <> · {plan.noSource.toLocaleString()} rows without {languageName(source)} text skipped</>}
          {plan.readOnly > 0 && <> · {plan.readOnly.toLocaleString()} read-only skipped</>}
        </div>

        {outcome && (outcome.failed.length > 0 || outcome.cancelled) && (
          <Notice tone="warning" title={`${outcome.translated.toLocaleString()} translated${outcome.failed.length ? `, ${outcome.failed.length.toLocaleString()} failed` : ''}${outcome.cancelled ? ', stopped early' : ''}`}>
            {outcome.failed.slice(0, 30).map((f, i) => <div key={i} className="text-xs"><b>{f.context}</b> ({languageName(f.target)}): {f.error}</div>)}
            {outcome.failed.length > 30 && <div className="text-xs">…and {outcome.failed.length - 30} more</div>}
          </Notice>
        )}
      </div>
    </Dialog>
  );
}
