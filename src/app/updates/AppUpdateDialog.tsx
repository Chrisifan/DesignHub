import type { UpdateStatus } from '../../features/updates/model';
import type { Locale } from '../i18n';
import { Button, Modal, t } from '../studio/ui';
import { LoadingIndicator } from '../studio/overlay';
import { updateErrorLabel, updateStatusLabel } from './update-copy';

export const AppUpdateDialog = ({ locale, status, busy, onClose, onDownload, onInstall }: {
  locale: Locale; status: UpdateStatus; busy: boolean; onClose: () => void; onDownload: () => void; onInstall: () => void;
}) => {
  const transferring = status.state === 'downloading' && status.downloadStage !== 'verify';
  const verifying = status.state === 'downloading' && status.downloadStage === 'verify';
  const ready = status.state === 'downloaded';
  const canDownload = status.state === 'available' || status.state === 'error';
  const label = updateStatusLabel(locale, status);
  const title = ready ? t(locale, '更新已就绪', 'Update ready') : verifying ? t(locale, '正在验证更新', 'Verifying update')
    : transferring ? t(locale, '正在下载更新', 'Downloading update') : status.state === 'installing' ? t(locale, '正在准备更新', 'Preparing update')
      : status.state === 'error' ? t(locale, '更新未完成', 'Update incomplete') : t(locale, '发现新版本', 'Update available');
  return <Modal title={title} locale={locale} onClose={() => onClose()} footer={<>
      <Button variant="ghost" onClick={() => onClose()}>{transferring || verifying ? t(locale, '后台下载', 'Continue in background') : t(locale, '稍后', 'Later')}</Button>
      {canDownload && <Button variant="primary" disabled={busy} onClick={() => { onDownload(); }}>{t(locale, status.state === 'error' ? '重新下载并更新' : '下载并更新', status.state === 'error' ? 'Retry download and update' : 'Download and update')}</Button>}
      {ready && <Button variant="primary" disabled={busy} onClick={() => { onInstall(); }}>{t(locale, '重启并安装', 'Restart and install')}</Button>}
    </>}>
      <div className="app-update-dialog">
        <div className="app-update-dialog__version"><span>Formelier</span><strong>{status.currentVersion}<span aria-hidden="true"> → </span>{status.version}</strong></div>
        {transferring || verifying || busy || status.state === 'installing' ? <LoadingIndicator>{label}</LoadingIndicator> : <p role="status">{label}</p>}
        {status.notes && <p className="app-update-dialog__notes">{status.notes}</p>}
        {transferring && status.total !== undefined && status.transferred !== undefined && <div className="app-update-dialog__transfer"><progress max={status.total} value={status.transferred} aria-label={t(locale, '已下载字节', 'Downloaded bytes')} /><span>{(status.transferred / 1024 ** 2).toFixed(1)} / {(status.total / 1024 ** 2).toFixed(1)} MB</span></div>}
        {canDownload && <p className="app-update-dialog__hint">{t(locale, '确认后开始下载，验证完成将自动保存并重启安装。当前任务未结束时会暂缓重启。', 'After confirmation, the update will download, verify, save your work and restart. Active tasks will defer the restart.')}</p>}
        {ready && !status.error && <p className="app-update-dialog__hint">{t(locale, '更新已下载并验证，重启后生效。', 'The update is downloaded and verified. Restart to apply it.')}</p>}
        {status.error && <p role="alert">{updateErrorLabel(locale, status.error)}</p>}
      </div>
    </Modal>;
};
