import { useEffect, useRef, useState } from 'react';
import type { HealthApi, HealthFinding, HealthGroup, HealthReport } from '../../features/health/model';
import type { Locale } from '../i18n';
import type { DesktopApi } from '../../platform/contracts';
import { Button, Icon, Modal, t } from './ui';
import { TaskRepairDialog } from './TaskRepairDialog';
import { ConversationSettings } from './ConversationSettings';
import { healthAdvice, healthGroupTitle, healthRepairImpact, healthTitle } from './health-copy';
import './environment-repair.css';
const groups: HealthGroup[] = ['library', 'projects', 'tasks', 'agent', 'providers', 'dependencies'];
export const EnvironmentRepairDialog = ({ locale, libraryId, readOnly = false, inspectEnvironment, repairTasks, onClose, onRepaired, onOpenConnections, onViewTasks }: {
  locale: Locale; libraryId?: string; readOnly?: boolean; inspectEnvironment?: HealthApi; repairTasks?: DesktopApi['repairTasks']; onClose: () => void; onRepaired?: () => void; onOpenConnections?: () => void; onViewTasks?: () => void;
}) => {
  const [view, setView] = useState<'environment' | 'tasks' | 'settings'>('environment');
  const [report, setReport] = useState<HealthReport | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showHealthy, setShowHealthy] = useState(false);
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
    void perform();
    return () => { ++sequence.current; working.current = false; };
  }, [libraryId, inspectEnvironment]);
  const selectedFindings = report?.findings.filter((finding) => selected.includes(finding.id) && finding.repair) ?? [];
  const download = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'formelier-environment-health.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  if (view === 'tasks') return <TaskRepairDialog locale={locale} libraryId={libraryId} readOnly={readOnly} repairTasks={repairTasks} onClose={onClose} onRepaired={onRepaired} onViewTasks={onViewTasks} onEnvironment={() => setView('environment')} />;
  if (view === 'settings') return <Modal title={t(locale, '对话与搜索', 'Conversation and search')} locale={locale} onClose={onClose} wide footer={<Button onClick={() => { setView('environment'); void perform(); }}>{t(locale, '返回环境检查', 'Back to environment checks')}</Button>}><ConversationSettings locale={locale} libraryId={libraryId} readOnly={readOnly} /></Modal>;
  const errorText = error === 'library' ? t(locale, '请先打开项目库，再检查运行环境。', 'Open a project library before checking the environment.') : error === 'unavailable' ? t(locale, '当前版本未提供环境检查接口，请更新桌面应用。', 'Environment checks are unavailable. Update the desktop app.') : error === 'active' ? t(locale, '仍有任务正在运行，请等待完成或停止任务后重新修复。', 'Tasks are still running. Wait or stop them before repairing.') : error === 'repair' ? t(locale, '修复未完成。原件备份会保留，请重新检查后处理剩余问题。', 'Repair was not completed. Original backups are retained; scan again before addressing remaining issues.') : t(locale, '检查未完成。请确认项目库可访问后重试。', 'Checks did not complete. Verify library access and try again.');
  const row = (finding: HealthFinding) => <li key={finding.id} className="environment-check" data-status={finding.status}>
    <div className="environment-check__heading">
      {finding.repair ? <input type="checkbox" aria-label={t(locale, '选择修复 ', 'Select repair ') + healthTitle(locale, finding)} disabled={busy || readOnly || preview || selected.length >= 500 && !selected.includes(finding.id)} checked={selected.includes(finding.id)} onChange={(event) => setSelected((current) => event.target.checked ? [...current, finding.id] : current.filter((id) => id !== finding.id))} /> : <Icon name={finding.status === 'ok' ? 'circle-check' : 'circle-help'} size={16} />}
      <strong>{healthTitle(locale, finding)}</strong><span>{finding.status === 'ok' ? t(locale, '正常', 'Passed') : finding.status === 'error' ? t(locale, '异常', 'Issue') : finding.status === 'warning' ? t(locale, '需关注', 'Attention') : t(locale, '未验证', 'Unverified')}</span>
    </div>
    {finding.subject && <small>{finding.subject}</small>}
    {healthAdvice(locale, finding) && <p>{healthAdvice(locale, finding)}</p>}
    <code>{finding.code}</code>
  </li>;
  return <Modal title={t(locale, '检查并修复', 'Check and repair')} locale={locale} wide onClose={onClose} footer={<div className="dialog-actions environment-actions">
    <Button disabled={busy} onClick={() => setView('tasks')}>{t(locale, '任务状态修复', 'Task state repair')}</Button>
    <Button disabled={busy || !report} onClick={download}>{t(locale, '导出检查报告', 'Export report')}</Button>
    <Button disabled={busy || !libraryId || !inspectEnvironment} onClick={() => { void perform(); }}>{t(locale, '重新检查', 'Scan again')}</Button>
    {preview ? <><Button disabled={busy} onClick={() => setPreview(false)}>{t(locale, '返回选择', 'Back')}</Button><Button variant="primary" disabled={busy || readOnly || !selectedFindings.length} onClick={() => { void perform(selectedFindings.map((finding) => finding.id)); }}>{t(locale, '确认修复', 'Confirm repairs')}</Button></> : <Button variant="primary" disabled={busy || readOnly || !selectedFindings.length || Boolean(error)} onClick={() => setPreview(true)}>{t(locale, `修复所选（${selectedFindings.length}）`, `Repair selected (${selectedFindings.length})`)}</Button>}
  </div>}>
    <div className="environment-health" aria-busy={busy}>
      <p>{t(locale, '检查项目库、Agent 状态、模型配置与本机依赖。普通检查不会发送模型请求；远端连接与工具协议仍需在模型连接中测试。', 'Check the library, Agent state, model configuration and local dependencies. No model requests are sent. Verify remote connections and tool protocol compatibility in Model connections.')}</p>
      <div className="environment-health__links">{onOpenConnections && <Button disabled={busy} onClick={onOpenConnections}>{t(locale, '模型连接', 'Model connections')}</Button>}<Button disabled={busy} onClick={() => setView('settings')}>{t(locale, '对话与搜索设置', 'Conversation and search settings')}</Button></div>
      {error && <p role="alert">{errorText}</p>}
      {readOnly && <p>{t(locale, '当前项目库为只读模式，仅可检查。', 'This library is read-only. Checks are available; repairs are disabled.')}</p>}
      {busy && <p role="status">{t(locale, '正在检查或验证修复结果…', 'Checking or verifying repairs…')}</p>}
      {report && <>
        <p role="status">{t(locale, `已检查 ${report.findings.length} 项 · 异常 ${report.findings.filter((item) => item.status === 'error').length} · 待确认 ${report.findings.filter((item) => ['warning', 'unverified'].includes(item.status)).length}`, `${report.findings.length} checks · ${report.findings.filter((item) => item.status === 'error').length} issues · ${report.findings.filter((item) => ['warning', 'unverified'].includes(item.status)).length} need attention or verification`)}</p>
        {report.repairedIds.length > 0 && <p role="status">{t(locale, `已修复 ${report.repairedIds.length} 项并重新检查。请重启应用，使配置和记录重新加载。`, `Repaired ${report.repairedIds.length} item(s) and rescanned. Restart the app to reload configuration and records.`)}</p>}
        {report.failedIds.length > 0 && <p role="alert">{t(locale, `${report.failedIds.length} 项修复未能验证成功，请保留备份并重新检查。`, `${report.failedIds.length} repair(s) could not be verified. Keep the backups and scan again.`)}</p>}
        {report.skippedIds.length > 0 && <p>{t(locale, `${report.skippedIds.length} 项已变化或不再可修复，已跳过。`, `${report.skippedIds.length} item(s) changed or are no longer repairable and were skipped.`)}</p>}
        {preview ? <section className="environment-preview"><h3>{t(locale, '确认修复影响', 'Review repair impact')}</h3><p>{t(locale, '修复期间会暂停业务请求。配置和记录会先保留同目录备份，不会重发模型任务。', 'Business requests pause during repairs. Configuration and records are backed up in the same directory. No model tasks are resubmitted.')}</p><ul>{selectedFindings.map((finding) => <li key={finding.id}><strong>{healthTitle(locale, finding)}</strong><p>{healthRepairImpact(locale, finding)}</p></li>)}</ul></section> : <>
          <label className="environment-health__toggle"><input type="checkbox" checked={showHealthy} onChange={(event) => setShowHealthy(event.target.checked)} />{t(locale, '显示正常项', 'Show passed checks')}</label>
          {groups.map((group) => {
            const entries = report.findings.filter((finding) => finding.group === group && (showHealthy || finding.status !== 'ok'));
            return entries.length ? <section key={group}><h3>{healthGroupTitle(locale, group)}</h3><ul className="environment-checks">{entries.map(row)}</ul></section> : null;
          })}
        </>}
      </>}
    </div>
  </Modal>;
};
