import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import type { Psd } from 'ag-psd';
import type { ExportFormat } from '../../features/delivery/export-policy';
import { createSharpCodec } from '../../features/delivery/node-codec';

type Receipt = { version: 1; id: string; name: string; assetId: string; format: ExportFormat; sha256?: string };
const identifier = (value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(value);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
/** Saved directory preferences are revalidated; receipts bind retries to immutable bytes. */
export const createAgentExportService = (options: {
  loadImage: (projectId: string, assetId: string) => Promise<Uint8Array | null>;
  saveReceipt: (id: string, receipt: Receipt) => Promise<void>;
  loadReceipt: (id: string) => Promise<unknown>;
  getDirectory?: () => Promise<string | null>;
  encodePsd?: (psd: Psd, signal: AbortSignal) => Promise<Uint8Array>;
}) => {
  const grants = new Map<string, { id: string; directory: string; dev: number; ino: number }>();
  const assertDirectory = async (path: string) => {
    const status = await lstat(path);
    if (!status.isDirectory() || status.isSymbolicLink() || await realpath(path) !== path) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
    return status;
  };
  return {
    selectDirectory: async (projectId: string, path: string) => {
      if (!identifier(projectId)) throw new Error('AGENT_EXPORT_SCOPE_INVALID');
      const selected = await lstat(path);
      if (!selected.isDirectory() || selected.isSymbolicLink()) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
      const canonical = await realpath(path);
      const status = await assertDirectory(canonical);
      const grant = { id: `directory-${randomUUID()}`, directory: canonical, dev: status.dev, ino: status.ino };
      grants.set(projectId, grant);
      return { id: grant.id, label: basename(path) };
    },
    export: async (input: { projectId: string; runId: string; stepId: string; assetId: string; format: ExportFormat; signal: AbortSignal }): Promise<{ id: string; path: string }> => {
      if (![input.projectId, input.runId, input.stepId, input.assetId].every(identifier) || !['png', 'jpeg', 'webp', 'pdf', 'psd'].includes(input.format)) throw new Error('AGENT_EXPORT_SCOPE_INVALID');
      if (options.getDirectory) {
        const directory = await options.getDirectory();
        if (!directory) throw new Error('AGENT_EXPORT_DIRECTORY_REQUIRED');
        const status = await assertDirectory(directory);
        grants.set(input.projectId, { id: 'saved-directory', directory, dev: status.dev, ino: status.ino });
      }
      const grant = grants.get(input.projectId);
      if (!grant) throw new Error('AGENT_EXPORT_DIRECTORY_REQUIRED');
      const status = await assertDirectory(grant.directory);
      if (status.dev !== grant.dev || status.ino !== grant.ino) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
      input.signal.throwIfAborted();
      const receiptId = `export-${digest(Buffer.from(`${input.runId}\0${input.stepId}`)).slice(0, 48)}`;
      let receipt: Receipt;
      const saved = await options.loadReceipt(receiptId).catch((error: unknown) => { if (error instanceof Error && error.message === 'TASK_CHECKPOINT_MISSING') return undefined; throw error; });
      if (saved) {
        receipt = saved as Receipt;
        if (receipt.version !== 1 || receipt.id !== receiptId || receipt.assetId !== input.assetId || receipt.format !== input.format || !/^[A-Za-z0-9._-]+$/u.test(receipt.name) || receipt.name === '.' || receipt.name === '..') throw new Error('AGENT_EXPORT_RECEIPT_MISMATCH');
      } else {
        receipt = { version: 1, id: receiptId, assetId: input.assetId, format: input.format, name: `Formelier-${receiptId}.${input.format}` };
        await options.saveReceipt(receiptId, receipt);
      }
      const path = join(grant.directory, receipt.name);
      try {
        const existing = await lstat(path);
        if (!existing.isFile() || existing.isSymbolicLink() || !receipt.sha256 || digest(await readFile(path)) !== receipt.sha256) throw new Error('AGENT_EXPORT_RECEIPT_MISMATCH');
        return { id: receiptId, path };
      } catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; }
      const source = await options.loadImage(input.projectId, input.assetId);
      if (!source) throw new Error('AGENT_ASSET_NOT_IN_PROJECT');
      const codec = createSharpCodec();
      const bytes = input.format === 'pdf' ? await codec.toPdf(source)
        : input.format === 'psd' ? await (async () => {
          if (!options.encodePsd) throw new Error('AGENT_PSD_UNAVAILABLE');
          const raw = await sharp(Buffer.from(source)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
          return options.encodePsd({ width: raw.info.width, height: raw.info.height, children: [{ name: 'Design', imageData: { width: raw.info.width, height: raw.info.height, data: new Uint8ClampedArray(raw.data) } }] }, input.signal);
        })() : await codec.encode(source, { format: input.format, ...(input.format === 'jpeg' ? { background: '#ffffff' } : {}) });
      input.signal.throwIfAborted();
      receipt = { ...receipt, sha256: digest(bytes) };
      await options.saveReceipt(receiptId, receipt);
      const temporary = join(grant.directory, `.${receiptId}.${randomUUID()}.tmp`);
      try {
        await writeFile(temporary, bytes, { flag: 'wx', mode: 0o600 });
        input.signal.throwIfAborted();
        const current = await assertDirectory(grant.directory);
        if (current.dev !== grant.dev || current.ino !== grant.ino) throw new Error('AGENT_EXPORT_DIRECTORY_INVALID');
        await link(temporary, path);
      } finally { await rm(temporary, { force: true }); }
      return { id: receiptId, path };
    },
    clear: () => grants.clear(),
  };
};
