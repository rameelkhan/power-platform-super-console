/**
 * CRM tabs that did not answer. The browser freezes tabs in the background, and finding that out takes seconds, so it is
 * remembered for a while: otherwise every single request would wait for the same tab again.
 */
const FORGET_AFTER_MS = 60_000;
const asleep = new Map<number, number>();

export const SleepingTabs = {
  mark: (id: number) => void asleep.set(id, Date.now()),
  /** The tab answered, was opened, loaded or closed. */
  clear: (id: number) => void asleep.delete(id),
  has(tab: chrome.tabs.Tab): boolean {
    // Chrome 132 and later say it themselves.
    if ((tab as { frozen?: boolean }).frozen) return true;
    const at = asleep.get(tab.id!);
    return at !== undefined && Date.now() - at < FORGET_AFTER_MS;
  },
};
