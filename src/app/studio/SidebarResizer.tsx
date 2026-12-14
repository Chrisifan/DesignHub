import { useLayoutEffect, useRef } from 'react';
import type { Locale } from '../i18n';
import { mountSidebarResize, SIDEBAR_WIDTH } from './sidebar-resize-runtime';
import { t } from './ui';

type Props = { locale: Locale; width: number; collapsed: boolean; onWidthChange: (width: number) => void; onCollapsedChange: (collapsed: boolean) => void };

export const SidebarResizer = ({ locale, ...options }: Props) => {
  const handle = useRef<HTMLDivElement>(null);
  const runtime = useRef<ReturnType<typeof mountSidebarResize> | null>(null);
  const initialOptions = useRef(options);
  useLayoutEffect(() => {
    const element = handle.current!;
    const frame = element.closest<HTMLElement>('.studio-frame')!;
    const mounted = mountSidebarResize(element, frame, initialOptions.current);
    runtime.current = mounted;
    return () => { mounted.destroy(); runtime.current = null; };
  }, []);
  useLayoutEffect(() => { runtime.current?.update(options); }, [options.width, options.collapsed, options.onWidthChange, options.onCollapsedChange]);
  return <div ref={handle} className="studio-sidebar__resizer" role="separator" tabIndex={0}
    aria-label={t(locale, '调整侧栏宽度', 'Resize sidebar')} aria-orientation="vertical"
    aria-valuemin={SIDEBAR_WIDTH.collapsed} aria-valuemax={SIDEBAR_WIDTH.max} aria-valuenow={options.collapsed ? SIDEBAR_WIDTH.collapsed : options.width}>
    <svg viewBox="0 0 80 160" aria-hidden="true" opacity="0"><path /><path /></svg>
  </div>;
};
