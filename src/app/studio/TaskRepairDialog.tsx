import { useEffect, useRef, useState } from 'react';
import { getMessages, type Locale } from '../i18n';
import type { DesktopApi } from '../../platform/contracts';
import type { TaskHealthReport } from '../../features/tasks/health';
import { Badge, Button, Icon, Modal, t } from './ui';
import { taskErrorCodeMessage } from './task-errors';
import { LoadingIndicator, useOverlayClosing } from './overlay';

type TaskRepairDialogProps = {
  locale: Locale;
  libraryId?: string;
  readOnly?: boolean;
  repairTasks?: DesktopApi['repairTasks'];
  onClose: () => void;
  onRepaired?: () => void;
  onViewTasks?: () => void;
  onEnvironment?: () => void;
};

export const TaskRepairDialog = ({ locale, libraryId, readOnly = false, repairTasks, onClose, onRepaired, onViewTasks, onEnvironment }: TaskRepairDialogProps) => {
  const copy = getMessages(locale);
  const [report, setReport] = useState<TaskHealthReport | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<'scan' | 'repair' | null>('scan');
  const [error, setError] = useState<'library' | 'unavailable' | 'scan' | 'repair' | null>(null);
  const requestSequence = useRef(0);
  const running = useRef(false);
  const closing = useOverlayClosing();
  const onRepairedRef = useRef(onRepaired);
  onRepairedRef.current = onRepaired;

  const perform = async (taskIds?: string[], action?: 'mark-unknown' | 'delete'): Promise<void> => {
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
      const next = taskIds ? await repairTasks(libraryId, taskIds, action) : await repairTasks(libraryId);
      if (sequence !== requestSequence.current) return;
      if (!next) throw new Error('TASK_HEALTH_UNAVAILABLE');
      setReport(next);
      setSelected([]);
      setDeleteIds(null);
      if (next.repairedTaskIds.length || next.deletedTaskIds.length) onRepairedRef.current?.();
    } catch {
      if (sequence === requestSequence.current) {
        setError(taskIds ? 'repair' : 'scan');
        setDeleteIds(null);
      }
    } finally {
      if (sequence === requestSequence.current) {
        running.current = false;
        setBusy(null);
      }
    }
  };

  useEffect(() => {
    if (closing) return;
    void perform();
    return () => { requestSequence.current += 1; running.current = false; };
    // The dialog is keyed by library in Studio, so an old response cannot cross libraries.
  }, [libraryId, repairTasks, closing]);

  const errorMessage = error === 'library'
    ? t(locale, '请先打开项目库，再检查任务状态。', 'Open a project library before checking tasks.')
    : error === 'unavailable'
      ? t(locale, '当前环境无法使用任务检查，请在桌面应用中重试。', 'Task checks are unavailable here. Try again in the desktop app.')
      : error === 'repair'
        ? t(locale, '修复未能确认保存成功。请检查磁盘空间和写入权限后重新检查；远端任务可能仍在执行。', 'Repair could not confirm that changes were saved. Check disk space and permissions, then scan again; remote tasks may still be running.')
        : t(locale, '检查失败。请确认项目库可访问后重新检查；若任务历史格式异常，请保留原文件并导出诊断。', 'The check failed. Verify access to the project library and scan again. If task history is invalid, preserve the original file and export diagnostics.');

  return <Modal title={copy.taskRepairTitle} locale={locale} onClose={onClose} wide preserveContentScroll footer={
    <div className="dialog-actions">
      {onEnvironment && <Button disabled={Boolean(busy)} onClick={onEnvironment}>{t(locale, '运行环境检查', 'Environment checks')}</Button>}
      {onViewTasks && <Button disabled={Boolean(busy) || Boolean(deleteIds)} onClick={onViewTasks}>{t(locale, '查看模型任务', 'View model tasks')}</Button>}
      <Button disabled={Boolean(busy) || Boolean(deleteIds) || !libraryId || !repairTasks} onClick={() => { void perform(); }}>{t(locale, '重新检查', 'Scan again')}</Button>
      {deleteIds ? <>
        <span>{t(locale, '仅删除所选异常任务记录，不删除项目、图片或已生成的设计。此操作无法撤销。', 'Only selected abnormal task records will be deleted. Projects, images and generated designs are kept. This cannot be undone.')}</span>
        <Button disabled={Boolean(busy)} onClick={() => setDeleteIds(null)}>{t(locale, '保留记录', 'Keep records')}</Button>
        <Button variant="primary" disabled={Boolean(busy) || readOnly || Boolean(error)} onClick={() => { void perform(deleteIds, 'delete'); }}>{t(locale, '确认删除', 'Confirm deletion')}</Button>
      </> : <>
        <Button disabled={Boolean(busy) || readOnly || !selected.length || !report?.findings.some((finding) => selected.includes(finding.taskId) && finding.repairable) || Boolean(error)} onClick={() => { void perform(selected, 'mark-unknown'); }}>
          {t(locale, '校正状态（' + selected.length + '）', 'Correct state (' + selected.length + ')')}
        </Button>
        <Button variant="primary" disabled={Boolean(busy) || readOnly || !selected.length || Boolean(error)} onClick={() => setDeleteIds([...selected])}>
          {t(locale, '删除记录（' + selected.length + '）', 'Delete records (' + selected.length + ')')}
        </Button>
      </>}
    </div>
  }>
    <div className="task-repair" aria-busy={Boolean(busy)}>
      {!busy && <>
        <p className="task-repair__intro">{copy.taskRepairDescription}</p>
        <div className="task-repair__policy"><Icon name="circle-help" size={18} /><p>{copy.taskRepairPolicy}</p></div>
        {readOnly && <p className="muted">{t(locale, '当前项目库为只读模式，仅可检查。', 'This project library is read-only. Inspection is available; repair is disabled.')}</p>}
      </>}
      {error && <p role="alert" className="task-repair__error">{errorMessage}</p>}
      {busy && <LoadingIndicator centered>{busy === 'scan' ? t(locale, '正在检查任务状态…', 'Checking task status…') : t(locale, '正在保存修复结果…', 'Saving repair results…')}</LoadingIndicator>}
      {!busy && report && <>
        {report.repairedTaskIds.length > 0 && <p role="status" className="task-repair__success">{t(locale,
          '已校正 ' + report.repairedTaskIds.length + ' 个异常任务状态，阻塞已解除。',
          'Corrected ' + report.repairedTaskIds.length + ' abnormal task state(s) and released the blocker.')}</p>}
        {report.deletedTaskIds.length > 0 && <p role="status" className="task-repair__success">{t(locale, '已删除 ' + report.deletedTaskIds.length + ' 条异常任务记录。', 'Deleted ' + report.deletedTaskIds.length + ' abnormal task record(s).')}</p>}
        {report.skippedTaskIds.length > 0 && <p role="status">{t(locale, report.skippedTaskIds.length + ' 个任务的状态已变化，已跳过。', report.skippedTaskIds.length + ' task(s) changed state and were skipped.')}</p>}
        {report.findings.length === 0 ? <div className="task-repair__empty">
          <Icon name="circle-check" size={28} />
          <h3>{t(locale, '未发现任务异常', 'No task issues found')}</h3>
          <p>{t(locale, '本次仅检查已有任务记录。连接、凭据和无记录的提交错误需到模型连接或诊断中查看。', 'This check covers existing task records. Review model connections or diagnostics for connection, credential, or submission errors without a task record.')}</p>
        </div> : <>
          <p className="task-repair__summary">{t(locale, '发现 ' + report.findings.length + ' 项任务记录需要关注', report.findings.length + ' task record(s) need attention')}</p>
          <ul className="task-repair__findings">{report.findings.map((finding) => <li key={finding.taskId} className="task-repair__finding">
            {finding.deletable && <input type="checkbox" aria-label={t(locale, '选择任务 ' + finding.taskId, 'Select task ' + finding.taskId)} checked={selected.includes(finding.taskId)} disabled={readOnly || Boolean(busy) || Boolean(deleteIds) || (!selected.includes(finding.taskId) && selected.length >= 500)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, finding.taskId] : current.filter((id) => id !== finding.taskId))} />}
            <div className="task-repair__finding-content">
              <div className="task-repair__finding-heading"><strong>{finding.kind === 'recovered-active' ? t(locale, '重启后遗留的任务', 'Task recovered after restart') : finding.kind === 'inconsistent-state' ? t(locale, '任务状态不一致', 'Inconsistent task state') : finding.kind === 'invalid-active-time' ? t(locale, '活跃任务时间信息异常', 'Invalid active task timestamps') : t(locale, '长时间无进展', 'No progress for over 15 minutes')}</strong><Badge tone="warning">{finding.state === 'queued' ? t(locale, '排队中', 'Queued') : finding.state === 'running' ? t(locale, '运行中', 'Running') : finding.state === 'failed' ? t(locale, '失败', 'Failed') : finding.state === 'completed' ? t(locale, '已完成', 'Completed') : finding.state === 'cancelled' ? t(locale, '已取消', 'Cancelled') : t(locale, '结果未知', 'Result unknown')}</Badge></div>
              <code className="task-repair__task-id">{finding.taskId}</code>
              <p>{finding.kind === 'recovered-active' ? t(locale, '应用重启时该任务仍处于活跃状态，结果未知。可校正状态或删除异常任务记录。', 'The task was still active when the app restarted and its result is unknown. Correct its state or delete the abnormal task record.') : finding.kind === 'inconsistent-state' ? t(locale, '任务与生成子任务状态不一致，可能使队列保持忙碌。可校正状态或删除记录。', 'The task and its generation slots disagree, which can leave the queue busy. Correct its state or delete the record.') : finding.kind === 'invalid-active-time' ? t(locale, '活跃任务缺少有效时间信息。可将其标记为“结果未知”或删除记录。', 'This active task has no valid timestamps. Mark its result unknown or delete the record.') : t(locale, '超过 15 分钟未更新，可能阻塞后续提交。可将其标记为“结果未知”或删除记录。', 'No update for over 15 minutes; this task may block later submissions. Mark its result unknown or delete the record.')}</p>
              {finding.errorCode && <><span>{taskErrorCodeMessage(locale, finding.errorCode).split('（')[0]}</span><code>{finding.errorCode}</code></>}
            </div>
          </li>)}</ul>
          {report.findings.filter((finding) => finding.deletable || finding.repairable).length > 500 && <p className="muted">{t(locale, '每次最多处理 500 个任务；完成后可继续检查。', 'Process up to 500 tasks at a time, then scan again.')}</p>}
        </>}
      </>}
    </div>
  </Modal>;
};
