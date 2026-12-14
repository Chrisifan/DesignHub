import { test, expect } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('model image compression settings default to 20 MB and persist through navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    let stored: import('../../src/features/workspace/settings').WorkspaceSettings | null = null;
    window.designhub.loadWorkspaceSettings = async () => stored;
    window.designhub.saveWorkspaceSettings = async (_libraryId, next) => { stored = structuredClone(next); return true; };
  });
  const openSettings = async () => {
    await page.getByRole('button', { name: '打开用户菜单' }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '常规', exact: true }).click();
  };
  await openSettings();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const section = dialog.getByRole('region', { name: '模型图片', exact: true });
  const input = section.getByRole('spinbutton');
  await expect(input).toHaveValue('20');
  await expect(input).toBeEnabled();
  await input.fill('30');
  await expect(section.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);
  await expect(section.getByRole('status')).toHaveText('已保存');
  await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/designhub-provider-image-settings.png' });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await openSettings();
  await expect(input).toHaveValue('30');
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await section.scrollIntoViewIfNeeded();
  await expect(input).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-provider-image-settings-dark.png' });
});
