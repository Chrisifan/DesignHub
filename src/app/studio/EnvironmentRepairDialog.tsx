import { useEffect, useRef, useState } from 'react';
import type { HealthApi, HealthFinding, HealthReport } from '../../features/health/model';
import type { Locale } from '../i18n';
import type { DesktopApi } from '../../platform/contracts';
import { Button, Icon, Modal, t } from './ui';
import { TaskRepairDialog } from './TaskRepairDialog';
import { LoadingIndicator, useOverlayClosing } from './overlay';
import { healthAdvice, healthRepairImpact, healthTitle } from './health-copy';
import type { Project } from './types';
import './environment-repair.css';

type Props = {
  locale: Locale;
  libraryId?: string;
  projects?: readonly Pick<Project, 'id' | 'name'>[];
  readOnly?: boolean;
  inspectEnvironment?: HealthApi;
  repairTasks?: DesktopApi['repairTasks'];
  onClose: () => void;
  onRepaired?: () => void;
  onViewTasks?: () => void;
};

export const EnvironmentRepairDialog = ({ locale, libraryId, projects = [], readOnly = false, inspectEnvironment, repairTasks, onClose, onRepaired, onViewTasks }: Props) => {
  const [showTasks, setShowTasks] = useState(false);
  const [report, setReport] = useState<HealthReport | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(Boolean(libraryId && inspectEnvironment));
  const closing = useOverlayClosing();
  const [error, setError] = useState('');
  const sequence = useRef(0); const working = useRef(false);
  const repaired = useRef(onRepaired); repaired.current = onRepaired;
  const perform = async (ids?: string[]) => {
    if (working.current) return;
    const token = ++sequence.current;
    if (!libraryId || !inspectEnvironment) { setError(!libraryId ? 'library' : 'unavailable'); return; }
    working.current = true; setBusy(true); setError(''); setPreview(false);
    try {
      const next = await inspectEnvironment({ libraryId, ...(ids ? { repairIds: ids } : {}) });
      if (token !== sequence.current) return;
      if (!next) throw new Error('unavailable');
      setReport(next); setSelected([]);
      if (next.repairedIds.length) repaired.current?.();
    } catch (cause) {
      if (token === sequence.current) setError(cause instanceof Error && (/HEALTH_ACTIVE_WORK|HEALTH_REQUESTS_IN_FLIGHT/u.test(cause.message)) ? 'active' : ids ? 'repair' : 'scan');
    } finally { if (token === sequence.current) { working.current = false; setBusy(false); } }
  };
  useEffect(() => {
    if (closing) return;
    void perform();
    return () => { ++sequence.current; working.current = false; };
  }, [libraryId, inspectEnvironment, closing]);
  const findings = report?.findings ?? [];
  const repairable = findings.filter((finding) => finding.repair);
  const selectedFindings = repairable.filter((finding) => selected.includes(finding.id));
  const manual = findings.filter((finding) => !finding.repair && (finding.status === 'error' || finding.status === 'warning')
    && finding.group !== 'providers' && !['AGENT_DISABLED', 'CONTEXT_LIMIT_CLAMPED'].includes(finding.code));
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const scopeLabel = (finding: HealthFinding): string | undefined => {
    if (finding.code === 'TASK_HISTORY_INVALID' || finding.code.startsWith('PROJECT_INDEX_')) return t(locale, '整个项目库', 'Whole project library');
    if (!finding.subject) return;
    if (finding.group === 'projects') {
      const name = projectNames.get(finding.subject);
      if (name) return name;
      return t(locale, `项目 ID ${finding.subject}`, `Project ID ${finding.subject}`);
    }
    return finding.subject;
  };
  const download = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'formelier-environment-health.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  if (showTasks) return <TaskRepairDialog locale={locale} libraryId={libraryId} readOnly={readOnly} repairTasks={repairTasks} onClose={onClose} onRepaired={onRepaired} onViewTasks={onViewTasks} onEnvironment={() => { setShowTasks(false); void perform(); }} />;
  const errorText = error === 'library' ? t(locale, '请先打开项目库，再检查运行环境。', 'Open a project library before checking the environment.') : error === 'unavailable' ? t(locale, '当前版本未提供环境检查接口，请更新桌面应用。', 'Environment checks are unavailable. Update the desktop app.') : error === 'active' ? t(locale, '仍有任务正在运行，请等待完成或停止任务后重新修复。', 'Tasks are still running. Wait or stop them before repairing.') : error === 'repair' ? t(locale, '修复未完成。原件备份会保留，请重新检查后处理剩余问题。', 'Repair was not completed. Original backups are retained; scan again before addressing remaining issues.') : t(locale, '检查未完成。请确认项目库可访问后重试。', 'Checks did not complete. Verify library access and try again.');
  const repairRow = (finding: HealthFinding) => {
    const title = healthTitle(locale, finding);
    const scope = scopeLabel(finding);
    const checked = selected.includes(finding.id);
    return <li key={finding.id}>
      <label className="environment-check environment-check--selectable" data-selected={checked}>
        <input type="checkbox" aria-label={t(locale, '选择修复 ', 'Select repair ') + title + (finding.subject && scope ? ` (${scope})` : '')}
          disabled={busy || readOnly || selected.length >= 500 && !checked} checked={checked}
          onChange={(event) => setSelected((current) => event.target.checked ? [...current, finding.id] : current.filter((id) => id !== finding.id))} />
        <span><strong>{title}</strong>{scope && <small>{scope}</small>}</span>
      </label>
    </li>;
  };
  const manualRow = (finding: HealthFinding) => {
    const scope = scopeLabel(finding);
    const advice = healthAdvice(locale, finding);
    return <li key={finding.id} className="environment-check">
      <Icon name="circle-help" size={16} />
      <div>
        <strong>{healthTitle(locale, finding)}</strong>
        {scope && <small>{scope}</small>}
        {advice && <p>{advice}</p>}
      </div>
    </li>;
  };
  return <Modal title={t(locale, '检查并修复', 'Check and repair')} locale={locale} wide preserveContentScroll onClose={onClose} footer={<div className="dialog-actions environment-actions">
    <Button disabled={busy || preview} onClick={() => setShowTasks(true)}>{t(locale, '任务状态修复', 'Task state repair')}</Button>
    <Button disabled={busy || !report} onClick={download}>{t(locale, '导出检查报告', 'Export report')}</Button>
    <Button disabled={busy || !libraryId || !inspectEnvironment} onClick={() => { void perform(); }}>{t(locale, '重新检查', 'Scan again')}</Button>
    {preview ? <><Button disabled={busy} onClick={() => setPreview(false)}>{t(locale, '返回选择', 'Back')}</Button><Button variant="primary" disabled={busy || readOnly || !selectedFindings.length} onClick={() => { void perform(selectedFindings.map((finding) => finding.id)); }}>{t(locale, '确认修复', 'Confirm repairs')}</Button></> : <Button variant="primary" disabled={busy || readOnly || !selectedFindings.length || Boolean(error)} onClick={() => setPreview(true)}>{t(locale, `修复所选（${selectedFindings.length}）`, `Repair selected (${selectedFindings.length})`)}</Button>}
  </div>}>
    <div className="environment-health" aria-busy={busy}>
      {error && <p role="alert">{errorText}</p>}
      {readOnly && !busy && <p>{t(locale, '当前项目库为只读模式，仅可检查。', 'This library is read-only. Checks are available; repairs are disabled.')}</p>}
      {busy && <LoadingIndicator centered>{t(locale, '正在检查或验证修复结果…', 'Checking or verifying repairs…')}</LoadingIndicator>}
      {!busy && report && <>
        {report.repairedIds.length > 0 && <p role="status">{t(locale, `已修复 ${report.repairedIds.length} 项并重新检查。`, `Repaired and verified ${report.repairedIds.length} item(s).`)} {report.restartRequired && t(locale, '请重启应用以重新加载修复结果。', 'Restart the app to reload the repaired data.')}</p>}
        {report.failedIds.length > 0 && <p role="alert">{t(locale, `${report.failedIds.length} 项修复未能验证成功，请保留备份并重新检查。`, `${report.failedIds.length} repair(s) could not be verified. Keep the backups and scan again.`)}</p>}
        {report.skippedIds.length > 0 && <p>{t(locale, `${report.skippedIds.length} 项已变化或不再可修复，已跳过。`, `${report.skippedIds.length} item(s) changed or are no longer repairable and were skipped.`)}</p>}
        {preview ? <section className="environment-preview">
          <h3>{t(locale, '确认修复影响', 'Review repair impact')}</h3>
          <ul className="environment-checks">{selectedFindings.map((finding) => <li key={finding.id} className="environment-check environment-check--preview">
            <strong>{healthTitle(locale, finding)}</strong>
            <small>{scopeLabel(finding)}</small>
            <p>{healthRepairImpact(locale, finding)}</p>
          </li>)}</ul>
        </section> : <>
          <section>
            <h3>{t(locale, '可修复项', 'Available repairs')}</h3>
            {repairable.length > 0 ? <ul className="environment-checks">{repairable.map(repairRow)}</ul>
              : <p className="environment-health__empty">{t(locale, '当前没有可自动修复的项目库问题。', 'No automatic repairs are available for this library.')}</p>}
          </section>
          {manual.length > 0 && <section>
            <h3>{t(locale, '需手动处理', 'Needs manual attention')}</h3>
            <ul className="environment-checks">{manual.map(manualRow)}</ul>
          </section>}
        </>}
      </>}
    </div>
  </Modal>;
};
