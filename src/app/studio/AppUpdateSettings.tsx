import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../features/updates/model';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Button, Icon, t } from './ui';
import '../updates/updates.css';

const statusLabel = (locale: Locale, status: UpdateStatus): string => {
  switch (status.state) {
    case 'unconfigured': return t(locale, '此版本尚未配置更新服务。', 'Updates are not configured for this build.');
    case 'unsupported': return t(locale, '当前运行方式不支持在线升级。', 'Online updates are unavailable in this build.');
    case 'checking': return t(locale, '正在检查更新…', 'Checking for updates…');
    case 'available': return t(locale, `发现新版本 ${status.version}`, `Version ${status.version} is available`);
    case 'downloading': return t(locale, '正在下载更新…', 'Downloading update…');
    case 'downloaded': return t(locale, `版本 ${status.version} 已下载`, `Version ${status.version} is ready`);
    case 'installing': return t(locale, '正在准备重启安装…', 'Preparing to restart and install…');
    case 'up-to-date': return t(locale, '已是最新版本。', 'You are up to date.');
    case 'error': return t(locale, '更新未完成，请重试。', 'The update did not complete. Try again.');
    default: return t(locale, '可检查是否有新版本。', 'Check for a new version.');
  }
};
const errorLabel = (locale: Locale, error: UpdateStatus['error']): string => {
  if (error === 'UPDATE_WORK_ACTIVE') return t(locale, '请等待当前任务和保存操作完成后再安装。', 'Wait for current tasks and saves to finish before installing.');
  if (error === 'UPDATE_SAVE_FAILED') return t(locale, '保存未成功，已保留当前会话。请确认保存后重试。', 'Saving failed. Your session remains open; save your work and retry.');
  if (error === 'UPDATE_INSTALL_FAILED') return t(locale, '无法启动安装，当前应用仍可使用。', 'Installation could not start. You can continue using the app.');
  return t(locale, '无法完成更新，请检查网络或稍后重试。', 'Could not complete the update. Check your connection or try later.');
};

export const AppUpdateSettings = ({ locale }: { locale: Locale }) => {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try { const next = await getDesktopApi().getAppUpdateStatus?.(); if (!cancelled && next) setStatus(next); } catch { /* Keep the last observed state. */ }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 1500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, []);
  const act = async (action: 'check' | 'download' | 'install'): Promise<void> => {
    setBusy(true);
    try {
      const api = getDesktopApi();
      const next = await (action === 'check' ? api.checkAppUpdate?.() : action === 'download' ? api.downloadAppUpdate?.() : api.installAppUpdate?.());
      if (next) setStatus(next);
    } catch { setStatus((current) => current ? { ...current, error: 'UPDATE_INSTALL_FAILED' } : current); }
    finally { setBusy(false); }
  };
  const disabled = !status || ['unconfigured', 'unsupported', 'checking', 'downloading', 'installing'].includes(status.state);
  const canDownload = status?.state === 'available' || (status?.state === 'error' && status.error === 'UPDATE_DOWNLOAD_FAILED');
  return <section className="settings-section app-update-settings" aria-label={t(locale, '应用更新', 'Application updates')}>
    <div className="settings-section-heading"><span className="settings-icon"><Icon name="download" size={19} /></span><div><h2>{t(locale, '应用更新', 'Application updates')}</h2><p>{t(locale, '更新整个客户端，重启后生效。', 'Update the desktop client and apply it on restart.')}</p></div></div>
    <div className="settings-control"><div className="app-update-settings__details">
      <strong>{t(locale, '当前版本', 'Installed version')} {status?.currentVersion ?? '—'}</strong>
      {status?.channel === 'test' && <p>{t(locale, '本机测试通道 · 请使用测试项目库', 'Local test channel · Use a test project library')}</p>}
      <p role="status">{status ? statusLabel(locale, status) : t(locale, '正在读取更新状态…', 'Loading update status…')}</p>
      {status?.notes && status.version !== status.currentVersion && <p className="app-update-settings__notes">{status.notes}</p>}
      {status?.error && <p role="alert">{errorLabel(locale, status.error)}</p>}
      {status?.state === 'downloaded' && <p>{t(locale, '也可以稍后继续使用；下次正常启动时可能自动安装已下载的更新。', 'You can continue this session. The downloaded update may install on the next launch.')}</p>}
    </div></div>
    <div className="app-update-settings__actions">
      {status?.state === 'downloaded' ? <Button variant="primary" disabled={busy} onClick={() => { void act('install'); }}>{t(locale, '重启并安装', 'Restart and install')}</Button>
        : canDownload ? <Button variant="primary" disabled={busy} onClick={() => { void act('download'); }}>{t(locale, '下载更新', 'Download update')}</Button>
          : <Button disabled={busy || disabled} onClick={() => { void act('check'); }}>{status?.state === 'downloading' ? t(locale, '正在下载…', 'Downloading…') : t(locale, '检查更新', 'Check for updates')}</Button>}
    </div>
  </section>;
};
