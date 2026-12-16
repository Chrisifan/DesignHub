// @vitest-environment node
import { mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { createAgentExportService } from './agent-export';

it('uses the persisted export preference on a new session and applies folder changes to subsequent exports', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'agent-export-preference-')));
  try {
    const other = await realpath(await mkdtemp(join(tmpdir(), 'agent-export-other-')));
    try {
      const bytes = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
      let directory = root;
      const service = createAgentExportService({ loadImage: async () => bytes, saveReceipt: async () => undefined, loadReceipt: async () => undefined, getDirectory: async () => directory });
      const input = { projectId: 'project', runId: 'run', stepId: 'first', assetId: 'asset', format: 'png' as const, signal: new AbortController().signal };
      expect((await service.export(input)).path.startsWith(root)).toBe(true);
      directory = other;
      expect((await service.export({ ...input, stepId: 'second' })).path.startsWith(other)).toBe(true);
    } finally { await rm(other, { recursive: true, force: true }); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('exports once to a chosen directory and reuses its stable receipt after a retry', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-export-'));
  try {
    const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
    const receipts = new Map<string, unknown>();
    const service = createAgentExportService({ loadImage: async () => bytes, saveReceipt: async (id, receipt) => { receipts.set(id, receipt); }, loadReceipt: async (id) => receipts.get(id) });
    await service.selectDirectory('project', directory);
    const input = { projectId: 'project', runId: 'run', stepId: 'step', assetId: 'asset', format: 'png' as const, signal: new AbortController().signal };
    const first = await service.export(input);
    expect(await service.export(input)).toEqual(first);
    expect(await readdir(directory)).toHaveLength(1);
    expect((await readFile(first.path)).slice(0, 4)).toEqual(bytes.slice(0, 4));
    const restarted = createAgentExportService({ loadImage: async () => bytes, saveReceipt: async (id, value) => { receipts.set(id, value); }, loadReceipt: async (id) => receipts.get(id) });
    await expect(restarted.export(input)).rejects.toThrow('AGENT_EXPORT_DIRECTORY_REQUIRED');
    await restarted.selectDirectory('project', directory);
    expect(await restarted.export(input)).toEqual(first);
    expect(await restarted.verify({ ...input, ...first })).toBe(true);
    expect(await restarted.verify({ ...input, ...first, assetId: 'other' })).toBe(false);
    await writeFile(first.path, 'different bytes');
    expect(await restarted.verify({ ...input, ...first })).toBe(false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

it('does not follow a replaced destination directory or overwrite an existing result', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-export-safe-'));
  try {
    const bytes = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'red' } }).png().toBuffer();
    const service = createAgentExportService({ loadImage: async () => bytes, saveReceipt: async () => undefined, loadReceipt: async () => undefined });
    await service.selectDirectory('project', root);
    const input = { projectId: 'project', runId: 'run', stepId: 'step', assetId: 'asset', format: 'png' as const, signal: new AbortController().signal };
    const result = await service.export(input);
    await writeFile(result.path, 'existing-user-file');
    await expect(service.export(input)).rejects.toThrow('AGENT_EXPORT_RECEIPT_MISMATCH');
    expect(await readFile(result.path, 'utf8')).toBe('existing-user-file');
    const target = join(root, 'link'); await symlink(root, target);
    await expect(service.selectDirectory('project', target)).rejects.toThrow('AGENT_EXPORT_DIRECTORY_INVALID');
  } finally { await rm(root, { recursive: true, force: true }); }
});
