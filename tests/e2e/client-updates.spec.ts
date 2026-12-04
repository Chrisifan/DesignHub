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
