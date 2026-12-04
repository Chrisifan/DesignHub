import { Worker } from 'node:worker_threads';
import type { Psd } from 'ag-psd';

export const encodePsdInWorker = (psd: Psd, signal: AbortSignal, workerPath: string): Promise<Uint8Array> => new Promise((resolve, reject) => {
  if (signal.aborted) { reject(new Error('PSD_CANCELLED')); return; }
  const worker = new Worker(workerPath);
  let settled = false;
  const finish = (error?: Error, bytes?: Uint8Array) => {
    if (settled) return;
    settled = true;
    signal.removeEventListener('abort', abort);
    void worker.terminate();
    if (error) reject(error); else resolve(bytes!);
  };
  const abort = () => finish(new Error('PSD_CANCELLED'));
  signal.addEventListener('abort', abort, { once: true });
  worker.once('error', (error) => finish(error instanceof Error ? error : new Error('PSD_WORKER_FAILED')));
  worker.once('exit', () => { if (!settled) finish(new Error('PSD_WORKER_EXITED')); });
  worker.once('message', (message: { bytes?: Uint8Array; error?: string }) => {
    if (signal.aborted) { abort(); return; }
    if (message.error || !message.bytes) finish(new Error(message.error ?? 'PSD_OUTPUT_INVALID'));
    else finish(undefined, message.bytes);
  });
  try {
    // Transfer pixels instead of synchronously copying the entire layered document on the host.
    const buffers = new Set<ArrayBuffer>();
    const collect = (node: Psd | NonNullable<Psd['children']>[number]) => {
      const buffer = node.imageData?.data.buffer;
      if (buffer instanceof ArrayBuffer) buffers.add(buffer);
      node.children?.forEach(collect);
    };
    collect(psd);
    worker.postMessage(psd, [...buffers]);
  } catch (error) { finish(error instanceof Error ? error : new Error('PSD_OUTPUT_INVALID')); }
});
