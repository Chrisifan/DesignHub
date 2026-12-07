import { expect, test } from 'playwright/test';
import { defaultAgentBudgetLimits, type AgentRun } from '../../src/features/agent/run-model';
import { gotoTestWorkspace } from './test-workspace';

test('home exposes work outside quick access and updates waiting and completed activity', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh DesignHub UI test', configurable: true }));
  await gotoTestWorkspace(page, null, { projectCount: 12 });
  const run: AgentRun = { version: 1, id: 'active', libraryId: 'library-e2e', projectId: 'project-e2e-11', goal: '设计海报', state: 'running', steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, planningComplete: false, revision: 0, createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z' };
  await page.evaluate((run) => {
    window.designhub!.listAgentRuns = async ({ projectId }) => projectId === run.projectId ? [run] : [];
    window.designhub!.listTasks = async () => [{ id: 'queued', requestId: 'queued', state: 'queued', cancelRequested: false, attempt: 1, source: { kind: 'project', id: 'project-e2e' } }];
  }, run);
  const activity = page.getByRole('region', { name: '项目动态' });
  await expect(activity.getByRole('button', { name: /测试项目 12/ })).toBeVisible();
  await expect(activity.getByText('2 个项目')).toBeVisible();
  await expect(activity.getByText('处理中')).toBeVisible();
  await expect(activity.getByText('排队中')).toBeVisible();
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await expect(sidebar.getByRole('button', { name: '打开项目 测试项目 12', exact: true })).toHaveCount(0);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => { document.documentElement.dataset.theme = theme; }, theme);
    await page.screenshot({ path: `/tmp/designhub-project-activity-${theme}.png` });
  }
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect(activity.getByRole('button', { name: /测试项目 12/ })).toBeInViewport();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-project-activity-1024.png' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  await expect(sidebar.locator('.project-activity-badge')).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-project-activity-collapsed.png' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(activity.locator('[data-state="running"] i')).toHaveCSS('animation-name', 'none');
  await activity.getByRole('button', { name: /测试项目 12/ }).click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await expect(sidebar.getByRole('button', { name: '打开项目 测试项目 12', exact: true }).locator('.project-activity-badge')).toBeVisible();
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.evaluate((run) => { window.designhub!.listAgentRuns = async ({ projectId }) => projectId === run.projectId ? [{ ...run, state: 'waiting-approval', updatedAt: '2026-12-07T00:00:02Z' }] : []; }, run);
  await expect(activity.getByText('待确认')).toBeVisible();
  await page.evaluate((run) => {
    window.designhub!.listAgentRuns = async ({ projectId }) => projectId === run.projectId ? [{ ...run, state: 'completed', updatedAt: '2026-12-07T00:00:03Z' }] : [];
    window.designhub!.listTasks = async () => [];
  }, run);
  await expect(activity).toHaveCount(0);
  await expect(sidebar.locator('.project-activity-badge')).toHaveCount(0);
});
