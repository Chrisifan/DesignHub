import { useState } from 'react';
import { AppUpdateDialog } from '../updates/AppUpdateDialog';
import { useAppUpdate } from '../updates/use-app-update';
import { updateStatusLabel, updateErrorLabel } from '../updates/update-copy';
import type { Locale } from '../i18n';
import { Button, t } from './ui';
import { SettingsHeading } from './SettingsHeading';
import '../updates/updates.css';

export const AppUpdateSettings = ({ locale }: { locale: Locale }) => {
  const { status, busy, act } = useAppUpdate();
  const [opened, setOpened] = useState(false);
  const disabled = !status || ['unconfigured', 'unsupported', 'checking', 'downloading', 'installing'].includes(status.state);
  const canDownload = status?.state === 'available' || (status?.state === 'error' && ['UPDATE_DOWNLOAD_FAILED', 'UPDATE_SIZE_UNAVAILABLE'].includes(status.error ?? ''));
  return <><section className="settings-section app-update-settings" aria-label={t(locale, '应用更新', 'Application updates')}>
    <SettingsHeading locale={locale} icon="download" title={t(locale, '应用更新', 'Application updates')}>
      {t(locale, '更新整个客户端，重启后生效。下载完成后也可以继续使用，下次正常启动时可能自动安装。', 'Update the desktop client and apply it on restart. You can continue using the app after downloading; the update may install on the next launch.')}
    </SettingsHeading>
    <div className="settings-control"><div className="app-update-settings__details">
      <strong>{t(locale, '当前版本', 'Installed version')} {status?.currentVersion ?? '—'}</strong>
      {status?.channel === 'test' && <p>{t(locale, '测试通道 · 请使用测试项目库', 'Test channel · Use a test project library')}</p>}
      <p role="status">{status ? updateStatusLabel(locale, status) : t(locale, '正在读取更新状态…', 'Loading update status…')}</p>
      {status?.notes && status.version !== status.currentVersion && <p className="app-update-settings__notes">{status.notes}</p>}
      {status?.error && <p role="alert">{updateErrorLabel(locale, status.error)}</p>}
      {status?.state === 'downloading' && status.progress !== undefined && <progress max={100} value={status.progress} aria-label={t(locale, '更新下载进度', 'Update download progress')} />}
    </div>
    <div className="app-update-settings__actions">
      {status?.state === 'downloaded' ? <Button variant="primary" disabled={busy} onClick={() => { void act('install'); }}>{t(locale, '重启并安装', 'Restart and install')}</Button>
        : canDownload ? <Button variant="primary" disabled={busy} onClick={() => setOpened(true)}>{t(locale, '下载更新', 'Download update')}</Button>
          : <Button disabled={busy || disabled} onClick={() => { void act('check'); }}>{status?.state === 'downloading' ? t(locale, '正在下载…', 'Downloading…') : t(locale, '检查更新', 'Check for updates')}</Button>}
    </div>
    </div>
  </section>
    {opened && status && <AppUpdateDialog locale={locale} status={status} busy={busy} onClose={() => setOpened(false)} onDownload={() => { setOpened(false); void act('download', true); }} onInstall={() => { void act('install'); }} />}
  </>;
};
