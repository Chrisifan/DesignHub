import { useEffect, useRef, useState } from 'react';
import { getMessages, type Locale } from '../i18n';
import type { DesktopApi } from '../../platform/contracts';
import type { TaskHealthReport } from '../../features/tasks/health';
import { Badge, Button, Icon, Modal, t } from './ui';
import { taskErrorCodeMessage } from './task-errors';

type TaskRepairDialogProps = {
  locale: Locale;
  libraryId?: string;
  readOnly?: boolean;
  repairTasks?: DesktopApi['repairTasks'];
  onClose: () => void;
  onRepaired?: () => void;
  onViewTasks?: () => void;
};

export const TaskRepairDialog = ({ locale, libraryId, readOnly = false, repairTasks, onClose, onRepaired, onViewTasks }: TaskRepairDialogProps) => {
  const copy = getMessages(locale);
  const [report, setReport] = useState<TaskHealthReport | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState<'scan' | 'repair' | null>('scan');
  const [error, setError] = useState<'library' | 'unavailable' | 'scan' | 'repair' | null>(null);
  const requestSequence = useRef(0);
  const running = useRef(false);
  const onRepairedRef = useRef(onRepaired);
  onRepairedRef.current = onRepaired;

  const perform = async (taskIds?: string[]): Promise<void> => {
    if (running.current) return;
    const sequence = ++requestSequence.current;
    setError(null);
    if (!libraryId || !repairTasks) {
      setError(!libraryId ? 'library' : 'unavailable');
      setBusy(null);
      return;
    }
    running.current = true;
    setBusy(taskIds ? 'repair' : 'scan');
    try {
      const next = taskIds ? await repairTasks(libraryId, taskIds) : await repairTasks(libraryId);
      if (sequence !== requestSequence.current) return;
      if (!next) throw new Error('TASK_HEALTH_UNAVAILABLE');
      setReport(next);
      setSelected([]);
      if (next.repairedTaskIds.length) onRepairedRef.current?.();
    } catch {
      if (sequence === requestSequence.current) setError(taskIds ? 'repair' : 'scan');
    } finally {
      if (sequence === requestSequence.current) {
        running.current = false;
        setBusy(null);
      }
    }
  };

  useEffect(() => {
    void perform();
    return () => { requestSequence.current += 1; running.current = false; };
    // The dialog is keyed by library in Studio, so an old response cannot cross libraries.
  }, [libraryId, repairTasks]);

  const errorMessage = error === 'library'
    ? t(locale, '请先打开项目库，再检查任务状态。', 'Open a project library before checking tasks.')
    : error === 'unavailable'
      ? t(locale, '当前环境无法使用任务检查，请在桌面应用中重试。', 'Task checks are unavailable here. Try again in the desktop app.')
      : error === 'repair'
        ? t(locale, '修复未能确认保存成功。请检查磁盘空间和写入权限后重新检查；远端任务可能仍在执行。', 'Repair could not confirm that changes were saved. Check disk space and permissions, then scan again; remote tasks may still be running.')
        : t(locale, '检查失败。请确认项目库可访问后重新检查；若任务历史格式异常，请保留原文件并导出诊断。', 'The check failed. Verify access to the project library and scan again. If task history is invalid, preserve the original file and export diagnostics.');

  return <Modal title={copy.taskRepairTitle} locale={locale} onClose={onClose} footer={
    <div className="dialog-actions">
      {onViewTasks && <Button disabled={Boolean(busy)} onClick={onViewTasks}>{t(locale, '查看模型任务', 'View model tasks')}</Button>}
      <Button disabled={Boolean(busy) || !libraryId || !repairTasks} onClick={() => { void perform(); }}>{t(locale, '重新检查', 'Scan again')}</Button>
      <Button variant="primary" disabled={Boolean(busy) || readOnly || !selected.length || Boolean(error)} onClick={() => { void perform(selected); }}>
        {busy === 'repair' ? t(locale, '正在修复…', 'Repairing…') : t(locale, '修复所选任务（' + selected.length + '）', 'Repair selected (' + selected.length + ')')}
      </Button>
    </div>
  }>
    <div className="task-repair" aria-busy={Boolean(busy)}>
      <p className="task-repair__intro">{copy.taskRepairDescription}</p>
      <div className="task-repair__policy"><Icon name="circle-help" size={18} /><p>{copy.taskRepairPolicy}</p></div>
      {readOnly && <p className="muted">{t(locale, '当前项目库为只读模式，仅可检查。', 'This project library is read-only. Inspection is available; repair is disabled.')}</p>}
      {error && <p role="alert" className="task-repair__error">{errorMessage}</p>}
      {busy && <p role="status">{busy === 'scan' ? t(locale, '正在检查任务状态…', 'Checking task status…') : t(locale, '正在保存修复结果…', 'Saving repair results…')}</p>}
      {!busy && report && <>
        {report.repairedTaskIds.length > 0 && <p role="status" className="task-repair__success">{t(locale,
          '已解除 ' + report.repairedTaskIds.length + ' 个任务的本地阻塞。远端结果仍未知，请到模型任务中决定是否重试。',
          'Released ' + report.repairedTaskIds.length + ' local task blocker(s). Remote results remain unknown; review model tasks before retrying.')}</p>}
        {report.skippedTaskIds.length > 0 && <p role="status">{t(locale, report.skippedTaskIds.length + ' 个任务的状态已变化，已跳过。', report.skippedTaskIds.length + ' task(s) changed state and were skipped.')}</p>}
        {report.findings.length === 0 ? <div className="task-repair__empty">
          <Icon name="circle-check" size={28} />
          <h3>{t(locale, '未发现任务异常', 'No task issues found')}</h3>
          <p>{t(locale, '本次仅检查已有任务记录。连接、凭据和无记录的提交错误需到模型连接或诊断中查看。', 'This check covers existing task records. Review model connections or diagnostics for connection, credential, or submission errors without a task record.')}</p>
        </div> : <>
          <p className="task-repair__summary">{t(locale, '发现 ' + report.findings.length + ' 项任务记录需要关注', report.findings.length + ' task record(s) need attention')}</p>
          <ul className="task-repair__findings">{report.findings.map((finding) => <li key={finding.taskId} className="task-repair__finding">
            {finding.repairable ? <input type="checkbox" aria-label={t(locale, '选择任务 ' + finding.taskId, 'Select task ' + finding.taskId)} checked={selected.includes(finding.taskId)} disabled={readOnly || Boolean(busy) || (!selected.includes(finding.taskId) && selected.length >= 500)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, finding.taskId] : current.filter((id) => id !== finding.taskId))} /> : <Icon name="circle-help" size={16} />}
            <div className="task-repair__finding-content">
              <div className="task-repair__finding-heading"><strong>{finding.repairable ? t(locale, '长时间无进展', 'No progress for over 15 minutes') : t(locale, '失败任务记录', 'Failed task record')}</strong><Badge tone={finding.repairable ? 'warning' : 'error'}>{finding.state === 'queued' ? t(locale, '排队中', 'Queued') : finding.state === 'running' ? t(locale, '运行中', 'Running') : t(locale, '失败', 'Failed')}</Badge></div>
              <code className="task-repair__task-id">{finding.taskId}</code>
              <p>{finding.repairable ? t(locale, '超过 15 分钟未更新，可能阻塞后续提交。修复将其标记为“结果未知”。', 'No update for over 15 minutes; this task may block later submissions. Repair marks its result as unknown.') : t(locale, '保留错误记录，不会被自动修复或重试。可到模型任务查看并决定是否重试。', 'Kept for diagnosis. Review model tasks and decide whether to retry.')}</p>
              {finding.errorCode && <><span>{taskErrorCodeMessage(locale, finding.errorCode).split('（')[0]}</span><code>{finding.errorCode}</code></>}
            </div>
          </li>)}</ul>
          {report.findings.filter((finding) => finding.repairable).length > 500 && <p className="muted">{t(locale, '每次最多修复 500 个任务；完成后可继续检查。', 'Repair up to 500 tasks at a time, then scan again.')}</p>}
        </>}
      </>}
    </div>
  </Modal>;
};
