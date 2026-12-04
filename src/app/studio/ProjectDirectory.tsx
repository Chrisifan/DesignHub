import { useState } from 'react';
import type { Locale } from '../i18n';
import type { Project } from './types';
import { HomeProjectPanel } from './HomeProjectPanel';
import { Button, t } from './ui';

export const ProjectDirectory = ({ locale, projects, readOnly, loadFailed, onRetry, onNewProject, onImportProject, onOpenProject }: {
  locale: Locale; projects: Project[]; readOnly: boolean; loadFailed: boolean; onRetry: () => void;
  onNewProject: () => void; onImportProject: () => void; onOpenProject: (project: Project) => void;
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'category'>('all');
  const filtered = projects.filter((project) => `${project.name} ${project.enName} ${project.category ?? ''} ${project.designers.join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <main className="project-directory">
    <header className="project-directory__heading"><h1>{t(locale, '项目', 'Projects')}</h1><div><Button icon="upload" disabled={readOnly} onClick={onImportProject}>{t(locale, '导入项目', 'Import project')}</Button><Button variant="primary" icon="plus" disabled={readOnly} onClick={onNewProject} aria-label={t(locale, '新建空白项目', 'New blank project')}>{t(locale, '新建项目', 'New project')}</Button></div></header>
    <HomeProjectPanel locale={locale} allProjects={projects} projects={filtered} filter={filter} query={query} loadFailed={loadFailed} onFilterChange={setFilter} onQueryChange={setQuery} onRetry={onRetry} onOpenProject={onOpenProject} />
  </main>;
};
