import { useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { Locale } from '../i18n';
import { t } from './ui';
import './export-files.css';

export const exportFileName = (path: string) => path.split(/[/\\]/u).at(-1) ?? path;
const fileUrl = (path: string) => {
  const normalized = path.replaceAll('\\', '/');
  const encoded = normalized.split('/').map(encodeURIComponent).join('/').replace(/^([A-Za-z])%3A\//u, '$1:/');
  return normalized.startsWith('//') ? `file:${encoded}` : `file://${normalized.startsWith('/') ? '' : '/'}${encoded}`;
};

export const ExportFileLink = ({ libraryId, projectId, path, locale }: { libraryId: string; projectId: string; path: string; locale: Locale }) => {
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState(false);
  const open = async () => {
    if (opening) return;
    setOpening(true); setError(false);
    try { if (!await getDesktopApi().openExportedFile?.({ libraryId, projectId, path })) setError(true); }
    catch { setError(true); }
    finally { setOpening(false); }
  };
  return <><a className="export-file-link" href={fileUrl(path)} title={path} aria-busy={opening} onClick={(event) => { event.preventDefault(); void open(); }}>{exportFileName(path)}</a>{error && <p role="alert">{t(locale, '无法打开文件，请检查文件是否已移动、删除或无法访问。', 'Could not open the file. Check whether it was moved, deleted or is inaccessible.')}</p>}</>;
};
