import { useEffect, useRef, useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Button, t } from './ui';
import { SettingsRow } from './SettingsRow';
import './export-files.css';

export const ExportSettings = ({ locale }: { locale: Locale }) => {
  const [directory, setDirectory] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'saving' | 'saved' | 'error'>('loading');
  const mounted = useRef(false);
  const inFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => getDesktopApi().loadExportDirectory?.()).then((value) => {
      if (mounted.current) { setDirectory(value ?? null); setState('ready'); }
    }, () => { if (mounted.current) setState('error'); });
    return () => { mounted.current = false; };
  }, []);
  const choose = async () => {
    if (inFlight.current) return;
    inFlight.current = true; setState('saving');
    try {
      const chooseDirectory = getDesktopApi().chooseExportDirectory;
      if (!chooseDirectory) throw new Error('EXPORT_UNAVAILABLE');
      const selected = await chooseDirectory();
      if (mounted.current) { if (selected) setDirectory(selected); setState(selected ? 'saved' : 'ready'); }
    } catch { if (mounted.current) setState('error'); }
    finally { inFlight.current = false; }
  };
  return <section className="settings-section settings-row-section" aria-label={t(locale, '文件导出', 'File export')}>
    <SettingsRow label={t(locale, '导出目录', 'Export folder')}>
      <p className="settings-row__value export-settings-path" title={directory ?? undefined}>{directory ?? t(locale, '尚未设置导出目录', 'No export folder selected')}</p>
      <Button aria-label={directory ? t(locale, '更改导出目录', 'Change export folder') : t(locale, '选择导出目录', 'Choose export folder')} disabled={state === 'loading' || state === 'saving'} onClick={() => { void choose(); }}>{directory ? t(locale, '更改', 'Change') : t(locale, '选择', 'Choose')}</Button>
    </SettingsRow>
    <p role="status">{state === 'saved' ? t(locale, '已保存', 'Saved') : state === 'saving' ? t(locale, '正在保存…', 'Saving…') : ''}</p>
    {state === 'error' && <p role="alert">{t(locale, '无法读取或保存导出目录，请重新选择可写的文件夹。', 'Could not save or load the export folder. Choose a writable folder to retry.')}</p>}
  </section>;
};
