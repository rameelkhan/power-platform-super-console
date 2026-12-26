import type { PageOperation } from '../types/messages';

export type ToggleId = 'blur' | 'highlight' | 'collapse' | 'logicalNames' | 'godMode';
export type ToggleState = Record<ToggleId, boolean> & { hasForm: boolean; error?: string; collapsedTabs?: number; collapsedSections?: number };

export interface QuickToggle { id: ToggleId; label: string; hint: string; needsForm: boolean }

export const QUICK_TOGGLES: QuickToggle[] = [
  { id: 'blur', label: 'Blur field values', hint: 'For demos and screenshots. Check the page before you share it.', needsForm: false },
  { id: 'highlight', label: 'Highlight unsaved fields', hint: 'Outlines every field changed since the last save.', needsForm: true },
  { id: 'collapse', label: 'Collapse the form', hint: 'Folds tabs or sections to their headings.', needsForm: true },
  { id: 'logicalNames', label: 'Logical names', hint: 'Shows column names instead of labels.', needsForm: false },
  { id: 'godMode', label: 'GOD Mode', hint: 'Shows and unlocks every field on this form.', needsForm: true },
];

/** Runs a page operation in the Dynamics 365 tab. Both the rail (content script) and the React screens provide one. */
export type PageRunner = <T>(op: PageOperation, args?: unknown[]) => Promise<T>;

export const activeToggles = (s: ToggleState | null | undefined): ToggleId[] => (s ? QUICK_TOGGLES.filter((t) => s[t.id]).map((t) => t.id) : []);

export const readToggles = (run: PageRunner) => run<ToggleState>('tweaks', ['state']);

/** Switch one toggle and return what the page reports afterwards (never what was asked for). */
export async function setToggle(run: PageRunner, id: ToggleId, on: boolean): Promise<ToggleState> {
  let error: string | undefined;
  if (id === 'logicalNames') error = (await run<{ error?: string }>('toggleLogicalNames', [on]))?.error;
  else if (id === 'godMode') error = (await run<{ error?: string }>('godMode', [on]))?.error;
  else return run<ToggleState>('tweaks', ['set', id, on]);
  const state = await readToggles(run);
  return error ? { ...state, error } : state;
}

/** Everything back to normal. Continues past a toggle that fails and reports it. */
export async function allTogglesOff(run: PageRunner): Promise<ToggleState> {
  const errors: string[] = [];
  for (const id of activeToggles(await readToggles(run))) {
    try {
      const r = await setToggle(run, id, false);
      if (r.error) errors.push(r.error);
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  const state = await readToggles(run);
  return errors.length ? { ...state, error: errors.join(' ') } : state;
}
