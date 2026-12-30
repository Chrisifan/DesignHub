import { cloneElement, createContext, useContext, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import './overlay.css';

const exitDurationMs = 160;
const OverlayClosing = createContext(false);

export const useOverlayPresence = <T,>(value: T | null | undefined) => {
  const last = useRef<T | null>(null);
  const [leaving, setLeaving] = useState(false);
  const open = value != null;
  const animate = typeof Element.prototype.animate === 'function' && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  useLayoutEffect(() => {
    if (value != null) {
      last.current = value;
      return;
    }
    if (last.current == null || !animate) {
      last.current = null;
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const timer = window.setTimeout(() => {
      last.current = null;
      setLeaving(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [value, animate]);
  // Keep the last frame for the exit transition, including image URLs and labels.
  return { content: value ?? (animate && (leaving || last.current != null) ? last.current : null), closing: !open };
};

export const useOverlayClosing = () => useContext(OverlayClosing);

export const overlayAttributes = (closing: boolean) => ({
  'data-overlay-state': closing ? 'closing' : 'open',
  'aria-hidden': closing || undefined,
  inert: closing || undefined,
});

export const OverlayPresence = ({ children }: { children: ReactElement | false | null | undefined }) => {
  const parentClosing = useOverlayClosing();
  const { content, closing } = useOverlayPresence(children || null);
  return content && <OverlayClosing.Provider value={closing || parentClosing}>{content}</OverlayClosing.Provider>;
};

export const PopoverPresence = ({ children }: { children: ReactElement | false | null | undefined }) => {
  const parentClosing = useOverlayClosing();
  const { content, closing } = useOverlayPresence(children || null);
  return content && cloneElement(content as ReactElement<ReturnType<typeof overlayAttributes>>, overlayAttributes(closing || parentClosing));
};

export const LoadingIndicator = ({ children, centered = false }: { children?: ReactNode; centered?: boolean }) => (
  <span className={centered ? 'overlay-loading overlay-loading--centered' : 'overlay-loading'} role={children ? 'status' : undefined}>
    <span className="overlay-spinner" aria-hidden="true" />
    {children && <span>{children}</span>}
  </span>
);
