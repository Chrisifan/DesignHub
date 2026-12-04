import { parentPort } from 'node:worker_threads';
import { readPsd, writePsdBuffer, type Psd } from 'ag-psd';

parentPort?.on('message', (psd: Psd) => {
  try {
    const bytes = writePsdBuffer(psd);
    const readback = readPsd(bytes, { skipCompositeImageData: true, skipLayerImageData: true, skipThumbnail: true });
    if (readback.width !== psd.width || readback.height !== psd.height || readback.children?.length !== psd.children?.length) throw new Error('PSD_OUTPUT_INVALID');
    const output = new Uint8Array(bytes);
    parentPort!.postMessage({ bytes: output }, [output.buffer]);
  } catch (error) { parentPort!.postMessage({ error: error instanceof Error ? error.message : 'PSD_OUTPUT_INVALID' }); }
});
