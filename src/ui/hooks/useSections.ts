import * as React from 'react';

/**
 * Collapsed / expanded state of the tool sections (sidebar and home page), remembered between visits.
 * Each place keeps its own state: collapsing the sidebar does not collapse the home page.
 */
const KEY = (scope: string) => `ppsc.sections.${scope}`;

function read(scope: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY(scope)) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export interface SectionState {
  isCollapsed: (name: string) => boolean;
  toggle: (name: string) => void;
  expandAll: () => void;
  collapseAll: () => void;
  /** Every section is collapsed / every section is expanded. */
  allCollapsed: boolean;
  allExpanded: boolean;
}

export function useSections(scope: string, all: readonly string[]): SectionState {
  const [collapsed, setCollapsed] = React.useState<string[]>(() => read(scope));
  const save = React.useCallback((next: string[]) => {
    setCollapsed(next);
    try { localStorage.setItem(KEY(scope), JSON.stringify(next)); } catch { /* storage unavailable: state lasts for this visit */ }
  }, [scope]);
  const has = React.useMemo(() => new Set(collapsed), [collapsed]);
  return {
    isCollapsed: (n) => has.has(n),
    toggle: (n) => save(has.has(n) ? collapsed.filter((x) => x !== n) : [...collapsed, n]),
    expandAll: () => save([]),
    collapseAll: () => save([...all]),
    allCollapsed: all.length > 0 && all.every((n) => has.has(n)),
    allExpanded: all.every((n) => !has.has(n)),
  };
}
