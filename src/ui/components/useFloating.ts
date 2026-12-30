import * as React from 'react';

/**
 * Places a popup next to its box, above scrolling panels. It follows the box and opens upwards when there is more room.
 * Render the popup into `host` with `position: fixed`. In a dialog the host is that dialog, which otherwise keeps the
 * mouse and the focus away from the popup.
 */
export function useFloating(open: boolean, box: React.RefObject<HTMLElement>, { minWidth, maxWidth, maxHeight, comfortable }: { minWidth: number; maxWidth?: number; maxHeight: number; /** Room below that is enough to stay below. */ comfortable: number }) {
  const [host, setHost] = React.useState<HTMLElement | null>(null);
  const [place, setPlace] = React.useState<React.CSSProperties>({});
  React.useLayoutEffect(() => {
    if (!open) return;
    const dialog = box.current!.closest<HTMLElement>('[role=dialog]');
    setHost(dialog ?? document.body);
    const update = () => {
      if (!box.current) return;
      // A dialog is moved with a transform, so positions inside it count from its own edge.
      const d = dialog?.getBoundingClientRect();
      const from = d && dialog ? { left: d.left + dialog.clientLeft, top: d.top + dialog.clientTop, bottom: d.bottom - dialog.clientTop } : { left: 0, top: 0, bottom: window.innerHeight };
      const r = box.current.getBoundingClientRect();
      const width = Math.min(Math.max(r.width, minWidth), maxWidth ?? Infinity, window.innerWidth - 16);
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12;
      const up = below < comfortable && above > below;
      setPlace({ width, left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)) - from.left, maxHeight: Math.max(120, Math.min(maxHeight, up ? above : below)), ...(up ? { bottom: from.bottom - r.top + 4 } : { top: r.bottom + 4 - from.top }) });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [open, box, minWidth, maxWidth, maxHeight, comfortable]);
  return { host, place };
}
