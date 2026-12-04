// @vitest-environment node
import { resolve } from 'node:path';
import { beforeAll, expect, it } from 'vitest';
import { readPsd } from 'ag-psd';
import { build } from 'vite';
import { encodePsdInWorker } from './psd-worker-client';
const workerPath = resolve('.vite/build/psd-writer.cjs');
beforeAll(async () => { await build({ configFile: resolve('vite.psd-worker.config.ts'), logLevel: 'silent' }); });

it('keeps the host event loop responsive while encoding and validating a real PSD in a worker', async () => {
  const data = new Uint8ClampedArray(1024 * 1024 * 4).fill(255);
  const imageData = { data, width: 1024, height: 1024 };
  let ticks = 0; const timer = setInterval(() => ticks++, 5);
  try {
    const bytes = await encodePsdInWorker({ width: 1024, height: 1024, imageData, children: Array.from({ length: 5 }, (_, index) => ({ name: `Layer ${index}`, imageData })) }, new AbortController().signal, workerPath);
    expect(ticks).toBeGreaterThan(0);
    const psd = readPsd(bytes, { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    expect(psd.children).toHaveLength(5);
    expect(psd.width).toBe(1024);
  } finally { clearInterval(timer); }
});
it('terminates the encoding worker when cancelled', async () => {
  const controller = new AbortController();
  const pending = encodePsdInWorker({ width: 100, height: 100, children: [] }, controller.signal, workerPath);
  controller.abort();
  await expect(pending).rejects.toThrow('PSD_CANCELLED');
});
