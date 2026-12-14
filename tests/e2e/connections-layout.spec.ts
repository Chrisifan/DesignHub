import { expect, test } from 'playwright/test';
import { gotoTestWorkspace, navigateToWorkspacePage } from './test-workspace';

test('unified model settings keep image and vision models in the same panel without overflow', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await navigateToWorkspacePage(page, '设置');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(dialog.getByRole('button', { name: '图片模型', exact: true })).toHaveCount(0);
  await expect(dialog.getByText('视觉分析模型', { exact: true })).toBeVisible();
  await expect(dialog.getByText('规划模型', { exact: true })).toBeVisible();
  await expect(dialog.getByText('图像生成与编辑', { exact: true })).toBeVisible();
  const main = dialog.getByRole('heading', { name: '模型设置', exact: true });
  await expect(main).toHaveCSS('font-size', '18px');
  const navColor = await dialog.locator('.settings-hub-nav').evaluate(element => getComputedStyle(element).backgroundColor);
  const mainColor = await dialog.locator('.settings-hub-main').evaluate(element => getComputedStyle(element).backgroundColor);
  expect(navColor).not.toBe(mainColor);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `/tmp/designhub-unified-models-${theme}.png`, animations: 'disabled' });
  }
  await dialog.getByRole('button', { name: '对话与搜索', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: '对话与搜索', exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('heading', { name: '工具与上下文', exact: true })).toHaveCSS('font-size', '12px');
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `/tmp/designhub-unified-settings-conversation-${theme}.png`, animations: 'disabled' });
  }
  await page.setViewportSize({ width: 600, height: 650 });
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('settings-narrow.png') });
});
