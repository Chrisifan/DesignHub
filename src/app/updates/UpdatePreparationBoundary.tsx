import { useEffect, useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { t } from '../studio/ui';
import { updatePreparation } from './preparation';
import { LoadingIndicator, PopoverPresence } from '../studio/overlay';
import './updates.css';

export const UpdatePreparationBoundary = ({ locale }: { locale: Locale }) => {
  const [preparing, setPreparing] = useState(false);
  useEffect(() => {
    if (!preparing) return;
    const block = (event: KeyboardEvent): void => { event.preventDefault(); event.stopImmediatePropagation(); };
    document.addEventListener('keydown', block, true);
    return () => document.removeEventListener('keydown', block, true);
  }, [preparing]);
  useEffect(() => getDesktopApi().onPrepareAppUpdate?.(async () => {
    setPreparing(true);
    // Allow React to paint the input-blocking dialog before draining queued writes.
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await updatePreparation.flush();
  }, () => setPreparing(false)), []);
  return <PopoverPresence>{preparing && <div className="update-preparation" role="dialog" aria-modal="true" aria-label={t(locale, '准备安装更新', 'Preparing update installation')} tabIndex={-1} onKeyDown={(event) => { event.preventDefault(); event.stopPropagation(); }}>
    <LoadingIndicator>{t(locale, '正在保存并准备重启…', 'Saving before restarting…')}</LoadingIndicator>
  </div>}</PopoverPresence>;
};
