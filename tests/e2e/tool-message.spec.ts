import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('manual tool history identifies its source in a compact localized message', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    window.designhub!.listTasks = async () => [{
      id: 'manual-remove', requestId: 'manual-remove', capability: 'image-editing', tool: 'remove-background',
      source: { kind: 'project', id: 'project-e2e' }, sourceDesignId: 'design-e2e-source', sourceAssetId: 'asset-source-image',
      requestText: 'Remove the background and preserve the subject with clean edges',
      state: 'completed', cancelRequested: false, attempt: 1, createdAt: '2026-12-07T00:00:00Z',
    }];
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('去除背景', { exact: true })).toBeVisible();
  await expect(log.getByText('Remove the background and preserve the subject with clean edges')).toHaveCount(0);
  const source = log.getByRole('button', { name: '在画布中查看原图 测试图片' });
  await expect(source.getByRole('img')).toBeVisible();
  await source.click();
  await expect.poll(() => page.evaluate(() => {
    const layout = JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e') ?? 'null');
    return layout?.selectedDesignIds;
  })).toEqual(['design-e2e-source']);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await expect(source).toBeVisible();
    expect(await source.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: `/tmp/designhub-tool-message-${theme}.png` });
  }
});
