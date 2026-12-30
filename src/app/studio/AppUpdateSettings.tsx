import { useState } from 'react';
import { AppUpdateDialog } from '../updates/AppUpdateDialog';
import { OverlayPresence } from './overlay';
import { useAppUpdate } from '../updates/use-app-update';
import { updateStatusLabel, updateErrorLabel } from '../updates/update-copy';
import type { Locale } from '../i18n';
import { Button, t } from './ui';
import { SettingsRow } from './SettingsRow';
import '../updates/updates.css';

export const AppUpdateSettings = ({ locale }: { locale: Locale }) => {
  const { status, busy, act } = useAppUpdate();
  const [opened, setOpened] = useState(false);
  const disabled = !status || ['unconfigured', 'unsupported', 'checking', 'downloading', 'installing'].includes(status.state);
  const canDownload = status?.state === 'available' || (status?.state === 'error' && ['UPDATE_DOWNLOAD_FAILED', 'UPDATE_SIZE_UNAVAILABLE'].includes(status.error ?? ''));
  const statusText = status?.state === 'unsupported' ? t(locale, '暂不支持在线更新', 'Updates unavailable')
    : status?.state === 'unconfigured' ? t(locale, '尚未配置更新服务', 'Updates not configured')
      : status ? updateStatusLabel(locale, status) : t(locale, '正在读取…', 'Loading…');
  return <><section className="settings-section settings-row-section app-update-settings" aria-label={t(locale, '应用更新', 'Application updates')}>
    <SettingsRow label={t(locale, '应用更新', 'Application updates')}>
      <div className="app-update-settings__details">
        <strong>{status?.currentVersion ?? '—'}</strong>
        <p role="status">{statusText}</p>
      </div>
      <div className="app-update-settings__actions">
        {status?.state === 'downloaded' ? <Button variant="primary" disabled={busy} onClick={() => { void act('install'); }}>{t(locale, '重启并安装', 'Restart and install')}</Button>
          : canDownload ? <Button variant="primary" disabled={busy} onClick={() => setOpened(true)}>{t(locale, '下载更新', 'Download update')}</Button>
            : <Button disabled={busy || disabled} onClick={() => { void act('check'); }}>{status?.state === 'downloading' ? t(locale, '正在下载…', 'Downloading…') : t(locale, '检查更新', 'Check for updates')}</Button>}
      </div>
    </SettingsRow>
    {status?.channel === 'test' && <p className="settings-row-note">{t(locale, '测试通道 · 请使用测试项目库', 'Test channel · Use a test project library')}</p>}
    {status?.notes && status.version !== status.currentVersion && <details className="app-update-settings__release-notes"><summary>{t(locale, '更新说明', 'Release notes')}</summary><p className="app-update-settings__notes">{status.notes}</p></details>}
    {status?.error && <p role="alert">{updateErrorLabel(locale, status.error)}</p>}
    {status?.state === 'downloading' && status.progress !== undefined && <progress max={100} value={status.progress} aria-label={t(locale, '更新下载进度', 'Update download progress')} />}
  </section>
    <OverlayPresence>{opened && status && <AppUpdateDialog locale={locale} status={status} busy={busy} onClose={() => setOpened(false)} onDownload={() => { setOpened(false); void act('download', true); }} onInstall={() => { void act('install'); }} />}</OverlayPresence>
  </>;
};
