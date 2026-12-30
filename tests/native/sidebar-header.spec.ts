import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test } from 'playwright/test';

test('collapsed project header supports pointer clicks on history and sidebar controls', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-sidebar-header-'));
  const library = join(root, 'library');
  await mkdir(library);
  const app = await _electron.launch({ ...(process.env.DESIGNHUB_PACKAGED_APP_PATH ? { executablePath: process.env.DESIGNHUB_PACKAGED_APP_PATH, args: [] } : { args: ['.'] }), env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile') } });
  try {
    await app.evaluate(({ dialog }, directory) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] }); }, library);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!();
      if (!library) throw new Error('LIBRARY_REQUIRED');
      await api.saveProfile!({ displayName: 'Header test', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: 'Header test' });
    });
    await page.reload();
    await page.getByRole('button', { name: '打开项目 Header test', exact: true }).click();
    const sidebar = page.getByRole('navigation', { name: '项目导航' });
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect.poll(() => page.locator('.project-canvas-toolbar--top').evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
    const expand = page.getByRole('button', { name: '展开侧栏', exact: true });
    const expandBounds = (await expand.boundingBox())!;
    await page.mouse.click(expandBounds.x + expandBounds.width / 2, expandBounds.y + expandBounds.height / 2);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    const back = page.getByRole('button', { name: '后退', exact: true });
    await expect(back).toBeEnabled();
    const backBounds = (await back.boundingBox())!;
    await page.mouse.click(backBounds.x + backBounds.width / 2, backBounds.y + backBounds.height / 2);
    await expect(page.getByRole('region', { name: '设计画布', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');
    const home = page.locator('.studio-home');
    await expect.poll(async () => (await home.boundingBox())!.x).toBe(56);
    const homeExpandBounds = (await expand.boundingBox())!;
    await page.mouse.click(homeExpandBounds.x + homeExpandBounds.width / 2, homeExpandBounds.y + homeExpandBounds.height / 2);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');
    await expect.poll(async () => (await home.boundingBox())!.x).toBe(232);
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    const forward = page.getByRole('button', { name: '前进', exact: true });
    await expect(forward).toBeEnabled();
    await forward.click();
    await expect(page.getByRole('region', { name: '设计画布', exact: true })).toBeVisible();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
    for (const theme of ['dark', 'light']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await page.mouse.move(900, 600);
      await page.screenshot({ animations: 'disabled', path: `/tmp/designhub-sidebar-header-${theme}-fixed.png` });
    }
  } finally { await app.close(); await rm(root, { recursive: true, force: true }); }
});
