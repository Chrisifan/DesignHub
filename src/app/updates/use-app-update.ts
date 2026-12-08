import { useEffect, useState } from 'react';
import { getDesktopApi } from '../../platform/runtime';
import type { UpdateStatus } from '../../features/updates/model';

export const useAppUpdate = () => {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      let next: UpdateStatus | null | undefined;
      try { next = await getDesktopApi().getAppUpdateStatus?.(); if (active && next) setStatus(next); } catch { /* Retain the last status while IPC reconnects. */ }
      if (active) timer = setTimeout(() => { void refresh(); }, next?.state === 'downloading' ? 300 : 1500);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, []);
  const act = async (action: 'check' | 'download' | 'install', installAfterDownload = false): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const api = getDesktopApi();
      const next = await (action === 'check' ? api.checkAppUpdate?.() : action === 'download' ? api.downloadAppUpdate?.(installAfterDownload) : api.installAppUpdate?.());
      if (next) setStatus(next);
    } catch {
      setStatus((current) => current ? { ...current, error: action === 'check' ? 'UPDATE_DISCOVERY_FAILED' : action === 'download' ? 'UPDATE_DOWNLOAD_FAILED' : 'UPDATE_INSTALL_FAILED', state: action === 'install' ? 'downloaded' : 'error' } : current);
    } finally { setBusy(false); }
  };
  return { status, busy, act };
};
