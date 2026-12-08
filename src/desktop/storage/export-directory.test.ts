// @vitest-environment node
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createExportDirectoryStore } from './export-directory';

it('remembers the chosen folder across restarts and gives each manual export a unique filename', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'export-directory-')));
  try {
    const folder = join(root, '输出 文件'); await mkdir(folder);
    const store = createExportDirectoryStore(root);
    expect(await store.load()).toBeNull();
    await expect(store.targetPath('design.png')).rejects.toThrow('AGENT_EXPORT_DIRECTORY_REQUIRED');
    expect(await store.save(folder)).toBe(folder);
    const restarted = createExportDirectoryStore(root);
    expect(await restarted.resolve()).toBe(folder);
    const first = await restarted.targetPath('design.png');
    expect(dirname(first)).toBe(folder);
    expect(first).toMatch(/design-.+\.png$/u);
    expect(await restarted.targetPath('design.png')).not.toBe(first);
    expect(JSON.parse(await readFile(join(root, 'export-directory.json'), 'utf8')).directory).toBe(folder);
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('rejects replaced or linked destinations while retaining the path so it can be changed in settings', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'export-directory-invalid-')));
  try {
    const folder = join(root, 'exports'); await mkdir(folder);
    const store = createExportDirectoryStore(root); await store.save(folder);
    await rename(folder, join(root, 'previous')); await mkdir(folder);
    await expect(createExportDirectoryStore(root).resolve()).rejects.toThrow('AGENT_EXPORT_DIRECTORY_INVALID');
    expect(await store.load()).toBe(folder);
    const linked = join(root, 'linked'); await symlink(folder, linked);
    await expect(store.save(linked)).rejects.toThrow('AGENT_EXPORT_DIRECTORY_INVALID');
  } finally { await rm(root, { recursive: true, force: true }); }
});
