import { useCallback, useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { t } from './ui';
import { ImageContextMenu } from './ImageContextMenu';
import { OverlayPresence } from './overlay';
import './export-files.css';

export const exportFileName = (path: string) => path.split(/[/\\]/u).at(-1) ?? path;
export const exportFileLabel = (path: string, locale: Locale): string => {
  const extension = path.split('.').at(-1)?.toLowerCase();
  if (extension === 'psd') return t(locale, '分层 PSD', 'Layered PSD');
  if (extension === 'pdf') return t(locale, 'PDF 文档', 'PDF document');
  if (['png', 'jpg', 'jpeg', 'webp'].includes(extension ?? '')) return t(locale, `${extension === 'jpg' ? 'JPEG' : extension!.toUpperCase()} 图片`, `${extension === 'jpg' ? 'JPEG' : extension!.toUpperCase()} image`);
  return t(locale, '导出文件', 'Exported file');
};
const fileUrl = (path: string) => {
  const normalized = path.replaceAll('\\', '/');
  const encoded = normalized.split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A\//u, '$1:/');
  return normalized.startsWith('//') ? `file:${encoded}` : `file://${normalized.startsWith('/') ? '' : '/'}${encoded}`;
};

export const ExportFileLink = ({ libraryId, projectId, path, locale, showCopy = false }: { libraryId: string; projectId: string; path: string; locale: Locale; showCopy?: boolean }) => {
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const closeMenu = useCallback(() => setMenu(undefined), []);
  const action = async (kind: 'open' | 'reveal' | 'copy') => {
    if (opening) return;
    setOpening(true); setError(''); setNotice('');
    try {
      const api = getDesktopApi();
      const perform = kind === 'open' ? api.openExportedFile : kind === 'reveal' ? api.revealExportedFile : api.copyExportedFile;
      if (!await perform?.({ libraryId, projectId, path })) throw new Error('FILE_ACTION_FAILED');
      if (kind === 'copy') setNotice(t(locale, '已复制文件', 'File copied'));
    }
    catch { setError(kind === 'open' ? t(locale, '无法打开文件，请检查文件是否已移动、删除或无法访问。', 'Could not open the file. Check whether it was moved, deleted or is inaccessible.') : t(locale, '操作失败，请检查文件是否仍然可用。', 'Could not complete the action. Check that the file is still available.')); }
    finally { setOpening(false); }
  };
  const label = exportFileLabel(path, locale);
  return <span className="export-file-result">
    <a className="export-file-link" href={fileUrl(path)} title={exportFileName(path)} aria-busy={opening} onClick={(event) => { event.preventDefault(); void action('open'); }} onContextMenu={(event) => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }} onKeyDown={(event) => {
      if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') { event.preventDefault(); const bounds = event.currentTarget.getBoundingClientRect(); setMenu({ x: bounds.left, y: bounds.bottom }); }
    }}>{label}</a>
    {showCopy && <button type="button" className="export-file-copy" disabled={opening} onClick={() => { void action('copy'); }}>{t(locale, '复制到剪贴板', 'Copy to clipboard')}</button>}
    {notice && <span role="status">{notice}</span>}
    {error && <span role="alert">{error}</span>}
    <OverlayPresence>{menu && <ImageContextMenu locale={locale} menuLabel={t(locale, '文件操作', 'File actions')} title={label} point={menu} onClose={closeMenu} actions={[
      { id: 'open', label: t(locale, '打开文件', 'Open file'), icon: 'external-link', run: () => { void action('open'); } },
      { id: 'reveal', label: t(locale, '在文件夹中显示', 'Show in folder'), icon: 'folder-open', run: () => { void action('reveal'); } },
      { id: 'copy', label: t(locale, '复制到剪贴板', 'Copy to clipboard'), icon: 'copy', run: () => { void action('copy'); } },
    ]} />}</OverlayPresence>
  </span>;
};
