import { AppUpdateNotice } from '../updates/AppUpdateNotice';
import { BrandLogo } from '../shell/BrandLogo';
import { useEffect, useState, type ReactNode } from 'react';
import type { Locale } from '../i18n';
import type { Project, View } from './types';
import { Icon, IconButton, Modal, t } from './ui';
import { ProjectCoverImage } from './ProjectCoverImage';
import { ProjectActivityBadge, projectActivityLabel } from './ProjectActivity';
import type { ProjectActivities } from './use-project-activity';
import { usePaneResize } from './use-pane-resize';
import { QuickAccessMenu, readQuickAccessCount, type QuickAccessCount } from './QuickAccessMenu';

const sections: { view: View; icon: string; zh: string; en: string }[] = [
  { view: 'assets', icon: 'image', zh: '素材库', en: 'Library' },
  { view: 'designers', icon: 'users', zh: '设计师', en: 'Designers' },
  { view: 'image-tools', icon: 'wand-sparkles', zh: '图像工具', en: 'Image tools' },
];

type StudioSidebarProps = {
  activities?: ProjectActivities;
  locale: Locale; projects: Project[]; selected: Project | null; view: View;
  directoryOpen: boolean; collapsed: boolean; width: number; mac: boolean;
  onWidthChange: (width: number) => void; onToggle: () => void;
  onHome: () => void; onProjects: () => void; onNavigate: (view: View) => void;
  onOpenProject: (project: Project) => void; onNewProject: () => void;
  readOnly: boolean; loadFailed: boolean; onRetry: () => void;
  canGoBack: boolean; canGoForward: boolean; onBack: () => void; onForward: () => void;
  accountMenu: ReactNode;
};

export const StudioSidebar = ({ activities = {}, locale, projects, selected, view, directoryOpen, collapsed, width, mac, onWidthChange, onToggle, onHome, onProjects, onNavigate, onOpenProject, onNewProject, readOnly, loadFailed, onRetry, canGoBack, canGoForward, onBack, onForward, accountMenu }: StudioSidebarProps) => {
  const resize = usePaneResize(width, onWidthChange, 200, 360);
  const [recentOpen, setRecentOpen] = useState(() => { try { return localStorage.getItem('designhub.sidebar.quick-access') !== 'false'; } catch { return true; } });
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [projectCount, setProjectCount] = useState(readQuickAccessCount);
  const recent = [...projects].sort((a, b) => (Date.parse(b.updatedAt ?? '') || 0) - (Date.parse(a.updatedAt ?? '') || 0));
  const limited = projectCount === 'all' ? recent : recent.slice(0, projectCount);
  const shown = selected && !limited.some((project) => project.id === selected.id) ? [...limited, selected] : limited;
  const changeCount = (count: QuickAccessCount): void => {
    setProjectCount(count);
    try { localStorage.setItem('designhub.sidebar.project-count', String(count)); } catch { /* Keep the local preference. */ }
  };
  const countMenu = <QuickAccessMenu locale={locale} value={projectCount} collapsed={collapsed} onChange={changeCount} />;
  const filtered = recent.filter((project) => `${project.name} ${project.enName} ${project.category ?? ''} ${project.designers.join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const search = (): void => { setQuery(''); setSearchOpen(true); };
  const fold = (): void => {
    setRecentOpen((current) => {
      try { localStorage.setItem('designhub.sidebar.quick-access', String(!current)); } catch { /* Keep the local preference. */ }
      return !current;
    });
  };
  useEffect(() => {
    const shortcut = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        event.preventDefault(); search();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  const toggle = <IconButton name="panel-left" label={collapsed ? t(locale, '展开侧栏', 'Expand sidebar') : t(locale, '收起侧栏', 'Collapse sidebar')} onClick={onToggle} aria-expanded={!collapsed} />;
  const history = <div className="studio-sidebar__history" role="group" aria-label={t(locale, '浏览历史', 'Navigation history')}>
    <IconButton name="arrow-left" label={t(locale, '后退', 'Back')} disabled={!canGoBack} onClick={onBack} />
    <IconButton name="arrow-right" label={t(locale, '前进', 'Forward')} disabled={!canGoForward} onClick={onForward} />
  </div>;
  const searchButton = <button type="button" className="studio-sidebar__item" aria-label={t(locale, '搜索', 'Search')} title={t(locale, '搜索', 'Search')} onClick={search}><Icon name="search" size={18} /><span>{t(locale, '搜索', 'Search')}</span><kbd>{mac ? '⌘ K' : 'Ctrl K'}</kbd></button>;
  return <>
    <nav className="studio-sidebar" aria-label={t(locale, '项目导航', 'Project navigation')} data-collapsed={collapsed}>
      {mac && <div className="studio-sidebar__titlebar">{collapsed && history}{toggle}</div>}
      <div className="studio-sidebar__head">
        <button className="studio-sidebar__brand" type="button" aria-label={t(locale, '返回首页', 'Home')} onClick={onHome}><BrandLogo alt="" /><span>Formelier</span></button>
        {!mac && !collapsed && <>{history}{toggle}</>}
      </div>
      {!mac && collapsed && <div className="studio-sidebar__titlebar studio-sidebar__titlebar--floating">{history}</div>}
      {!mac && collapsed && <div className="studio-sidebar__group studio-sidebar__toggle">{toggle}</div>}
      {!(selected && collapsed) && <>
        <div className="studio-sidebar__group studio-sidebar__search">{searchButton}</div>
        <div className="studio-sidebar__group" role="group" aria-label={t(locale, '主导航', 'Main navigation')}>
          <button type="button" className={`studio-sidebar__item${!selected && view === 'projects' && !directoryOpen ? ' is-active' : ''}`} onClick={onHome} title={t(locale, '首页', 'Home')}><Icon name="house" size={18} /><span>{t(locale, '首页', 'Home')}</span></button>
          <button type="button" className={`studio-sidebar__item${!selected && directoryOpen ? ' is-active' : ''}`} onClick={onProjects} title={t(locale, '项目', 'Projects')}><Icon name="layout-grid" size={18} /><span>{t(locale, '项目', 'Projects')}</span></button>
          {sections.map((link) => <button type="button" key={link.view} className={`studio-sidebar__item${!selected && view === link.view ? ' is-active' : ''}`} title={t(locale, link.zh, link.en)} onClick={() => onNavigate(link.view)}><Icon name={link.icon} size={18} /><span>{t(locale, link.zh, link.en)}</span></button>)}
        </div>
      </>}
      <section className="studio-sidebar__recent" aria-label={t(locale, '最近项目', 'Recent projects')}>
        {!(selected && collapsed) && <div className="studio-sidebar__label-row"><button type="button" className="studio-sidebar__label" aria-label={collapsed ? t(locale, recentOpen ? '隐藏快速访问' : '显示快速访问', recentOpen ? 'Hide quick access' : 'Show quick access') : t(locale, '快速访问', 'Quick access')} aria-expanded={recentOpen} onClick={fold}>
          {!collapsed && <span>{t(locale, '快速访问', 'Quick access')}</span>}<Icon name={recentOpen ? 'chevron-down' : 'chevron-right'} size={12} />
        </button>{!collapsed && countMenu}</div>}
        {(recentOpen || selected && collapsed) && <div className="studio-sidebar__projects">
          {shown.map((project) => <button key={project.id} type="button" className={`studio-sidebar__item studio-sidebar__project${selected?.id === project.id ? ' is-active' : ''}`} aria-label={`${t(locale, '打开项目', 'Open project')} ${project.name}`} title={`${project.name}${activities[project.id] ? ` · ${projectActivityLabel(locale, activities[project.id]!)}` : ''}`} aria-current={selected?.id === project.id ? 'page' : undefined} onClick={() => onOpenProject(project)}>
            <span className="studio-sidebar__cover"><ProjectCoverImage libraryId={project.libraryId} projectId={project.id} coverAssetId={project.coverAssetId ?? project.designs?.[0]?.assetId} previewUrl={project.coverPreviewUrl} alt="" /></span><span className="studio-sidebar__project-copy">{project.name}</span>
            {activities[project.id] && <ProjectActivityBadge locale={locale} activity={activities[project.id]!} />}
          </button>)}
          {loadFailed ? <div className="studio-sidebar__error" role="alert">{!collapsed && <p>{t(locale, '项目加载失败。', 'Projects could not be loaded.')}</p>}<button type="button" className="studio-sidebar__item" onClick={onRetry} aria-label={t(locale, '重试', 'Retry')} title={t(locale, '重试', 'Retry')}><Icon name="rotate-ccw" size={14} />{!collapsed && <span>{t(locale, '重试', 'Retry')}</span>}</button></div> : !recent.length && !collapsed && <p className="studio-sidebar__empty">{t(locale, '还没有项目', 'No projects yet')}</p>}
        </div>}
        {collapsed && (recentOpen || selected) && countMenu}
        {selected && collapsed && <button type="button" className="studio-sidebar__project-new" aria-label={t(locale, '新建空白项目', 'New blank project')} title={t(locale, '新建空白项目', 'New blank project')} disabled={readOnly} onClick={onNewProject}><Icon name="plus" size={16} /></button>}
      </section>
      <div className="studio-sidebar__spacer" />
      <div className="studio-sidebar__footer">{selected && collapsed && searchButton}<AppUpdateNotice locale={locale} />{accountMenu}</div>
      {!collapsed && <div className="workspace-resizer studio-sidebar__resizer" role="separator" tabIndex={0} aria-label={t(locale, '调整侧栏宽度', 'Resize sidebar')} aria-orientation="vertical" aria-valuemin={200} aria-valuemax={360} aria-valuenow={width} {...resize} />}
    </nav>
    {searchOpen && <Modal title={t(locale, '搜索', 'Search')} locale={locale} initialFocusSelector="input[type='search']" onClose={() => setSearchOpen(false)}>
      <input className="ui-input studio-sidebar-search__input" type="search" autoFocus aria-label={t(locale, '搜索项目', 'Search projects')} placeholder={t(locale, '搜索项目、分类或设计师', 'Search projects, categories or designers')} value={query} onChange={(event) => setQuery(event.target.value)} />
      <div className="studio-sidebar-search__results">{filtered.map((project) => <button type="button" key={project.id} className="studio-sidebar__item" aria-label={`${t(locale, '打开项目', 'Open project')} ${project.name}`} onClick={() => { setSearchOpen(false); onOpenProject(project); }}><Icon name="folder" size={18} /><span>{project.name}</span></button>)}{!filtered.length && <p className="muted">{t(locale, '没有匹配的项目。', 'No matching projects.')}</p>}</div>
    </Modal>}
  </>;
};
