import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { readPsd } from 'ag-psd';
import { createPsdExportService } from './psd-export-service';
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))); });
const scope = { libraryId: 'library', projectId: 'project', requestId: 'export-1' };
const fixture = async () => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-psd-')); directories.push(directory);
  const target = join(directory, 'export.psd');
  const source = await sharp({ create: { width: 40, height: 40, channels: 4, background: 'white' } }).png().toBuffer();
  const adapter = { analyzeVision: vi.fn().mockResolvedValueOnce({ text: JSON.stringify({ background: 'white', layers: [{ kind: 'text', name: '文字', text: 'Hi', bounds: { x: .1, y: .1, width: .8, height: .4 }, font: 'ArialMT', fontSize: .25, color: '#000000', align: 'left' }], warnings: [] }) }).mockResolvedValue({ text: '{"issues":[]}' }), editImage: vi.fn(async () => ({ images: [{ base64: source.toString('base64') }], cost: null })) };
  const deps = { choosePath: vi.fn(async (): Promise<string | null> => target), loadSource: vi.fn(async () => source), resolveAdapter: vi.fn(async () => adapter), generatedImageBytes: async (image: { base64?: string }) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: 'image/png' }), recordExport: vi.fn(async () => undefined) };
  return { directory, target, source, adapter, deps, service: createPsdExportService(deps) };
};
it('writes a real PSD atomically and records a scoped completed export', async () => {
  const f = await fixture();
  const result = await f.service.export({ ...scope, designId: 'design' });
  expect(readPsd(await readFile(f.target), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true }).children?.at(-1)?.text?.text).toBe('Hi');
  expect(result).toMatchObject({ path: f.target, layerCount: 2, sha256: expect.stringMatching(/^[a-f0-9]{64}$/u) });
  expect(await readdir(f.directory)).toEqual(['export.psd']);
  expect(f.service.progress(scope)?.stage).toBe('completed');
  expect(f.service.list('library')).toContainEqual(expect.objectContaining({ requestId: scope.requestId, designId: 'design', progress: expect.objectContaining({ stage: 'completed' }), result: expect.objectContaining({ path: f.target }) }));
  expect(f.service.list('other')).toEqual([]);
  expect(f.service.progress({ ...scope, projectId: 'other' })).toBeNull();
  expect(f.deps.recordExport).toHaveBeenCalledOnce();
});
it('does not call models or overwrite an existing destination', async () => {
  const f = await fixture(); await writeFile(f.target, 'keep');
  await expect(f.service.export({ ...scope, designId: 'design' })).rejects.toThrow('TARGET_EXISTS');
  expect(await readFile(f.target, 'utf8')).toBe('keep');
  expect(f.deps.resolveAdapter).not.toHaveBeenCalled();
});
it('cancels only the matching export and never writes a file after cancellation', async () => {
  const f = await fixture();
  let resolve!: (value: string | null) => void;
  f.deps.choosePath.mockImplementationOnce(() => new Promise((finish) => { resolve = finish; }));
  const pending = f.service.export({ ...scope, designId: 'design' });
  await vi.waitFor(() => expect(f.deps.choosePath).toHaveBeenCalled());
  expect(f.service.cancel({ ...scope, libraryId: 'other' })).toBe(false);
  expect(f.service.cancel(scope)).toBe(true);
  resolve(f.target);
  await expect(pending).rejects.toThrow('PSD_CANCELLED');
  expect(f.service.progress(scope)?.stage).toBe('cancelled');
  expect(await readdir(f.directory)).toEqual([]);
  expect(f.deps.resolveAdapter).not.toHaveBeenCalled();
});
it('returns null when the native save dialog is cancelled', async () => {
  const f = await fixture(); f.deps.choosePath.mockResolvedValueOnce(null);
  await expect(f.service.export({ ...scope, designId: 'design' })).resolves.toBeNull();
  expect(f.deps.resolveAdapter).not.toHaveBeenCalled();
});

it('forwards the one-time folder choice and skips providers when selection is cancelled', async () => {
  const f = await fixture(); f.deps.choosePath.mockResolvedValueOnce(null);
  const input = { ...scope, designId: 'design', chooseDirectory: true };
  await expect(f.service.export(input)).resolves.toBeNull();
  expect(f.deps.choosePath).toHaveBeenCalledWith('design', input);
  expect(f.deps.resolveAdapter).not.toHaveBeenCalled();
  expect(await readdir(f.directory)).toEqual([]);
  expect(f.service.list(scope.libraryId)[0]?.createdAt).toEqual(expect.any(String));
});

it('stops a non-cooperative PSD analysis without waiting for its late result', async () => {
  const f = await fixture();
  f.adapter.analyzeVision.mockReset().mockImplementation(() => new Promise(() => undefined));
  const pending = f.service.export({ ...scope, designId: 'design' });
  const rejected = expect(pending).rejects.toThrow('PSD_CANCELLED');
  await vi.waitFor(() => expect(f.adapter.analyzeVision).toHaveBeenCalledOnce());
  expect(f.service.cancel(scope)).toBe(true);
  await rejected;
  expect(f.service.progress(scope)?.stage).toBe('cancelled');
  expect(f.adapter.editImage).not.toHaveBeenCalled();
  expect(await readdir(f.directory)).toEqual([]);
});

it.each(['completed', 'cancelled', 'failed'] as const)('removes a dismissed %s notification from renderer recovery without removing export history', async (stage) => {
  const f = await fixture();
  if (stage === 'cancelled') f.deps.choosePath.mockResolvedValueOnce(null);
  if (stage === 'failed') await writeFile(f.target, 'keep');
  await f.service.export({ ...scope, designId: 'design' }).catch(() => undefined);
  expect(f.service.progress(scope)?.stage).toBe(stage);
  expect(f.service.dismiss({ ...scope, libraryId: 'other' })).toBe(false);
  expect(f.service.dismiss({ ...scope, projectId: 'other' })).toBe(false);
  expect(f.service.list('library')).toHaveLength(1);
  expect(f.service.dismiss(scope)).toBe(true);
  expect(f.service.dismiss(scope)).toBe(true);
  expect(f.service.list('library')).toEqual([]);
  expect(f.service.progress(scope)).toBeNull();
  if (stage === 'completed') {
    expect(await readFile(f.target)).not.toHaveLength(0);
    expect(f.deps.recordExport).toHaveBeenCalledOnce();
  }
});

it('acknowledges dismissal when the export was rejected before a desktop job was created', async () => {
  const f = await fixture();
  expect(f.service.dismiss(scope)).toBe(true);
  expect(f.service.list('library')).toEqual([]);
});

it('refuses to dismiss an active export so it remains recoverable', async () => {
  const f = await fixture();
  let finish!: (path: string | null) => void;
  f.deps.choosePath.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = f.service.export({ ...scope, designId: 'design' });
  await vi.waitFor(() => expect(f.deps.choosePath).toHaveBeenCalled());
  expect(f.service.dismiss(scope)).toBe(false);
  expect(f.service.list('library')[0]?.progress.stage).toBe('choosing');
  finish(null);
  await pending;
});
