import { useEffect, useId, useRef, useState } from 'react';
import { defaultProviderImageCompressionThresholdMb, isProviderImageCompressionThresholdMb } from '../../features/workspace/settings';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { t } from './ui';
import { SettingsRow } from './SettingsRow';

export const ProviderImageSettings = ({ locale, libraryId, readOnly = false }: { locale: Locale; libraryId?: string; readOnly?: boolean }) => {
  const inputId = useId();
  const [value, setValue] = useState(String(defaultProviderImageCompressionThresholdMb));
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState<'saving' | 'saved' | 'error' | 'load-error' | 'invalid' | null>(null);
  const writes = useRef(Promise.resolve());
  const revision = useRef(0);
  const requested = useRef<number | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    let disposed = false;
    mounted.current = true;
    revision.current += 1; requested.current = null;
    setReady(false); setMessage(null); setValue(String(defaultProviderImageCompressionThresholdMb));
    if (!libraryId) return () => { mounted.current = false; };
    void Promise.resolve().then(() => getDesktopApi().loadWorkspaceSettings?.(libraryId)).then((settings) => {
      if (!disposed) { const threshold = settings?.providerImageCompressionThresholdMb ?? defaultProviderImageCompressionThresholdMb; requested.current = threshold; setValue(String(threshold)); setReady(true); }
    }, () => { if (!disposed) setMessage('load-error'); });
    return () => { disposed = true; mounted.current = false; };
  }, [libraryId]);
  const save = (next: string) => {
    const threshold = Number(next);
    if (!libraryId || !ready || readOnly) return;
    if (!isProviderImageCompressionThresholdMb(threshold)) {
      revision.current += 1; requested.current = null; setMessage('invalid'); return;
    }
    if (requested.current === threshold) return;
    requested.current = threshold;
    const current = ++revision.current;
    const api = getDesktopApi();
    setMessage('saving');
    // Serialize writes without tying their lifetime to the settings view.
    writes.current = writes.current.then(async () => {
      let saved = false;
      try {
        const stored = await api.loadWorkspaceSettings?.(libraryId);
        saved = Boolean(await api.saveWorkspaceSettings?.(libraryId, {
          ...stored, formatVersion: 1,
          backup: stored?.backup ?? { destinationParentDirectory: null, schedule: 'manual', lastRunAt: null, lastArtifactPath: null },
          providerImageCompressionThresholdMb: threshold,
        }));
      } catch { /* Keep the input available for retry. */ }
      if (mounted.current && revision.current === current) {
        if (!saved) requested.current = null;
        setMessage(saved ? 'saved' : 'error');
      }
    });
  };
  return <section className="settings-section settings-row-section" aria-label={t(locale, '模型图片', 'Model images')}>
    <SettingsRow label={t(locale, '图片压缩阈值', 'Image compression')} htmlFor={inputId}>
      <div className="settings-row__input-unit">
        <input id={inputId} type="number" min="1" step="1" aria-label={t(locale, '模型图片压缩阈值（MB）', 'Model image compression threshold (MB)')} title={t(locale, '超过此大小时压缩，保留分辨率。', 'Compress larger files while keeping resolution.')} aria-invalid={message === 'invalid'} value={value} disabled={!ready || readOnly} onChange={(event) => { setValue(event.target.value); save(event.target.value); }} onBlur={() => save(value)} onKeyDown={(event) => { if (event.key === 'Enter') save(value); }} />
        <span aria-hidden="true">MB</span>
      </div>
    </SettingsRow>
    <p role="status">{message === 'saving' ? t(locale, '正在保存…', 'Saving…') : message === 'saved' ? t(locale, '已保存', 'Saved') : ''}</p>
    {message === 'invalid' && <p role="alert">{t(locale, '请输入大于 0 的整数。', 'Enter a whole number greater than 0.')}</p>}
    {(message === 'error' || message === 'load-error') && <p role="alert">{message === 'load-error' ? t(locale, '读取设置失败，请重新打开设置。', 'Could not load settings. Reopen settings to retry.') : t(locale, '保存失败，按 Enter 或移出输入框可重试。', 'Save failed. Press Enter or leave the field to retry.')}</p>}
  </section>;
};
