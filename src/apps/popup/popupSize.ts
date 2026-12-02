import type { PpscSettings } from '../../shared/types/settings';

/** Chrome hard limits for action popups. */
export const POPUP_MAX = { width: 800, height: 600 };
export const POPUP_MIN = { width: 360, height: 420 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * Popup size from the screen resolution (auto) or the user's custom size.
 * Chrome caps action popups at 800×600 — for anything larger (or freely
 * resizable) PPSC offers the detached window.
 */
export function computePopupSize(popup: PpscSettings['popup'], screen: { availWidth: number; availHeight: number }): { width: number; height: number } {
  if (popup.mode === 'custom') {
    return { width: clamp(popup.width, POPUP_MIN.width, POPUP_MAX.width), height: clamp(popup.height, POPUP_MIN.height, POPUP_MAX.height) };
  }
  return {
    width: clamp(screen.availWidth * 0.3, 420, POPUP_MAX.width),
    height: clamp(screen.availHeight * 0.8, POPUP_MIN.height, POPUP_MAX.height),
  };
}

/** Apply an explicit size to <html>/<body> (a popup's viewport follows its document size). */
export function applyPopupSize(size: { width: number; height: number }) {
  for (const el of [document.documentElement, document.body]) {
    el.style.width = `${size.width}px`;
    el.style.height = `${size.height}px`;
  }
}

/** Detached window: fill the (user-resizable) window. */
export function applyDetachedLayout() {
  for (const el of [document.documentElement, document.body]) {
    el.style.width = '100vw';
    el.style.height = '100vh';
    el.style.minWidth = '320px';
    el.style.minHeight = '0';
  }
}
