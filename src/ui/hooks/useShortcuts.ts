import { useEffect } from 'react';
import { useAppStore } from '../state/appStore';

/** Match a keyboard event against "mod+alt+k" style bindings (mod = Ctrl or ⌘). */
export function matchesShortcut(e: KeyboardEvent, binding: string): boolean {
  const parts = binding.toLowerCase().split('+').filter(Boolean);
  const key = parts.pop();
  if (!key) return false;
  const mods = new Set(parts);
  const isMac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform);
  const modPressed = isMac ? e.metaKey : e.ctrlKey;
  if (mods.has('mod') !== modPressed) return false;
  if (mods.has('ctrl') && !e.ctrlKey) return false;
  if (mods.has('alt') !== e.altKey) return false;
  if (mods.has('shift') !== e.shiftKey) return false;
  const k = e.key.toLowerCase();
  const code = e.code.toLowerCase();
  return k === key || code === `key${key}` || code === `digit${key}`;
}

export function useShortcuts(handlers: Record<string, () => void>) {
  const shortcuts = useAppStore((s) => s.settings.shortcuts);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      for (const sc of shortcuts) {
        if (handlers[sc.id] && matchesShortcut(e, sc.keys)) {
          e.preventDefault();
          handlers[sc.id]();
          return;
        }
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [shortcuts, handlers]);
}

/** Apply theme, text size and density to <html>; also follows the system theme when chosen. */
export function useThemeClass() {
  const theme = useAppStore((s) => s.settings.theme);
  const display = useAppStore((s) => s.settings.display);
  useEffect(() => {
    document.documentElement.dataset.text = display.textSize;
    document.documentElement.dataset.density = display.density;
  }, [display]);
  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.classList.toggle('light', !dark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}
