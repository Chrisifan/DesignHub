import { test, expect } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('settings discovers, downloads and defers installation while work is active', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    const status: { state: 'idle' | 'available' | 'downloading' | 'downloaded'; currentVersion: string; version?: string; notes?: string; error?: 'UPDATE_WORK_ACTIVE' } = { state: 'idle', currentVersion: '0.1.0' };
    window.designhub.getAppUpdateStatus = async () => ({ ...status });
    window.designhub.checkAppUpdate = async () => { Object.assign(status, { state: 'available', version: '0.2.0', notes: '优化绘图与项目画布，保留所有本地项目。' }); return { ...status }; };
    window.designhub.downloadAppUpdate = async () => {
      status.state = 'downloading';
      setTimeout(() => { status.state = 'downloaded'; }, 50);
      return { ...status };
    };
    window.designhub.installAppUpdate = async () => { status.error = 'UPDATE_WORK_ACTIVE'; return { ...status }; };
  });
  await page.getByRole('button', { name: '打开用户菜单' }).click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  const updates = page.getByRole('region', { name: '应用更新', exact: true });
  await expect(updates.getByText('当前版本 0.1.0')).toBeVisible();
  await updates.getByRole('button', { name: '检查更新' }).click();
  await expect(updates.getByText('发现新版本 0.2.0')).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-updates-available.png' });
  await updates.getByRole('button', { name: '下载更新' }).click();
  await page.getByRole('dialog', { name: '发现新版本' }).getByRole('button', { name: '下载并更新' }).click();
  await updates.getByRole('button', { name: '重启并安装' }).click();
  await expect(updates.getByRole('alert')).toContainText('等待当前任务');
  await expect(updates.getByRole('button', { name: '重启并安装' })).toBeEnabled();
  await page.screenshot({ path: '/tmp/designhub-updates-ready.png' });
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await updates.scrollIntoViewIfNeeded();
  await expect(updates.getByRole('button', { name: '重启并安装' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-updates-dark.png' });
});


test('sidebar confirms downloads, renders exact progress and keeps staged updates accessible in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    const status = { state: 'available' as string, currentVersion: '0.1.6', version: '0.1.7', notes: '优化项目画布与设计对话，保留本地项目和连接。', progress: undefined as number | undefined, transferred: undefined as number | undefined, total: undefined as number | undefined, downloadStage: undefined as string | undefined, error: undefined as string | undefined };
    window.designhub.updateLab = status;
    window.designhub.downloadCount = 0;
    window.designhub.getAppUpdateStatus = async () => ({ ...status }) as import('../../src/features/updates/model').UpdateStatus;
    window.designhub.downloadAppUpdate = async (automatic) => {
      if (!automatic) throw new Error('Expected automatic installation consent');
      window.designhub.downloadCount = Number(window.designhub.downloadCount) + 1;
      Object.assign(status, { state: 'downloading', progress: 37, transferred: 37 * 1024 ** 2, total: 100 * 1024 ** 2, downloadStage: 'transfer' });
      return { ...status } as import('../../src/features/updates/model').UpdateStatus;
    };
    window.designhub.installAppUpdate = async () => ({ ...status, error: 'UPDATE_WORK_ACTIVE' }) as import('../../src/features/updates/model').UpdateStatus;
  });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const entry = sidebar.getByRole('button', { name: '发现新版本 0.1.7' });
  await expect(entry).toBeVisible();
  expect(await page.evaluate(() => window.designhub.downloadCount)).toBe(0);
  await entry.click();
  const dialog = page.getByRole('dialog', { name: '发现新版本' });
  await expect(dialog).toContainText('0.1.6'); await expect(dialog).toContainText('0.1.7');
  await expect(dialog).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/tmp/designhub-update-confirmation.png', animations: 'disabled' });
  await dialog.screenshot({ path: '/tmp/designhub-update-dialog.png', animations: 'disabled' });
  await dialog.getByRole('button', { name: '稍后', exact: true }).click();
  await expect(entry).toBeVisible(); expect(await page.evaluate(() => window.designhub.downloadCount)).toBe(0);
  await entry.click(); await dialog.getByRole('button', { name: '下载并更新', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(sidebar.getByRole('progressbar', { name: '更新下载进度' })).toHaveAttribute('aria-valuenow', '37');
  await expect(sidebar.getByText('37%', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(sidebar.getByText('37%', { exact: true })).toBeVisible();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  await page.screenshot({ path: '/tmp/designhub-update-progress-light.png', animations: 'disabled' });
  await page.evaluate(() => {
    Object.assign(window.designhub.updateLab as object, { progress: 100, transferred: 100 * 1024 ** 2, downloadStage: 'verify' });
  });
  await sidebar.getByRole('button', { name: '下载完成，正在验证更新…' }).click();
  await expect(page.getByRole('dialog', { name: '正在验证更新' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重启并安装', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '后台下载', exact: true }).click();
  await page.evaluate(() => {
    Object.assign(window.designhub.updateLab as object, { state: 'downloaded', error: 'UPDATE_WORK_ACTIVE', downloadStage: undefined });
    document.documentElement.dataset.theme = 'dark';
  });
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect.poll(() => page.locator('.studio-main').evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgb(21, 21, 23)');
  await sidebar.getByRole('button', { name: '版本 0.1.7 已就绪' }).click();
  await expect(page.getByRole('dialog', { name: '更新已就绪' }).getByRole('alert')).toContainText('等待当前任务');
  await expect(page.getByRole('button', { name: '重启并安装', exact: true })).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByRole('dialog', { name: '更新已就绪' })).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/tmp/designhub-update-ready-dark.png', animations: 'disabled' });
  expect(await page.evaluate(() => window.designhub.downloadCount)).toBe(1);
});
