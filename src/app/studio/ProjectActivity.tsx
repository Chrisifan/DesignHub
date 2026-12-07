import type { Locale } from '../i18n';
import type { Project } from './types';
import type { ProjectActivities, ProjectActivity } from './use-project-activity';
import { Icon, t } from './ui';
import { ProjectCoverImage } from './ProjectCoverImage';
import './project-activity.css';

const labels: Record<ProjectActivity['state'], [string, string]> = {
  running: ['处理中', 'Processing'], queued: ['排队中', 'Queued'],
  'waiting-input': ['待补充', 'Needs input'], 'waiting-approval': ['待确认', 'Needs approval'], paused: ['已暂停', 'Paused'],
};
export const projectActivityLabel = (locale: Locale, activity: ProjectActivity) => t(locale, ...labels[activity.state]);

export const ProjectActivityBadge = ({ locale, activity }: { locale: Locale; activity: ProjectActivity }) => {
  const label = projectActivityLabel(locale, activity);
  return <span className="project-activity-badge" data-state={activity.state} aria-label={label}>
    <i className="project-activity-badge__mark" aria-hidden="true" />
    <span className="project-activity-badge__text">{label}{activity.count > 1 ? ` · ${activity.count}` : ''}</span>
  </span>;
};

export const HomeProjectActivity = ({ locale, projects, activities, loadFailed, onOpenProject }: { locale: Locale; projects: Project[]; activities: ProjectActivities; loadFailed: boolean; onOpenProject: (project: Project) => void }) => {
  const active = projects.filter((project) => activities[project.id]);
  if (!active.length && !loadFailed) return null;
  return <section className="home-project-activity" aria-label={t(locale, '项目动态', 'Project activity')}>
    <header><h2>{t(locale, '项目动态', 'Project activity')}</h2>{active.length > 0 && <span>{t(locale, `${active.length} 个项目`, `${active.length} project${active.length === 1 ? '' : 's'}`)}</span>}</header>
    {loadFailed && <p role="status">{t(locale, '状态暂未更新，正在重试…', 'Activity could not be refreshed. Retrying…')}</p>}
    <div className="home-project-activity__list">{active.map((project) => <button type="button" key={project.id} className="home-project-activity__project" onClick={() => onOpenProject(project)}>
      <span className="home-project-activity__cover"><ProjectCoverImage libraryId={project.libraryId} projectId={project.id} coverAssetId={project.coverAssetId ?? project.designs?.[0]?.assetId} previewUrl={project.coverPreviewUrl} alt="" /></span>
      <strong>{project.name}</strong>
      <ProjectActivityBadge locale={locale} activity={activities[project.id]!} />
      <Icon name="chevron-right" size={14} />
    </button>)}</div>
  </section>;
};
