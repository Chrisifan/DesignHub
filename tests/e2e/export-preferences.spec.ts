import { expect, test } from 'playwright/test';
import { defaultAgentBudgetLimits, type AgentRun } from '../../src/features/agent/run-model';
import { gotoTestWorkspace } from './test-workspace';

test('saves the export folder in Settings and retains it when reopening the page', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    window.designhub!.loadExportDirectory = async () => localStorage.getItem('test.export-directory');
    window.designhub!.chooseExportDirectory = async () => { localStorage.setItem('test.export-directory', '/Users/designer/设计导出'); return '/Users/designer/设计导出'; };
  });
  const settings = async () => {
    await page.getByRole('button', { name: '打开用户菜单' }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page.getByRole('dialog', { name: '设置', exact: true }).getByRole('button', { name: '常规', exact: true }).click();
  };
  await settings();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const section = dialog.getByRole('region', { name: '文件导出', exact: true });
  await expect(section.getByText('尚未设置导出目录')).toBeVisible();
  await section.getByRole('button', { name: '选择导出目录' }).click();
  await expect(section.getByText('/Users/designer/设计导出')).toBeVisible();
  await expect(section.getByRole('status')).toHaveText('已保存');
  await page.screenshot({ path: '/tmp/designhub-export-settings-light.png', animations: 'disabled' });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await settings();
  await expect(section.getByText('/Users/designer/设计导出')).toBeVisible();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: '/tmp/designhub-export-settings-dark.png', animations: 'disabled' });
});

test('shows the export conclusion, opens the file and changes the saved folder from the conversation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  const run: AgentRun = { version: 1, id: 'run-export', libraryId: 'library-e2e', projectId: 'project-e2e', goal: '导出 PNG', messages: [{ id: 'message', role: 'user', text: '导出 PNG', createdAt: '2026-12-08T00:00:00Z' }], state: 'completed', steps: [{ id: 'export', messageId: 'message', tool: 'export-image', params: { format: 'png' }, dependsOn: [], state: 'completed', attempt: 1 }], artifacts: [{ id: 'output', projectId: 'project-e2e', sourceStepId: 'export', kind: 'export', exportId: 'export-1', title: '/Users/designer/设计导出/海报 #1.png' }], approvals: [], planningComplete: true, revision: 1, acceptance: { status: 'passed', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 1, reasoningCalls: 0, imageCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-08T00:00:00Z', updatedAt: '2026-12-08T00:00:00Z' };
  await page.evaluate((value) => {
    window.designhub!.sendAgentMessage = async () => value;
    window.designhub!.listAgentRuns = async () => [value];
    window.designhub!.openExportedFile = async (input) => { localStorage.setItem('test.open-export', input.path); return true; };
    window.designhub!.chooseAgentExportDirectory = async () => { localStorage.setItem('test.export-directory', '/Users/designer/New'); return { id: 'saved', label: 'New' }; };
  }, run);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('已导出 1 个文件。')).toBeVisible();
  await expect(log.locator('.agent-turn-process')).not.toHaveAttribute('open');
  const link = log.getByRole('link', { name: 'PNG 图片' });
  await link.focus(); await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('test.open-export'))).toBe(run.artifacts[0].title);
  await log.getByRole('button', { name: '更改导出目录' }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('test.export-directory'))).toBe('/Users/designer/New');
  await page.screenshot({ path: '/tmp/designhub-export-conversation.png', animations: 'disabled' });
});
