import type { ProjectDesign } from '../../features/projects/metadata';
import { isPsdExportActive, type PsdExportJob } from '../../features/delivery/psd-export';
import { getDesktopApi } from '../../platform/runtime';

export const createPsdExportStore = () => {
  let jobs: PsdExportJob[] = [];
  const listeners = new Set<() => void>();
  const dismissed = new Set<string>();
  const emit = () => listeners.forEach((listener) => listener());
  const update = (id: string, patch: Partial<PsdExportJob>) => { jobs = jobs.map((job) => job.requestId === id ? { ...job, ...patch } : job); emit(); };
  const store = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => jobs,
    start: ({ libraryId, projectId, design, chooseDirectory }: { libraryId: string; projectId: string; design: ProjectDesign; chooseDirectory?: boolean }) => {
      const existing = jobs.find((job) => job.libraryId === libraryId && job.projectId === projectId && job.designId === design.id && isPsdExportActive(job));
      if (existing) return existing.requestId;
      const requestId = crypto.randomUUID();
      const job: PsdExportJob = { libraryId, projectId, requestId, designId: design.id, title: design.title, createdAt: new Date().toISOString(), progress: { stage: 'choosing', completed: 0, total: 1 } };
      jobs = [...jobs, job]; emit();
      const api = getDesktopApi();
      // This promise belongs to the application store, not the project view's lifetime.
      void Promise.resolve().then(() => {
        if (!api.exportProjectDesign) throw new Error('PSD_UNAVAILABLE');
        return api.exportProjectDesign({ libraryId, projectId, requestId, designId: design.id, format: 'psd', ...(chooseDirectory ? { chooseDirectory } : {}), scene: { version: 1, id: design.id, width: design.width, height: design.height, layers: [] } });
      }).then((result) => update(requestId, { ...(result ? { result } : {}), progress: { stage: result ? 'completed' : 'cancelled', completed: result?.layerCount ?? 0, total: result?.layerCount ?? 1 } }), (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        update(requestId, { error: message, progress: { ...job.progress, stage: message.includes('PSD_CANCELLED') ? 'cancelled' : 'failed' } });
      });
      return requestId;
    },
    refresh: async (libraryId: string) => {
      const api = getDesktopApi();
      if (api.listPsdExports) {
        const snapshot = await api.listPsdExports(libraryId);
        if (!snapshot) return;
        const current = new Map(jobs.map((job) => [job.requestId, job]));
        for (const job of snapshot) {
          const previous = current.get(job.requestId);
          if (job.libraryId === libraryId && !dismissed.has(job.requestId) && !(previous && !isPsdExportActive(previous) && isPsdExportActive(job))) current.set(job.requestId, { ...job, createdAt: job.createdAt ?? previous?.createdAt });
        }
        jobs = [...current.values()]; emit();
      } else {
        await Promise.all(jobs.filter((job) => job.libraryId === libraryId && isPsdExportActive(job)).map(async (job) => {
          const progress = await api.getPsdExportProgress?.(job);
          // The export promise owns terminal results in older clients.
          if (progress && isPsdExportActive({ ...job, progress }) && jobs.some((current) => current.requestId === job.requestId && isPsdExportActive(current))) update(job.requestId, { progress });
        }));
      }
    },
    cancel: async (job: PsdExportJob) => Boolean(await getDesktopApi().cancelPsdExport?.({ libraryId: job.libraryId, projectId: job.projectId, requestId: job.requestId })),
    dismiss: async (id: string): Promise<boolean> => {
      const job = jobs.find((entry) => entry.requestId === id);
      if (!job || isPsdExportActive(job)) return false;
      const api = getDesktopApi();
      try {
        if (api.dismissPsdExport && !await api.dismissPsdExport({ libraryId: job.libraryId, projectId: job.projectId, requestId: id })) return false;
      } catch { return false; }
      // Also ignore snapshots that were already in flight before the desktop acknowledged dismissal.
      dismissed.add(id); jobs = jobs.filter((entry) => entry.requestId !== id); emit();
      return true;
    },
  };
  return store;
};
export const psdExportStore = createPsdExportStore();
