import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('home leaves project status in the sidebar without duplicating it in the main content', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    window.designhub!.listAgentRuns = async () => { throw new Error('Temporary status failure'); };
    window.designhub!.listTasks = async () => null;
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await page.getByRole('button', { name: '项目操作' }).click();
  await page.getByRole('menuitem', { name: '返回首页' }).click();
  const home = page.locator('.studio-home');
  await expect(home.getByRole('textbox', { name: '设计需求' })).toBeVisible();
  // Wait for a real failure cycle; an empty module must never appear as a fallback.
  await page.waitForTimeout(2800);
  await expect(home.getByRole('region', { name: '项目动态' })).toHaveCount(0);
  await expect(home.getByText(/正在重试/)).toHaveCount(0);
  await page.evaluate(() => {
    window.designhub!.listTasks = async () => [{ id: 'active', requestId: 'active', state: 'running', cancelRequested: false, attempt: 1, source: { kind: 'project', id: 'project-e2e' } }];
  });
  const project = page.getByRole('button', { name: '打开项目 春间市集', exact: true });
  await expect(project.getByLabel('处理中')).toBeVisible();
  await expect(home.getByRole('region', { name: '项目动态' })).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `/tmp/designhub-home-sidebar-status-${theme}.png` });
  }
  await project.click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
});
