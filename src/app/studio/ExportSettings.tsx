import { useEffect, useRef, useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Button, t } from './ui';
import { SettingsHeading } from './SettingsHeading';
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
  return <section className="settings-section" aria-label={t(locale, '文件导出', 'File export')}>
    <SettingsHeading locale={locale} icon="folder-open" title={t(locale, '文件导出', 'File export')}>
      {t(locale, '画布和对话导出统一使用此目录，重启后仍然有效。也可以在对话导出时快捷设置；生成的文件会提供打开链接。', 'Canvas and conversation exports use this folder, including after restarting. You can also set the folder from an export conversation. Exported files include a link to open them.')}
    </SettingsHeading>
    <div><div className="settings-control export-settings-control">
      <p className="export-settings-path">{directory ?? t(locale, '尚未设置导出目录', 'No export folder selected')}</p>
      <Button icon="folder" disabled={state === 'loading' || state === 'saving'} onClick={() => { void choose(); }}>{directory ? t(locale, '更改导出目录', 'Change export folder') : t(locale, '选择导出目录', 'Choose export folder')}</Button>
      <span role="status">{state === 'saved' ? t(locale, '已保存', 'Saved') : state === 'saving' ? t(locale, '正在保存…', 'Saving…') : ''}</span>
    </div>
    {state === 'error' && <p role="alert">{t(locale, '无法读取或保存导出目录，请重新选择可写的文件夹。', 'Could not save or load the export folder. Choose a writable folder to retry.')}</p>}
    </div>
  </section>;
};
