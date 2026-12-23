import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ToolActivity } from '../../features/delivery/tool-activity';
import { getDesktopApi } from '../../platform/runtime';
import { psdExportStore } from './psd-export-store';

export const useToolActivities = (libraryId: string | undefined, projectId: string) => {
  const scope = `${libraryId}:${projectId}`;
  const activeScope = useRef(scope);
  activeScope.current = scope;
  const [snapshot, setSnapshot] = useState<{ scope: string; entries: ToolActivity[] }>({ scope, entries: [] });
  const jobs = useSyncExternalStore(psdExportStore.subscribe, psdExportStore.getSnapshot);
  const update = useCallback((entry: ToolActivity) => {
    if (activeScope.current !== scope) return;
    setSnapshot((current) => ({ scope, entries: [...(current.scope === scope ? current.entries : []).filter((item) => item.id !== entry.id), entry] }));
  }, [scope]);
  const refresh = useCallback(async () => {
    if (!libraryId) return;
    const loaded = await getDesktopApi().listToolActivities?.({ libraryId, projectId });
    if (!loaded || activeScope.current !== scope) return;
    setSnapshot((current) => {
      const entries = current.scope === scope ? current.entries : [];
      const merged = new Map(entries.map((entry) => [entry.id, entry]));
      for (const entry of loaded) {
        const previous = merged.get(entry.id);
        if (previous && (entry.updatedAt < previous.updatedAt || previous.state !== 'running' && entry.state === 'running')) continue;
        if (previous?.updatedAt === entry.updatedAt && JSON.stringify(previous) === JSON.stringify(entry)) continue;
        merged.set(entry.id, entry);
      }
      if (current.scope === scope && merged.size === entries.length && entries.every((entry) => merged.get(entry.id) === entry)) return current;
      return { scope, entries: [...merged.values()] };
    });
  }, [libraryId, projectId, scope]);
  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { if (!disposed) await refresh(); } catch { /* Retain the last history during IPC reconnection. */ }
      if (!disposed) timer = setTimeout(() => { void poll(); }, 700);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [refresh]);
  const merged = new Map((snapshot.scope === scope ? snapshot.entries : []).map((entry) => [entry.id, entry]));
  for (const job of jobs) {
    if (job.libraryId !== libraryId || job.projectId !== projectId) continue;
    const previous = merged.get(job.requestId);
    const terminal = ['completed', 'cancelled', 'failed'].includes(job.progress.stage);
    if (previous && (previous.state !== 'running' || !terminal)) continue;
    merged.set(job.requestId, { id: job.requestId, projectId, designId: job.designId, title: job.title, tool: 'export-psd', format: 'psd', state: job.progress.stage === 'completed' ? 'completed' : job.progress.stage === 'cancelled' ? 'cancelled' : job.progress.stage === 'failed' ? 'failed' : 'running', createdAt: previous?.createdAt ?? job.createdAt ?? '', updatedAt: job.createdAt ?? '', path: job.result?.path, error: job.error });
  }
  return { activities: [...merged.values()], refresh, update };
};
