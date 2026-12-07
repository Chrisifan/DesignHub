import Database from 'better-sqlite3';
import { mkdtemp, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test } from 'playwright/test';

test('repairs a real conflicting project index through trusted desktop IPC while preserving the original', async () => {
  test.setTimeout(60000);
  const root = await mkdtemp(join(tmpdir(), 'designhub-native-health-'));
  const directory = join(root, 'library'); await mkdir(directory);
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile') } });
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, directory);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.designhub?.inspectEnvironment));
    const scope = await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!(); if (!library) throw new Error('library');
      await api.saveProfile!({ displayName: 'Health test', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: 'Preserved project' });
      return { libraryId: library.libraryId, projectId: project!.projectId };
    });
    await page.reload();
    await expect(page.getByRole('button', { name: '打开项目 Preserved project', exact: true })).toBeVisible();
    const index = join(directory, '.designhub', 'project-index.sqlite');
    const database = new Database(index);
    database.prepare('UPDATE project_operations SET project_id = ?').run('conflicting-id');
    database.close();
    const originalBytes = await readFile(index);
    await page.getByRole('button', { name: '打开用户菜单' }).click();
    await page.getByRole('menuitem', { name: '检查并修复', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '检查并修复' });
    await expect(dialog.getByText('项目索引与文件不一致', { exact: true })).toBeVisible();
    expect(await readFile(index)).toEqual(originalBytes);
    await dialog.getByRole('checkbox', { name: '选择修复 项目索引与文件不一致' }).check();
    await dialog.getByRole('button', { name: '修复所选（1）' }).click();
    await dialog.getByRole('button', { name: '确认修复' }).click();
    await expect(dialog.getByText(/已修复 1 项/u)).toBeVisible();
    const backup = (await readdir(join(directory, '.designhub'))).find((name) => name.startsWith('project-index.sqlite.backup-'))!;
    expect(await readFile(join(directory, '.designhub', backup))).toEqual(originalBytes);
    const projects = await page.evaluate((libraryId) => window.designhub!.listActiveProjects!(libraryId), scope.libraryId);
    expect(projects).toMatchObject([{ projectId: scope.projectId, name: 'Preserved project' }]);
    await page.screenshot({ path: '/tmp/designhub-environment-repair-native.png' });
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});
