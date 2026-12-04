import { afterEach, expect, it, vi } from 'vitest';
import { createPsdExportStore } from '../../src/app/studio/psd-export-store';
import { createPsdExportService } from '../../src/desktop/services/psd-export-service';

const original = window.designhub;
afterEach(() => { window.designhub = original; });

it('does not restore a dismissed cancelled export after renderer reload or a stale poll', async () => {
  const service = createPsdExportService({ choosePath: async () => null, loadSource: async () => new Uint8Array(), resolveAdapter: async () => { throw new Error('unexpected provider request'); }, generatedImageBytes: async () => { throw new Error('unexpected image request'); } });
  const scope = { libraryId: 'library', projectId: 'project', requestId: 'cancelled-job' };
  await service.export({ ...scope, designId: 'image' });
  let finishPoll!: (jobs: ReturnType<typeof service.list>) => void;
  const listPsdExports = vi.fn(async () => service.list('library'));
  window.designhub = { listPsdExports, dismissPsdExport: async (input) => service.dismiss(input) };
  const store = createPsdExportStore();
  await store.refresh('library');
  expect(store.getSnapshot()[0]?.progress.stage).toBe('cancelled');
  const stale = service.list('library');
  listPsdExports.mockImplementationOnce(() => new Promise((resolve) => { finishPoll = resolve; }));
  const poll = store.refresh('library');
  await store.dismiss(scope.requestId);
  finishPoll(stale);
  await poll;
  expect(store.getSnapshot()).toEqual([]);
  const reloaded = createPsdExportStore();
  await reloaded.refresh('library');
  expect(reloaded.getSnapshot()).toEqual([]);
});
