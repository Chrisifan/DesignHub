import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';

import { getMessages, type Locale } from '../i18n';
import type { View } from './types';
import { Icon, t } from './ui';

type StudioUserMenuProps = {
  locale: Locale;
  operatorName: string;
  avatarDataUrl?: string | null;
  currentView: View;
  onNavigate: (view: View) => void;
  onImportProject: () => void;
  importDisabled?: boolean;
  onOpenTaskRepair?: () => void;
  sidebar?: boolean;
};

type MenuItem = {
  view: View;
  icon: string;
  zh: string;
  en: string;
};

const groups: Array<{ zh: string; en: string; items: MenuItem[] }> = [
  {
    zh: '创作',
    en: 'Create',
    items: [
      { view: 'designers', icon: 'users', zh: '设计师', en: 'Designers' },
      { view: 'assets', icon: 'image', zh: '素材库', en: 'Assets' },
    ],
  },
  {
    zh: '模型',
    en: 'Models',
    items: [
      { view: 'connections', icon: 'plug', zh: '模型连接', en: 'Connections' },
      { view: 'tasks', icon: 'clock', zh: '模型任务', en: 'Model tasks' },
    ],
  },
  {
    zh: '批量工具',
    en: 'Batch tools',
    items: [
      { view: 'image-tool-remove-background', icon: 'wand-sparkles', zh: '去除背景', en: 'Remove background' },
      { view: 'image-tool-upscale', icon: 'image', zh: '放大图像', en: 'Upscale image' },
      { view: 'image-tool-resize', icon: 'maximize-2', zh: '尺寸转换', en: 'Resize' },
      { view: 'image-tool-format-convert', icon: 'file-image', zh: '格式转换', en: 'Format conversion' },
    ],
  },
  {
    zh: '管理',
    en: 'Manage',
    items: [
      { view: 'storage', icon: 'hard-drive', zh: '废纸篓与备份', en: 'Trash & backups' },
      { view: 'settings', icon: 'settings', zh: '设置', en: 'Settings' },
    ],
  },
];

export const StudioUserMenu = ({
  locale,
  operatorName,
  avatarDataUrl = null,
  currentView,
  onNavigate,
  onImportProject,
  importDisabled = false,
  onOpenTaskRepair,
  sidebar = false,
}: StudioUserMenuProps) => {
  const [open, setOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const openMenu = (): void => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    setMenuMounted(true);
    setOpen(true);
  };
  const closeMenu = (): void => {
    setOpen(false);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setMenuMounted(false);
      closeTimerRef.current = undefined;
    }, 160);
  };

  const menuItems = (): HTMLButtonElement[] => (
    [...(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  );
  const closeAndRestoreFocus = (): void => {
    closeMenu();
    triggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    queueMicrotask(() => menuItems()[0]?.focus({ preventScroll: true }));
    const closeOutside = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) closeMenu();
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') closeAndRestoreFocus();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  const chooseView = (view: View): void => {
    triggerRef.current?.focus({ preventScroll: true });
    onNavigate(view);
    closeMenu();
  };
  const chooseAction = (action: () => void): void => {
    triggerRef.current?.focus({ preventScroll: true });
    action();
    closeMenu();
  };
  const avatarText = (operatorName.trim() || 'S').slice(0, 1).toUpperCase();
  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const items = menuItems();
    if (!items.length) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestoreFocus();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = items.findIndex((item) => item === document.activeElement);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? items.length - 1
        : event.key === 'ArrowDown'
          ? (currentIndex + 1 + items.length) % items.length
          : (currentIndex - 1 + items.length) % items.length;
    items[nextIndex]?.focus({ preventScroll: true });
  };

  return (
    <div className={`studio-user-menu${sidebar ? ' studio-user-menu--sidebar' : ''}`} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="studio-user-menu__trigger"
        aria-label={t(locale, '打开用户菜单', 'Open user menu')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          openMenu();
          queueMicrotask(() => {
            const items = menuItems();
            items[event.key === 'ArrowUp' ? items.length - 1 : 0]?.focus({ preventScroll: true });
          });
        }}
      >
        {avatarDataUrl ? <img className="operator-avatar operator-avatar--image" src={avatarDataUrl} alt={t(locale, '用户头像', 'User avatar')} /> : <span className="operator-avatar">{avatarText}</span>}
        {sidebar && <><span className="studio-user-menu__name">{operatorName || t(locale, '本地用户', 'Local user')}</span><Icon name="chevron-down" size={14} /></>}
      </button>
      {menuMounted ? (
        <div className={`ui-menu-surface ui-menu-surface--animated studio-user-menu__popover ${open ? 'is-open' : 'is-closed'}`} role="menu" aria-hidden={open ? undefined : true} onKeyDown={onMenuKeyDown}>
          {groups.map((group) => (
            <div className="studio-user-menu__group" key={group.en}>
              <p>{t(locale, group.zh, group.en)}</p>
              {group.items.map((item) => (
                <button
                  type="button"
                  role="menuitem"
                  aria-current={item.view === currentView ? 'page' : undefined}
                  key={item.view}
                  onClick={() => chooseView(item.view)}
                >
                  <Icon name={item.icon} size={16} />
                  <span>{t(locale, item.zh, item.en)}</span>
                  {item.view === currentView ? <Icon name="check" size={14} /> : null}
                </button>
              ))}
              {group.en === 'Manage' && <button type="button" role="menuitem" onClick={() => chooseAction(() => onOpenTaskRepair?.())}>
                <Icon name="settings" size={16} /><span>{getMessages(locale).taskRepairTitle}</span>
              </button>}
            </div>
          ))}
          <div className="studio-user-menu__group studio-user-menu__group--actions">
            <button
              type="button"
              role="menuitem"
              disabled={importDisabled}
              onClick={() => chooseAction(onImportProject)}
            >
              <Icon name="upload" size={16} />
              <span>{t(locale, '导入项目包', 'Import project package')}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
