import { Tooltip } from './Tooltip';
import type { DrawingReview } from '../../features/agent/drawing-quality';
import type { ProjectDesign } from '../../features/projects/metadata';
import type { Locale } from '../i18n';
import { ProjectCoverImage } from './ProjectCoverImage';
import { Icon, t } from './ui';

export const AgentOutputCard = ({ locale, design, review, libraryId, projectId, selected, onFocus, onContextMenu }: { locale: Locale; design: ProjectDesign; review?: DrawingReview; libraryId?: string; projectId: string; selected: boolean; onFocus: () => void; onContextMenu?: (point: { x: number; y: number }) => void }) => {
  const status = review?.verdict === 'passed' ? t(locale, '已检查', 'Checked') : review?.verdict === 'needs-review' ? t(locale, '需留意', 'Needs attention') : t(locale, '未验证', 'Unverified');
  return <div className="agent-output-card">
    <button className="agent-output-preview" type="button" aria-label={t(locale, `在画布中查看 ${design.title}`, `View ${design.title} on canvas`)} aria-pressed={selected} onClick={onFocus} onContextMenu={(event) => { event.preventDefault(); onContextMenu?.({ x: event.clientX, y: event.clientY }); }} onKeyDown={(event) => { if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) { event.preventDefault(); const box = event.currentTarget.getBoundingClientRect(); onContextMenu?.({ x: box.left + box.width / 2, y: box.top + box.height / 2 }); } }}>
      <ProjectCoverImage libraryId={libraryId} projectId={projectId} coverAssetId={design.assetId} alt={design.title} />
      <span title={design.title}>{design.title}</span><Icon name="arrow-up-right" size={12} />
    </button>
    {review && <Tooltip asChild hoverable placement="right" tooltipClassName="agent-review-tooltip" content={<><strong className="agent-review-tooltip-title">{design.title} · {status}</strong><span className="agent-review-tooltip-summary">{review.summary}</span>{review.issues.length > 0 && <ul>{review.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}</>}>
      <button type="button" className="agent-output-review" data-verdict={review.verdict} aria-label={t(locale, `${design.title}：${status}，查看详情`, `${design.title}: ${status}, view details`)}><Icon name={review.verdict === 'passed' ? 'check' : review.verdict === 'needs-review' ? 'circle-alert' : 'circle-help'} size={12} /><span>{status}</span></button>
    </Tooltip>}

  </div>;
};
