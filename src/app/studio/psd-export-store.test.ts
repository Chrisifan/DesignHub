import { afterEach, expect, it, vi } from 'vitest';
import { createPsdExportStore } from './psd-export-store';
import type { PsdExportResult } from '../../features/delivery/psd-export';
const original = window.designhub;
afterEach(() => { window.designhub = original; });
it('keeps the export and completion result after all views unsubscribe', async () => {
  let finish!: (value: PsdExportResult) => void;
  window.designhub = { exportProjectDesign: vi.fn(() => new Promise<PsdExportResult>((resolve) => { finish = resolve; })) };
  const store = createPsdExportStore(); const unsubscribe = store.subscribe(vi.fn());
  store.start({ libraryId: 'library', projectId: 'project', design: { id: 'image', assetId: 'asset', sourceTaskId: 'task', title: '海报', width: 100, height: 100, createdAt: '' } });
  unsubscribe();
  expect(store.getSnapshot()[0]?.progress.stage).toBe('choosing');
  await Promise.resolve();
  finish({ path: '/tmp/result.psd', sha256: 'hash', layerCount: 3 });
  await vi.waitFor(() => expect(store.getSnapshot()[0]?.progress.stage).toBe('completed'));
  expect(store.getSnapshot()[0]?.result?.path).toBe('/tmp/result.psd');
  expect(window.designhub.exportProjectDesign).toHaveBeenCalledOnce();
});
it('can recover a completed export from the desktop snapshot after renderer reload', async () => {
  const store = createPsdExportStore();
  window.designhub = { listPsdExports: vi.fn(async () => [{ libraryId: 'library', projectId: 'old-project', requestId: 'job', designId: 'image', title: '海报', progress: { stage: 'completed' as const, completed: 3, total: 3 }, result: { path: '/tmp/result.psd', sha256: 'hash' } }]) };
  await store.refresh('library');
  expect(store.getSnapshot()[0]).toMatchObject({ projectId: 'old-project', result: { path: '/tmp/result.psd' } });
});

it('keeps a notification available for retry if desktop dismissal fails', async () => {
  window.designhub = {
    listPsdExports: async () => [{ libraryId: 'library', projectId: 'project', requestId: 'job', designId: 'image', title: '海报', progress: { stage: 'cancelled', completed: 0, total: 1 } }],
    dismissPsdExport: async () => false,
  };
  const store = createPsdExportStore();
  await store.refresh('library');
  expect(await store.dismiss('job')).toBe(false);
  expect(store.getSnapshot()).toHaveLength(1);
});
