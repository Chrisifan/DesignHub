import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

export const usePaneResize = (width: number, onChange: (width: number) => void, min: number, max: number) => {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const change = (value: number): void => onChange(Math.min(max, Math.max(min, Math.round(value))));
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      if (event.button !== 0) return;
      drag.current = { x: event.clientX, width };
      event.currentTarget.setPointerCapture(event.pointerId);
      event.preventDefault();
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      if (drag.current) change(drag.current.width + event.clientX - drag.current.x);
    },
    onPointerUp: (): void => { drag.current = null; },
    onPointerCancel: (): void => { drag.current = null; },
    onLostPointerCapture: (): void => { drag.current = null; },
    onKeyDown: (event: KeyboardEvent<HTMLElement>): void => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        change(width + (event.key === 'ArrowLeft' ? -16 : 16));
      }
    },
  };
};

export const observePaneSize = (pane: HTMLElement, measure: () => void, preview?: (frame: Element) => void): (() => void) => {
  const frame = pane.closest('.studio-frame');
  const resizeAttribute = 'data-sidebar-resizing';
  // CSS follows the handle live. Commit the canvas buffer and chat limits once the sidebar settles.
  const update = () => {
    if (frame?.hasAttribute(resizeAttribute)) preview?.(frame);
    else measure();
  };
  const sidebar = frame && typeof MutationObserver !== 'undefined' ? new MutationObserver(update) : null;
  if (frame) sidebar?.observe(frame, { attributes: true, attributeFilter: [resizeAttribute] });
  const size = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
  if (size) size.observe(pane);
  else window.addEventListener('resize', update);
  update();
  return () => {
    size?.disconnect();
    sidebar?.disconnect();
    if (!size) window.removeEventListener('resize', update);
  };
};

export const readPaneWidth = (key: string, fallback: number, min: number, max: number): number => {
  try {
    const stored = Number(localStorage.getItem(key));
    return stored > 0 && Number.isFinite(stored) ? Math.min(max, Math.max(min, stored)) : fallback;
  } catch { return fallback; }
};

export const savePaneWidth = (key: string, value: number): void => {
  try { localStorage.setItem(key, String(value)); } catch { /* Use the in-memory value. */ }
};
