import type { ToolActivity } from '../../features/delivery/tool-activity';
import type { ProjectDesign } from '../../features/projects/metadata';
import { psdExportError } from '../../features/delivery/psd-export';
import type { Locale } from '../i18n';
import { ExportFileLink, exportFileLabel } from './ExportFileLink';
import { ProjectCoverImage } from './ProjectCoverImage';
import { t } from './ui';

export const ToolActivityMessage = ({ activity, libraryId, locale, designs, onFocusDesign }: { activity: ToolActivity; libraryId: string; locale: Locale; designs: ProjectDesign[]; onFocusDesign: (design: ProjectDesign) => void }) => {
  const source = designs.find((design) => design.id === activity.designId);
  const title = activity.tool === 'copy-image' ? t(locale, '复制图片', 'Copy image') : activity.tool === 'export-psd' ? t(locale, '导出分层 PSD', 'Export layered PSD') : t(locale, `导出 ${(activity.format ?? 'png').toUpperCase()}`, `Export ${(activity.format ?? 'png').toUpperCase()}`);
  const status = activity.state === 'running' ? t(locale, '正在处理…', 'Processing…')
    : activity.state === 'cancelled' ? t(locale, '已取消', 'Cancelled')
      : activity.state === 'interrupted' ? t(locale, '操作已中断，请检查后重新执行。', 'The operation was interrupted. Review before trying again.')
        : activity.state === 'failed' ? activity.tool === 'export-psd' ? psdExportError(activity.error ?? '', locale === 'en') : t(locale, '操作失败，请重试。', 'The operation failed. Try again.')
          : activity.tool === 'copy-image' ? t(locale, '图片已复制到剪贴板。', 'Image copied to clipboard.') : t(locale, '文件已导出。', 'File exported.');
  return <article className="project-chat-turn" data-turn-id={activity.id}>
    <div className="project-chat-user"><span>{title}</span>{source && <button type="button" className="agent-tool-source" aria-label={t(locale, `在画布中查看原图 ${source.title}`, `View source image ${source.title} on canvas`)} onClick={() => onFocusDesign(source)}>
      <ProjectCoverImage libraryId={libraryId} projectId={activity.projectId} coverAssetId={source.assetId} alt={source.title} />
      <span><small>{t(locale, '原图', 'Source image')}</small><span>{source.title}</span></span>
    </button>}</div>
    <div className="project-chat-assistant"><span className="project-chat-author">Formelier</span>
      <p role={activity.state === 'failed' ? 'alert' : 'status'}>{status}</p>
      {activity.state === 'completed' && activity.path && <ExportFileLink libraryId={libraryId} projectId={activity.projectId} path={activity.path} locale={locale} />}
      {activity.state === 'completed' && !activity.path && activity.tool !== 'copy-image' && <span>{exportFileLabel(`file.${activity.format ?? 'png'}`, locale)}</span>}
    </div>
  </article>;
};
