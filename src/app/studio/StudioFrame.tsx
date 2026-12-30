import { useEffect, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react';
import { StudioSidebar } from './StudioSidebar';
import { SIDEBAR_WIDTH } from './sidebar-resize-runtime';
import { readPaneWidth, savePaneWidth } from './use-pane-resize';

type StudioFrameProps = Omit<ComponentProps<typeof StudioSidebar>, 'collapsed' | 'width' | 'onCollapsedChange' | 'onWidthChange'> & {
  children: ReactNode;
};

export const StudioFrame = ({ children, ...sidebar }: StudioFrameProps) => {
  const projectId = sidebar.selected?.id;
  const [homeCollapsed, setHomeCollapsed] = useState(() => {
    try { return localStorage.getItem('designhub.sidebar.collapsed') === 'true'; } catch { return false; }
  });
  const [projectCollapsed, setProjectCollapsed] = useState(true);
  const [width, setWidth] = useState(() => readPaneWidth('designhub.sidebar.width', SIDEBAR_WIDTH.default, SIDEBAR_WIDTH.min, SIDEBAR_WIDTH.max));
  useEffect(() => { setProjectCollapsed(true); }, [projectId]);
  const collapsed = projectId ? projectCollapsed : homeCollapsed;

  const changeCollapsed = (next: boolean): void => {
    if (projectId) {
      setProjectCollapsed(next);
      return;
    }
    setHomeCollapsed(next);
    try { localStorage.setItem('designhub.sidebar.collapsed', String(next)); } catch { /* Keep the local preference. */ }
  };

  return (
    <div className={`studio studio-frame${collapsed ? ' is-sidebar-collapsed' : ''}${projectId ? ' is-project-open' : ''}`}
      data-native-controls={sidebar.mac ? 'left' : 'right'} style={{ '--sidebar-width': `${width}px` } as CSSProperties}>
      <StudioSidebar {...sidebar} collapsed={collapsed} width={width} onCollapsedChange={changeCollapsed}
        onWidthChange={(next) => { setWidth(next); savePaneWidth('designhub.sidebar.width', next); }} />
      {children}
    </div>
  );
};
