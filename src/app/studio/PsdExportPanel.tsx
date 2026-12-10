import { useEffect, useState, useSyncExternalStore } from 'react';
import { isPsdExportActive, psdExportError, type PsdExportJob } from '../../features/delivery/psd-export';
import type { Locale } from '../i18n';
import { psdExportStore } from './psd-export-store';
import { t } from './ui';
import { ExportFileLink } from './ExportFileLink';
import './psd-export.css';

const Progress = ({ job, locale, store }: { job: PsdExportJob; locale: Locale; store: typeof psdExportStore }) => {
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const [dismissError, setDismissError] = useState(false);
  const busy = isPsdExportActive(job);
  const labels = {
    choosing: t(locale, '准备 PSD 导出', 'Preparing PSD export'),
    analysis: t(locale, '识别背景、主体和文字', 'Identifying background, subjects and text'),
    layers: t(locale, `正在制作图层：${job.progress.layerName ?? ''}`, `Building layer: ${job.progress.layerName ?? ''}`),
    review: t(locale, '对照原图检查合成结果', 'Comparing the reconstruction with the original'),
    writing: t(locale, '生成并校验 PSD 文件', 'Writing and validating the PSD'),
    completed: t(locale, `已导出 ${job.result?.layerCount ?? 0} 个可编辑图层`, `Exported ${job.result?.layerCount ?? 0} editable layers`),
    cancelled: t(locale, '已取消导出', 'Export cancelled'),
    failed: psdExportError(new Error(job.error ?? ''), locale === 'en'),
  };
  return <article className="psd-export-content" aria-label={job.title}>
    <strong className="psd-export-image-name">{job.title}</strong>
    <div className="psd-export-status" role={job.progress.stage === 'failed' ? 'alert' : 'status'} aria-live="polite">{busy && <span className="psd-export-spinner" aria-hidden="true" />}<span>{busy && cancelling ? t(locale, '正在停止处理…', 'Stopping…') : labels[job.progress.stage]}</span></div>
    {busy && job.progress.stage === 'layers' && <progress aria-label={t(locale, '图层制作进度', 'Layer progress')} max={job.progress.total} value={job.progress.completed} />}
    {busy && <p>{t(locale, '正在后台处理，你可以继续操作画布、对话或切换项目。', 'Processing in the background. Continue editing, chatting or switching projects.')}</p>}
    {job.result && <><div className="psd-export-path"><ExportFileLink libraryId={job.libraryId} projectId={job.projectId} path={job.result.path} locale={locale} showCopy /></div>{Boolean(job.result.warnings?.length) && <details><summary>{t(locale, '检查与调整提示', 'Review notes')}</summary><ul>{job.result.warnings!.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>}</>}
    {cancelError && <p role="alert">{t(locale, '未能取消，请重试。', 'Could not cancel. Try again.')}</p>}
    {dismissError && <p role="alert">{t(locale, '未能关闭，请重试。', 'Could not close. Try again.')}</p>}
    <div className="psd-export-actions">{busy ? <button className="ui-button" type="button" disabled={cancelling} onClick={() => {
      setCancelling(true); setCancelError(false);
      void store.cancel(job).then((accepted) => { if (!accepted) { setCancelling(false); setCancelError(true); } }, () => { setCancelling(false); setCancelError(true); });
    }}>{cancelling ? t(locale, '正在取消…', 'Cancelling…') : t(locale, '取消导出', 'Cancel export')}</button> : <button className="ui-button" type="button" disabled={dismissing} onClick={() => {
      setDismissing(true); setDismissError(false);
      void store.dismiss(job.requestId).then((accepted) => { if (!accepted) { setDismissing(false); setDismissError(true); } });
    }}>{t(locale, '完成', 'Done')}</button>}</div>
  </article>;
};

export const PsdExportPanel = ({ locale, libraryId, store = psdExportStore }: { locale: Locale; libraryId?: string; store?: typeof psdExportStore }) => {
  const jobs = useSyncExternalStore(store.subscribe, store.getSnapshot).filter((job) => job.libraryId === libraryId);
  const [expanded, setExpanded] = useState(true);
  useEffect(() => {
    if (!libraryId) return;
    let disposed = false; let timer: number | undefined;
    const poll = async () => {
      try { await store.refresh(libraryId); } catch { /* Jobs remain visible while the desktop reconnects. */ }
      if (!disposed) timer = window.setTimeout(() => { void poll(); }, 600);
    };
    void poll();
    return () => { disposed = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [libraryId, store]);
  if (!jobs.length) return null;
  const active = jobs.filter(isPsdExportActive).length;
  const completed = jobs.filter((job) => job.progress.stage === 'completed').length;
  const failed = jobs.some((job) => job.progress.stage === 'failed');
  const summary = active ? t(locale, `PSD 导出中 · ${active}`, `Exporting PSD · ${active}`) : failed ? t(locale, 'PSD 导出需要留意', 'PSD export needs attention') : completed ? t(locale, 'PSD 导出完成', 'PSD exported') : t(locale, 'PSD 导出已取消', 'PSD export cancelled');
  return <aside className="psd-export-panel" aria-label={t(locale, 'PSD 后台任务', 'PSD background tasks')}>
    <button className="psd-export-panel-heading" type="button" aria-label={summary} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{active > 0 && <span className="psd-export-spinner" aria-hidden="true" />}<span role="status" aria-live="polite">{summary}</span><span aria-hidden="true">{expanded ? '−' : '+'}</span></button>
    {expanded && <div className="psd-export-jobs">{jobs.map((job) => <Progress key={job.requestId} job={job} locale={locale} store={store} />)}</div>}
  </aside>;
};
