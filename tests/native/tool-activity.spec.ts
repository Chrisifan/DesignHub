import { mkdtemp, mkdir, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { _electron, expect, test } from 'playwright/test';

test('exports to a one-time folder, restores history and copies actual images and files', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'formelier-native-tools-')));
  const libraryPath = join(root, 'library'); const defaultFolder = join(root, 'default'); const chosenFolder = join(root, 'chosen');
  await Promise.all([libraryPath, defaultFolder, chosenFolder].map((path) => mkdir(path)));
  const source = await sharp({ create: { width: 48, height: 32, channels: 4, background: '#dd3344' } }).png().toBuffer();
  const env = { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile') };
  let app = await _electron.launch({ args: ['.'], env });
  try {
    await app.evaluate(async ({ clipboard, ClipboardItem }) => {
      const saved = await Promise.all((await clipboard.read()).map(async (item) => new ClipboardItem(Object.fromEntries(await Promise.all(item.types.map(async (type) => [type, await item.getType(type)]))))));
      Object.assign(globalThis, { formelierTestClipboard: saved });
    });
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, libraryPath);
    let page = await app.firstWindow(); await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    const scope = await page.evaluate(async (bytes) => {
      const api = window.designhub!; const library = await api.chooseProjectLibrary!(); if (!library) throw new Error('NO_LIBRARY');
      await api.saveProfile!({ displayName: '导出验证', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: '工具记录验证' }); if (!project) throw new Error('NO_PROJECT');
      const binding = { libraryId: library.libraryId, projectId: project.projectId };
      const imported = await api.importAssets!({ ...binding, items: [{ name: 'poster.png', mimeType: 'image/png', data: new Uint8Array(bytes) }] });
      if (imported?.[0]?.status !== 'success') throw new Error('NO_ASSET');
      const design = { id: 'poster', assetId: imported[0].asset.id, sourceTaskId: 'import', title: '测试海报', width: 48, height: 32, createdAt: new Date().toISOString() };
      await api.addProjectDesigns!({ ...binding, designs: [design] });
      return { ...binding, design };
    }, [...source]);
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, defaultFolder);
    expect(await page.evaluate(async () => window.designhub!.chooseExportDirectory!())).toBe(defaultFolder);
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, chosenFolder);
    const result = await page.evaluate(async (binding) => window.designhub!.exportProjectDesign!({ libraryId: binding.libraryId, projectId: binding.projectId, designId: binding.design.id, requestId: 'native-export', format: 'png', chooseDirectory: true, scene: { version: 1, id: binding.design.id, width: 48, height: 32, layers: [{ id: 'image', type: 'image', assetId: binding.design.assetId, x: 0, y: 0, width: 48, height: 32, rotation: 0, opacity: 1, visible: true, locked: false }] } }), scope);
    expect(dirname(result!.path)).toBe(chosenFolder);
    expect(await page.evaluate(async () => window.designhub!.loadExportDirectory!())).toBe(defaultFolder);
    expect(await readdir(defaultFolder)).toEqual([]);
    await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });
    expect(await page.evaluate(async (binding) => window.designhub!.exportProjectDesign!({ libraryId: binding.libraryId, projectId: binding.projectId, designId: binding.design.id, requestId: 'native-cancel', format: 'png', chooseDirectory: true, scene: { version: 1, id: 'poster', width: 48, height: 32, layers: [] } }), scope)).toBeNull();
    expect(await readdir(chosenFolder)).toHaveLength(1);
    const fileScope = { libraryId: scope.libraryId, projectId: scope.projectId, path: result!.path };
    expect(await page.evaluate(async (binding) => window.designhub!.copyExportedFile!(binding), fileScope)).toBe(true);
    const fileClipboard = await promisify(execFile)('/usr/bin/osascript', ['-l', 'JavaScript', '-e', 'ObjC.import("AppKit"); $.NSPasteboard.generalPasteboard.stringForType("public.file-url").js']);
    expect(decodeURI(fileClipboard.stdout.trim())).toContain(result!.path);
    expect(await page.evaluate(async (binding) => window.designhub!.copyProjectImage!({ libraryId: binding.libraryId, projectId: binding.projectId, designId: binding.design.id }), scope)).toBe(true);
    expect(await app.evaluate(async ({ clipboard }) => clipboard.has('image/png'))).toBe(true);
    await app.evaluate(async ({ clipboard }) => { const saved = (globalThis as unknown as { formelierTestClipboard: Electron.ClipboardItem[] }).formelierTestClipboard; if (saved.length) await clipboard.write(saved); else clipboard.clear(); });
    await app.close();
    app = await _electron.launch({ args: ['.'], env }); page = await app.firstWindow();
    await page.getByRole('button', { name: '打开项目 工具记录验证' }).click();
    const log = page.getByRole('log', { name: '对话记录' });
    await expect(log.getByRole('link', { name: 'PNG 图片' })).toBeVisible();
    await expect(log.getByText('已取消', { exact: true })).toBeVisible();
    await expect(log.getByText('图片已复制到剪贴板。')).toBeVisible();
    const activities = await page.evaluate(async (binding) => window.designhub!.listToolActivities!(binding), { libraryId: scope.libraryId, projectId: scope.projectId });
    expect(activities).toHaveLength(3);
    expect(activities).toContainEqual(expect.objectContaining({ id: 'native-export', state: 'completed', path: result!.path }));
    expect(activities).toContainEqual(expect.objectContaining({ id: 'native-cancel', state: 'cancelled' }));
    await log.getByRole('link', { name: 'PNG 图片' }).click({ button: 'right' });
    await expect(page.getByRole('menu', { name: '文件操作' }).getByRole('menuitem')).toHaveCount(3);
    await page.screenshot({ path: '/tmp/formelier-tool-history.png' });
  } finally {
    await app.evaluate(async ({ clipboard }) => { const saved = (globalThis as unknown as { formelierTestClipboard?: Electron.ClipboardItem[] }).formelierTestClipboard; if (saved) { if (saved.length) await clipboard.write(saved); else clipboard.clear(); } }).catch(() => undefined);
    await app.close(); await rm(root, { recursive: true, force: true });
  }
});
