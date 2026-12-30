import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('repair previews changes, prioritizes project issues and keeps actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    let repaired = false;
    let firstScan = true;
    window.designhub.inspectEnvironment = async (input) => {
      if (firstScan) {
        firstScan = false;
        await new Promise<void>((resolve) => window.addEventListener('test:finish-environment-scan', () => resolve(), { once: true }));
      }
      if (input.repairIds?.includes('index')) repaired = true;
      return { checkedAt: new Date().toISOString(), findings: [
        ...(!repaired ? [{ id: 'index', group: 'projects' as const, code: 'PROJECT_INDEX_CORRUPT', status: 'error' as const, repair: 'rebuild-index' as const }] : []),
        { id: 'key', group: 'providers', code: 'PROVIDER_CREDENTIAL_REQUIRED', subject: 'conversation', status: 'error' },
        { id: 'connection', group: 'providers', code: 'PROVIDER_CONNECTION_UNVERIFIED', subject: 'image', status: 'unverified' },
        { id: 'asset', group: 'projects', code: 'PROJECT_ASSET_REFERENCE_MISSING', subject: 'project-e2e', status: 'error' },
        { id: 'codec', group: 'dependencies', code: 'IMAGE_CODEC_OK', status: 'ok' },
      ], repairedIds: input.repairIds ?? [], failedIds: [], skippedIds: [], restartRequired: repaired };
    };
    window.designhub.repairTasks = async () => ({ findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [] });
  });
  await page.getByRole('button', { name: '打开用户菜单' }).click();
  await page.getByRole('menuitem', { name: '检查并修复', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '检查并修复' });
  const height = () => dialog.evaluate((element) => element.getBoundingClientRect().height);
  const loading = dialog.locator('.overlay-spinner');
  await expect(loading).toBeVisible();
  await expect(loading).toHaveCSS('animation-name', 'overlay-spin');
  const loadingHeight = await height();
  await page.evaluate(() => window.dispatchEvent(new Event('test:finish-environment-scan')));
  await expect(dialog.getByText('项目索引损坏', { exact: true })).toBeVisible();
  expect(await height()).toBe(loadingHeight);
  await expect(dialog.getByRole('heading', { name: '可修复项' })).toBeVisible();
  await expect(dialog.getByText('春间市集', { exact: true })).toBeVisible();
  await expect(dialog.getByText('缺少模型密钥', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '对话与搜索设置', exact: true })).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await expect(dialog.getByRole('button', { name: '重新检查' })).toBeInViewport();
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: `/tmp/designhub-environment-health-${theme}.png` });
  }
  await dialog.getByRole('checkbox', { name: '选择修复 项目索引损坏' }).check();
  await dialog.getByRole('button', { name: '修复所选（1）' }).click();
  await expect(dialog.getByRole('heading', { name: '确认修复影响' })).toBeVisible();
  expect(await height()).toBe(loadingHeight);
  await page.screenshot({ path: '/tmp/designhub-environment-health-preview.png' });
  await dialog.getByRole('button', { name: '确认修复' }).click();
  await expect(dialog.getByText(/已修复 1 项/)).toBeVisible();
  expect(await height()).toBe(loadingHeight);
  await expect(dialog.getByText('当前没有可自动修复的项目库问题。')).toBeVisible();
  await expect(dialog.getByText('项目设计引用了缺失资源', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '任务状态修复' }).click();
  await expect(page.getByText('未发现任务异常', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '运行环境检查' }).click();
  await expect(dialog.getByText('项目设计引用了缺失资源', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '导出检查报告' }).click();
  expect((await download).suggestedFilename()).toBe('formelier-environment-health.json');
});
