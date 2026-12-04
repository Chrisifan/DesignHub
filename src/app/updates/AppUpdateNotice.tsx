import { useEffect, useState } from 'react';
import type { UpdateStatus } from '../../features/updates/model';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { AppUpdateSettings } from '../studio/AppUpdateSettings';
import { Drawer } from '../studio/Drawer';
import { Button, t } from '../studio/ui';
import './updates.css';

export const AppUpdateNotice = ({ locale }: { locale: Locale }) => {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [dismissed, setDismissed] = useState('');
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try { const next = await getDesktopApi().getAppUpdateStatus?.(); if (active && next) setStatus(next); } catch { /* Retry on the next poll. */ }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, []);
  const identity = `${status?.version}:${status?.state}`;
  if (!status || (!opened && (!['available', 'downloaded'].includes(status.state) || dismissed === identity))) return null;
  const close = (): void => { setOpened(false); setDismissed(identity); };
  return <>
    {!opened && <aside className="app-update-notice" aria-label={t(locale, '版本更新提示', 'Update available')}>
      <span>{status.state === 'downloaded' ? t(locale, `版本 ${status.version} 已就绪`, `Version ${status.version} is ready`) : t(locale, `发现新版本 ${status.version}`, `Version ${status.version} is available`)}</span>
      <Button onClick={() => setOpened(true)}>{t(locale, '查看更新', 'View update')}</Button>
      <Button variant="ghost" onClick={() => setDismissed(identity)}>{t(locale, '稍后', 'Later')}</Button>
    </aside>}
    <Drawer open={opened} title={t(locale, '应用更新', 'Application updates')} onClose={close} locale={locale} footer={<Button onClick={close}>{t(locale, '稍后', 'Later')}</Button>}>
      <AppUpdateSettings locale={locale} />
    </Drawer>
  </>;
};
