import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import type { Locale } from '../i18n';
import { IconButton, t } from './ui';
import { overlayAttributes, useOverlayClosing, useOverlayPresence } from './overlay';

const focusableSelector = [
  'a[href]',
  'button:not(:disabled)',
  'input:not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export type DrawerProps = {
  open: boolean;
  title: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  locale?: Locale;
  contentScrollKey?: string | number;
  initialFocusSelector?: string;
};

export const Drawer = ({
  open,
  title,
  className = '',
  onClose,
  children,
  footer,
  locale = 'zh-CN',
  contentScrollKey,
  initialFocusSelector,
}: DrawerProps) => {
  const titleId = useId();
  const panelRef = useRef<HTMLDialogElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const parentClosing = useOverlayClosing();
  const { content, closing } = useOverlayPresence(open ? { title, children, footer } : null);
  const active = open && !parentClosing;
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(() => (
    document.querySelector<HTMLElement>('[data-drawer-host]') ?? document.body
  ));

  useEffect(() => {
    if (!active) {
      const returnFocus = returnFocusRef.current;
      returnFocusRef.current = null;
      if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
      return undefined;
    }

    if (!returnFocusRef.current) {
      returnFocusRef.current = document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const initialFocus = initialFocusSelector
      ? panelRef.current?.querySelector<HTMLElement>(initialFocusSelector)
      : null;
    (initialFocus ?? panelRef.current)
      ?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent): void => {
      const focusedDialog = document.activeElement?.closest('dialog[open]');
      if (event.defaultPrevented || focusedDialog && focusedDialog !== panelRef.current) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panelRef.current) return;
      const focusable = [...panelRef.current.querySelectorAll<HTMLElement>(focusableSelector)];
      if (!focusable.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [initialFocusSelector, active, portalTarget]);

  useLayoutEffect(() => {
    if (!open) return;
    const nextTarget = document.querySelector<HTMLElement>('[data-drawer-host]') ?? document.body;
    setPortalTarget((currentTarget) => currentTarget === nextTarget ? currentTarget : nextTarget);
  }, [open, portalTarget]);

  useLayoutEffect(() => {
    if (open && contentRef.current) contentRef.current.scrollTop = 0;
  }, [contentScrollKey, open]);

  if (!content) return null;
  if (!portalTarget) return null;

  return createPortal(
    <div className="ui-drawer-root" {...overlayAttributes(closing || parentClosing)}>
      <button
        type="button"
        className="ui-drawer__backdrop ui-dialog-backdrop"
        data-testid="drawer-backdrop"
        aria-label={t(locale, '关闭弹窗', 'Close dialog')}
        onClick={onClose}
      />
      <dialog
        ref={panelRef}
        open
        className={`ui-dialog ui-dialog--drawer ${className}`}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="ui-drawer__heading">
          <h2 id={titleId}>{content.title}</h2>
          <IconButton name="x" label={t(locale, '关闭', 'Close')} onClick={onClose} />
        </header>
        <div ref={contentRef} className="ui-drawer__content">{content.children}</div>
        {content.footer ? <div className="ui-drawer__footer">{content.footer}</div> : null}
      </dialog>
    </div>,
    portalTarget,
  );
};
