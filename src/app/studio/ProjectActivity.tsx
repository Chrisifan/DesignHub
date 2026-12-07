import type { Locale } from '../i18n';
import type { ProjectActivity } from './use-project-activity';
import { t } from './ui';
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
