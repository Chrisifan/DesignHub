import type { UpdateStatus } from '../../features/updates/model';
import type { Locale } from '../i18n';
import { t } from '../studio/ui';

export const updateStatusLabel = (locale: Locale, status: UpdateStatus): string => {
  switch (status.state) {
    case 'unconfigured': return t(locale, '此版本尚未配置更新服务。', 'Updates are not configured for this build.');
    case 'unsupported': return t(locale, '当前运行方式不支持在线升级。', 'Online updates are unavailable in this build.');
    case 'checking': return t(locale, '正在检查更新…', 'Checking for updates…');
    case 'available': return t(locale, `发现新版本 ${status.version}`, `Version ${status.version} is available`);
    case 'downloading': return status.downloadStage === 'verify' ? t(locale, '下载完成，正在验证更新…', 'Download complete. Verifying update…')
      : status.progress === undefined ? t(locale, '正在连接下载…', 'Connecting to download…') : t(locale, `正在下载更新 ${status.progress}%`, `Downloading update ${status.progress}%`);
    case 'downloaded': return t(locale, `版本 ${status.version} 已就绪`, `Version ${status.version} is ready`);
    case 'installing': return t(locale, '正在准备重启安装…', 'Preparing to restart and install…');
    case 'up-to-date': return t(locale, '已是最新版本。', 'You are up to date.');
    case 'error': return t(locale, '更新未完成，请重试。', 'The update did not complete. Try again.');
    default: return t(locale, '将自动检查新版本。', 'Updates are checked automatically.');
  }
};
export const updateErrorLabel = (locale: Locale, error: UpdateStatus['error']): string => {
  if (error === 'UPDATE_SIZE_UNAVAILABLE') return t(locale, '更新服务器未提供文件大小，无法计算下载进度。请稍后重试或联系维护者。', 'The update server did not provide a file size. Download progress is unavailable; retry later or contact support.');
  if (error === 'UPDATE_WORK_ACTIVE') return t(locale, '更新已就绪。请等待当前任务和保存操作完成后，再点击重启安装。', 'The update is ready. Wait for current tasks and saves to finish, then restart and install.');
  if (error === 'UPDATE_SAVE_FAILED') return t(locale, '保存未成功，已保留当前会话。请确认保存后重试。', 'Saving failed. Your session remains open; save your work and retry.');
  if (error === 'UPDATE_INSTALL_FAILED') return t(locale, '无法启动安装，当前应用仍可使用。请重试。', 'Installation could not start. You can continue using the app and retry.');
  return t(locale, '无法完成更新。请检查网络及更新文件后重试。', 'Could not complete the update. Check your connection and update files, then retry.');
};
