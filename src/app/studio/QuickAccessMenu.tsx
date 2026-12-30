import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../i18n';
import { Icon, IconButton, t } from './ui';
import { PopoverPresence } from './overlay';

export type QuickAccessCount = 5 | 8 | 12 | 'all';
const counts: QuickAccessCount[] = [5, 8, 12, 'all'];

export const readQuickAccessCount = (): QuickAccessCount => {
  try {
    const value = localStorage.getItem('designhub.sidebar.project-count');
    if (value === 'all') return 'all';
    const number = Number(value);
    if (number === 5 || number === 8 || number === 12) return number;
  } catch { /* Use the default when preferences are unavailable. */ }
  return 8;
};

export const QuickAccessMenu = ({ locale, value, collapsed, onChange }: {
  locale: Locale; value: QuickAccessCount; collapsed: boolean; onChange: (count: QuickAccessCount) => void;
}) => {
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const trigger = (): HTMLButtonElement | null => root.current?.querySelector('button') ?? null;
  const close = (restoreFocus = false): void => {
    setOpen(false);
    if (restoreFocus) trigger()?.focus({ preventScroll: true });
  };
  const options = (): HTMLButtonElement[] => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [])];
  useLayoutEffect(() => {
    if (!open) return;
    const place = (): void => {
      const anchor = trigger()?.getBoundingClientRect();
      const box = menu.current?.getBoundingClientRect();
      if (!anchor || !box) return;
      const sidebarEdge = root.current?.closest('.studio-sidebar')?.getBoundingClientRect().right ?? anchor.right;
      setPosition({
        left: Math.max(8, Math.min(collapsed ? sidebarEdge + 8 : anchor.right - box.width, window.innerWidth - box.width - 8)),
        top: Math.max(8, Math.min(collapsed ? anchor.top : anchor.bottom + 5, window.innerHeight - box.height - 8)),
      });
    };
    place();
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, collapsed]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (!root.current?.contains(target) && !menu.current?.contains(target)) close();
    };
    const escape = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); event.stopPropagation(); close(true);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = options();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Tab') { close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  };
  return <div ref={root} className={`quick-access-menu${open ? ' is-open' : ''}`} onKeyDown={(event) => {
    if (event.target === trigger() && event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); }
  }}>
    <IconButton name="sliders-horizontal" iconSize={16} label={t(locale, '快速访问设置', 'Quick access settings')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((current) => !current)} />
    {createPortal(<PopoverPresence>{open && <div ref={menu} className="ui-menu-surface quick-access-menu__popover" role="menu" aria-label={t(locale, '显示项目数量', 'Projects shown')} style={position} onKeyDown={onKeyDown}>
      <p>{t(locale, '显示项目数量', 'Projects shown')}</p>
      {counts.map((count) => <button type="button" role="menuitemradio" key={count} aria-checked={value === count} onClick={() => { onChange(count); close(true); }}>
        <span>{count === 'all' ? t(locale, '全部', 'All') : t(locale, `${count} 个项目`, `${count} projects`)}</span>{value === count && <Icon name="check" size={14} />}
      </button>)}
    </div>}</PopoverPresence>, document.body)}
  </div>;
};
