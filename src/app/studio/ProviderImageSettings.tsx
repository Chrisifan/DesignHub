import { useEffect, useRef, useState } from 'react';
import { defaultProviderImageCompressionThresholdMb, isProviderImageCompressionThresholdMb } from '../../features/workspace/settings';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { Field, Icon, t } from './ui';

export const ProviderImageSettings = ({ locale, libraryId, readOnly = false }: { locale: Locale; libraryId?: string; readOnly?: boolean }) => {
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
  return <section className="settings-section" aria-label={t(locale, '模型图片', 'Model images')}>
    <div className="settings-section-heading"><span className="settings-icon"><Icon name="image" size={19} /></span><div>
      <h2>{t(locale, '模型图片', 'Model images')}</h2>
      <p>{t(locale, '设置发送给模型前触发图片压缩的文件大小，默认 20 MB。', 'Set the file size that triggers image compression before model requests. Default: 20 MB.')}</p>
    </div></div>
    <div><div className="settings-control"><Field label={t(locale, '模型图片压缩阈值（MB）', 'Model image compression threshold (MB)')}>
      <input type="number" min="1" step="1" aria-label={t(locale, '模型图片压缩阈值（MB）', 'Model image compression threshold (MB)')} aria-invalid={message === 'invalid'} value={value} disabled={!ready || readOnly} onChange={(event) => { setValue(event.target.value); save(event.target.value); }} onBlur={() => save(value)} onKeyDown={(event) => { if (event.key === 'Enter') save(value); }} />
    </Field><span role="status">{message === 'saving' ? t(locale, '正在保存…', 'Saving…') : message === 'saved' ? t(locale, '已保存', 'Saved') : t(locale, '更改会自动保存', 'Changes save automatically')}</span></div>
    <p>{t(locale, '仅在文件大小超过阈值时压缩，保留图片分辨率。该值不是压缩后的大小上限；PSD 拆层还会适配模型画布。更改会自动保存，用于后续请求。', 'Compression runs only when the file exceeds this threshold, preserving image resolution. This is not an output size cap; PSD extraction also fits a model canvas. Changes save automatically and apply to subsequent requests.')}</p>
    {message === 'invalid' && <p role="alert">{t(locale, '请输入大于 0 的整数。', 'Enter a whole number greater than 0.')}</p>}
    {(message === 'error' || message === 'load-error') && <p role="alert">{message === 'load-error' ? t(locale, '读取设置失败，请重新打开设置。', 'Could not load settings. Reopen settings to retry.') : t(locale, '保存失败，按 Enter 或移出输入框可重试。', 'Save failed. Press Enter or leave the field to retry.')}</p>}
    </div>
  </section>;
};
