// @vitest-environment node
import { expect, it } from 'vitest';
import { join } from 'node:path';
import { inspectHealthDependencies } from './health-dependencies';
it('loads real local image codecs and bundled OCR resources without making network requests', async () => {
  const report = await inspectHealthDependencies(join(process.cwd(), 'src/desktop/main.ts'));
  expect(report).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'IMAGE_CODEC_OK', status: 'ok' }),
    expect.objectContaining({ code: 'OCR_RESOURCES_OK', status: 'ok' }),
    expect.objectContaining({ code: 'PSD_WORKER_OK', status: 'ok' }),
  ]));
});
it('reports a missing export worker independently of the other probes', async () => {
  const report = await inspectHealthDependencies('/nonexistent/psd-worker.cjs');
  expect(report).toContainEqual(expect.objectContaining({ code: 'PSD_WORKER_UNAVAILABLE', status: 'error' }));
  expect(report).toContainEqual(expect.objectContaining({ code: 'IMAGE_CODEC_OK' }));
});
