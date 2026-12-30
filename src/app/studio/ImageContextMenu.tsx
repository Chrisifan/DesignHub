import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../i18n';
import { Icon, t } from './ui';
import { overlayAttributes, useOverlayClosing } from './overlay';

export type ImageMenuAction = { id: string; label: string; icon: string; disabled?: boolean; separator?: boolean; destructive?: boolean; run: () => void };
export const ImageContextMenu = ({ locale, title, point, actions, onClose, menuLabel }: { locale: Locale; title: string; point: { x: number; y: number }; actions: ImageMenuAction[]; onClose: () => void; menuLabel?: string }) => {
  const root = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(point);
  const closing = useOverlayClosing();
  useLayoutEffect(() => {
    const menu = root.current;
    if (!menu || closing) return;
    const bounds = menu.getBoundingClientRect();
    setPosition({ x: Math.max(8, Math.min(point.x, window.innerWidth - bounds.width - 8)), y: Math.max(8, Math.min(point.y, window.innerHeight - bounds.height - 8)) });
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    menu.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')?.focus({ preventScroll: true });
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [point.x, point.y, closing]);
  useEffect(() => {
    if (closing) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    const dismiss = () => onClose();
    const scroll = (event: Event) => { if (!root.current?.contains(event.target as Node)) onClose(); };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', dismiss);
    window.addEventListener('scroll', scroll, true);
    return () => { window.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', dismiss); window.removeEventListener('scroll', scroll, true); };
  }, [onClose, closing]);
  return createPortal(<div ref={root} role="menu" {...overlayAttributes(closing)} aria-label={menuLabel ?? t(locale, '图片操作', 'Image actions')} className="image-context-menu" style={{ left: position.x, top: position.y }} onContextMenu={(event) => event.preventDefault()} onKeyDown={(event) => {
    if (event.key === 'Escape' || event.key === 'Tab') { if (event.key === 'Escape') event.preventDefault(); event.stopPropagation(); onClose(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <div className="image-context-menu-title">{title}</div>
    {actions.map((action) => <div key={action.id}>{action.separator && <div role="separator" className="image-context-menu-separator" />}<button type="button" role="menuitem" className={action.destructive ? 'is-destructive' : undefined} disabled={action.disabled} onClick={() => { onClose(); action.run(); }}><Icon name={action.icon} size={16} /><span>{action.label}</span></button></div>)}
  </div>, document.body);
};
