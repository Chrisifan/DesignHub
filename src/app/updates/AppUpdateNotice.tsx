import { useState } from 'react';
import { newerVersion } from '../../features/updates/model';
import type { Locale } from '../i18n';
import { Icon, t } from '../studio/ui';
import { Tooltip } from '../studio/Tooltip';
import { updateStatusLabel } from './update-copy';
import { useAppUpdate } from './use-app-update';
import { AppUpdateDialog } from './AppUpdateDialog';
import { OverlayPresence } from '../studio/overlay';
import './updates.css';

export const AppUpdateNotice = ({ locale }: { locale: Locale }) => {
  const { status, busy, act } = useAppUpdate();
  const [opened, setOpened] = useState(false);
  if (!status || !status.version || !newerVersion(status.version, status.currentVersion)
    || !['available', 'downloading', 'downloaded', 'installing', 'error', 'checking'].includes(status.state)) return null;
  const transferring = status.state === 'downloading' && status.downloadStage !== 'verify';
  const verifying = status.state === 'downloading' && status.downloadStage === 'verify';
  const progress = status.progress;
  const ready = status.state === 'downloaded';
  const label = updateStatusLabel(locale, status);
  return <div className="app-update-entry">
    <Tooltip content={label} asChild placement="right">
      <button type="button" className="app-update-trigger" aria-label={label} aria-haspopup="dialog" aria-expanded={opened} onClick={() => setOpened(true)}>
        <span className={`app-update-trigger__disc${transferring ? ' is-downloading' : ''}`}>
          {transferring && progress !== undefined ? <span className="app-update-trigger__percent">{progress}%</span> : <Icon name={ready ? 'check' : status.error ? 'circle-alert' : 'download'} size={19} />}
        </span>
        {(transferring || verifying) && <span className={`app-update-trigger__ring${progress === undefined || verifying ? ' is-verifying' : ''}`}
          role="progressbar" aria-label={t(locale, '更新下载进度', 'Update download progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}
          aria-valuetext={verifying ? t(locale, '下载完成，正在验证', 'Download complete, verifying') : progress === undefined ? t(locale, '正在连接', 'Connecting') : `${progress}%`}>
          <svg viewBox="0 0 40 40" aria-hidden="true"><circle className="app-update-trigger__track" cx="20" cy="20" r="18" /><circle className="app-update-trigger__fill" cx="20" cy="20" r="18" pathLength="100" strokeDasharray={`${progress === undefined || verifying ? 24 : progress} 100`} /></svg>
        </span>}
      </button>
    </Tooltip>
    <OverlayPresence>{opened && <AppUpdateDialog locale={locale} status={status} busy={busy} onClose={() => setOpened(false)} onDownload={() => { setOpened(false); void act('download', true); }} onInstall={() => { void act('install'); }} />}</OverlayPresence>
  </div>;
};
