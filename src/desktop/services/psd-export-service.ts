import { access, link, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { GeneratedImage } from '../../features/providers/adapter';
import { exportProjectDesign } from '../../features/delivery/export-document';
import type { PsdExportJob, PsdExportProgress, PsdExportResult, PsdExportScope } from '../../features/delivery/psd-export';
import type { Psd } from 'ag-psd';
import { abortable } from '../../features/tasks/cancellation';
import { buildLayeredPsd, type PsdProvider } from './layered-psd';

type Request = PsdExportScope & { designId: string; chooseDirectory?: boolean };
type Job = { scope: PsdExportScope; designId: string; title: string; createdAt: string; progress: PsdExportProgress; controller: AbortController; result?: PsdExportResult; error?: string };
export const createPsdExportService = (dependencies: {
  choosePath: (designId: string, input?: Request) => Promise<string | null>;
  loadSource: (input: Request) => Promise<Uint8Array>;
  resolveAdapter: () => Promise<PsdProvider>;
  generatedImageBytes: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; mimeType: string }>;
  recordExport?: (input: Request, result: PsdExportResult) => Promise<void>;
  encodePsd?: (psd: Psd, signal: AbortSignal) => Promise<Uint8Array>;
  sourceTitle?: (input: Request) => Promise<string>;
  compressionThresholdMb?: (input: Request) => Promise<number>;
}) => {
  const jobs = new Map<string, Job>();
  const matches = (scope: PsdExportScope, job?: Job) => job && job.scope.libraryId === scope.libraryId && job.scope.projectId === scope.projectId;
  const active = (job: Job) => !['completed', 'failed', 'cancelled'].includes(job.progress.stage);
  return {
    list: (libraryId: string): PsdExportJob[] => [...jobs.values()].filter((job) => job.scope.libraryId === libraryId).map((job) => structuredClone({ ...job.scope, designId: job.designId, title: job.title, createdAt: job.createdAt, progress: job.progress, ...(job.result ? { result: job.result } : {}), ...(job.error ? { error: job.error } : {}) })),
    progress: (scope: PsdExportScope): PsdExportProgress | null => {
      const job = jobs.get(scope.requestId);
      return matches(scope, job) ? { ...job!.progress } : null;
    },
    cancel: (scope: PsdExportScope): boolean => {
      const job = jobs.get(scope.requestId);
      if (!matches(scope, job) || !active(job!)) return false;
      job!.controller.abort();
      return true;
    },
    dismiss: (scope: PsdExportScope): boolean => {
      const job = jobs.get(scope.requestId);
      // A rejected request or an already acknowledged notification has nothing left to recover.
      if (!job) return true;
      if (!matches(scope, job) || active(job!)) return false;
      return jobs.delete(scope.requestId);
    },
    export: async (input: Request): Promise<PsdExportResult | null> => {
      if (jobs.has(input.requestId) || [...jobs.values()].some(active)) throw new Error('PSD_BUSY');
      if (jobs.size >= 20) jobs.delete(jobs.keys().next().value!);
      const job: Job = { scope: { libraryId: input.libraryId, projectId: input.projectId, requestId: input.requestId }, designId: input.designId, title: input.designId, createdAt: new Date().toISOString(), controller: new AbortController(), progress: { stage: 'choosing', completed: 0, total: 1 } };
      jobs.set(input.requestId, job);
      const { signal } = job.controller;
      const check = () => { if (signal.aborted) throw new Error('PSD_CANCELLED'); };
      let temporaryPath: string | undefined;
      try {
        // Verify the clicked project design before showing a dialog or calling any provider.
        const source = await abortable(signal, () => dependencies.loadSource(input));
        job.title = await abortable(signal, async () => dependencies.sourceTitle?.(input)) ?? job.title;
        check();
        const targetPath = await dependencies.choosePath(input.designId, input);
        if (!targetPath) { job.progress = { ...job.progress, stage: 'cancelled' }; return null; }
        check();
        const exists = async (path: string) => access(path).then(() => true).catch(() => false);
        if (await exists(targetPath)) throw new Error('TARGET_EXISTS');
        const result = await buildLayeredPsd({ source, adapter: await abortable(signal, dependencies.resolveAdapter), signal, compressionThresholdMb: await abortable(signal, async () => dependencies.compressionThresholdMb?.(input)), generatedImageBytes: dependencies.generatedImageBytes, encodePsd: dependencies.encodePsd, onProgress: (progress) => { job.progress = progress; } });
        check();
        temporaryPath = `${targetPath}.${randomUUID()}.tmp`;
        const saved = await exportProjectDesign({
          revisionId: input.designId, format: 'psd', targetPath, render: async () => { check(); return result.bytes; },
          target: {
            exists,
            write: async (_path, bytes) => { check(); await writeFile(temporaryPath!, bytes, { flag: 'wx' }); },
            // A hard-link publish fails on an existing destination, including a race after rendering.
            rename: async (_from, to) => { check(); await link(temporaryPath!, to); await unlink(temporaryPath!).catch(() => undefined); },
            remove: async () => { await unlink(temporaryPath!).catch(() => undefined); },
          },
        });
        const exported = { ...saved, layerCount: result.layerCount, warnings: result.warnings };
        job.result = exported;
        await dependencies.recordExport?.(input, exported).catch(() => undefined);
        job.progress = { ...job.progress, stage: 'completed' };
        return exported;
      } catch (error) {
        job.error = signal.aborted ? 'PSD_CANCELLED' : error instanceof Error ? error.message : 'PSD_EXPORT_FAILED';
        job.progress = { ...job.progress, stage: signal.aborted ? 'cancelled' : 'failed' };
        if (signal.aborted) throw new Error('PSD_CANCELLED');
        throw error;
      } finally { if (temporaryPath) await unlink(temporaryPath).catch(() => undefined); }
    },
  };
};
