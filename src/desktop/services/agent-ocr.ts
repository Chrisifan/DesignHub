import { createRequire } from 'node:module';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Worker } from 'tesseract.js';
import { withDeadline } from '../../features/agent/execution-policy';

const localRequire = createRequire(typeof __filename === 'string' ? __filename : join(process.cwd(), 'package.json'));
let queue: Promise<unknown> = Promise.resolve();
/** Tesseract owns its worker thread; compressed language bytes are supplied explicitly, never downloaded. */
export const recognizeAgentText = async (bytes: Uint8Array): Promise<{ text: string; confidence: number }> => {
  const operation = queue.catch(() => undefined).then(async () => {
    let worker: Worker | undefined;
    const languageDirectory = await mkdtemp(join(tmpdir(), 'designhub-ocr-'));
    try {
      return await withDeadline(undefined, 90000, 'OCR_TIMEOUT', async (signal) => {
        const { createWorker } = localRequire('tesseract.js') as typeof import('tesseract.js');
        await Promise.all(['eng', 'chi_sim'].map(async (code) => {
          const root = dirname(localRequire.resolve(`@tesseract.js-data/${code}/package.json`));
          await copyFile(join(root, '4.0.0', `${code}.traineddata.gz`), join(languageDirectory, `${code}.traineddata.gz`));
        }));
        const initializing = createWorker('eng+chi_sim', 1, { langPath: languageDirectory, cacheMethod: 'none', gzip: true });
        void initializing.then((created) => { if (signal.aborted) void created.terminate(); }).catch(() => undefined);
        worker = await initializing;
        signal.throwIfAborted();
        const abort = () => { void worker?.terminate(); };
        signal.addEventListener('abort', abort, { once: true });
        try { const result = await worker.recognize(Buffer.from(bytes)); return { text: result.data.text, confidence: result.data.confidence }; }
        finally { signal.removeEventListener('abort', abort); }
      });
    } finally { await worker?.terminate(); await rm(languageDirectory, { recursive: true, force: true }); }
  });
  queue = operation;
  return operation;
};
