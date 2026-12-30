import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('default count is selectable beside style, persists, and reaches home and project requests', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  const select = page.getByRole('combobox', { name: '默认生成张数' });
  await expect(select).toHaveValue('1');
  await select.click();
  await page.getByRole('option', { name: '3 张', exact: true }).click();
  await expect(select).toHaveValue('3');
  expect(await page.evaluate(() => localStorage.getItem('designhub.drawing.default-count'))).toBe('3');
  await page.reload();
  await expect(select).toHaveValue('3');
  await page.evaluate(() => {
    window.designhub!.listAgentRuns = async () => [];
    window.designhub!.sendAgentMessage = async (input) => {
      localStorage.setItem('intent-last-input', JSON.stringify(input));
      const timestamp = new Date().toISOString();
      return {
        version: 1, id: 'intent-run', libraryId: input.libraryId, projectId: input.projectId, goal: input.message,
        state: 'completed', planningComplete: true, revision: 0, steps: [], artifacts: [], approvals: [],
        acceptance: { status: 'unverified', checks: [] },
        budget: { limits: { toolExecutions: 10, imageCalls: 10, reasoningCalls: 10, searches: 0, extracts: 0, correctionsPerImage: 1 }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null },
        createdAt: timestamp, updatedAt: timestamp,
      };
    };
  });
  await page.getByRole('textbox', { name: '设计需求' }).fill('生成一些海报');
  await page.getByRole('button', { name: '发送并创建项目' }).click();
  await expect(page.getByRole('region', { name: '项目对话', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('intent-last-input') ?? '{}').preferences?.imageCount)).toBe(3);
  await expect(select).toHaveValue('3');
  await select.click();
  await page.getByRole('option', { name: '2 张', exact: true }).click();
  await page.getByRole('textbox', { name: '设计需求' }).fill('另外画一些新的海报');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('intent-last-input') ?? '{}').preferences?.imageCount)).toBe(2);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('intent-last-input')!).assetIds ?? [])).toEqual([]);
  await page.screenshot({ path: '/tmp/designhub-intent-count.png', animations: 'disabled' });
});

test('shows intent analysis and the resolved new-task count in the thinking process', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    const task: import('../../src/features/tasks/state').TaskRecord = { id: 'intent', requestId: 'intent-request', requestText: '另外生成三张飞船图', agentTurn: true, state: 'running', cancelRequested: false, attempt: 1, capability: 'design-generation', source: { kind: 'project', id: 'project-e2e' }, analysisThreadId: 'intent-thread', createdAt: '2026-12-03T00:00:00Z', agentEvents: [{ kind: 'context', at: '2026-12-03T00:00:00Z' }, { kind: 'planning', at: '2026-12-03T00:00:00Z' }] };
    window.designhub!.listTasks = async () => [task];
    Object.assign(window, { resolveIntent: () => {
      task.agentPlan = { action: 'generate', contextMode: 'new', outputCount: 3, outputs: [{ brief: '飞船正面' }, { brief: '飞船侧面' }, { brief: '飞船背面' }], brief: '三张独立飞船图', summary: '识别为新的创作需求，不沿用之前的图片', checks: ['飞船主体'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] };
      task.count = 3;
      task.generationSlots = (['primary', 'composition', 'expressive'] as const).map((id, index) => ({ id, direction: task.agentPlan!.outputs![index]!.brief, state: 'running', attempt: 1 }));
      task.agentEvents!.push({ kind: 'planning', detail: '新建图片 · 3 张独立图片 · 使用 0 张参考图片', at: '2026-12-03T00:00:01Z' }, { kind: 'generation', at: '2026-12-03T00:00:02Z' });
    } });
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('思考中', { exact: true })).toBeVisible();
  await expect(log.getByText('分析本轮意图与输出要求')).toBeVisible();
  await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '0');
  await page.screenshot({ path: '/tmp/designhub-intent-thinking.png', animations: 'disabled' });
  await page.evaluate(() => (window as unknown as { resolveIntent: () => void }).resolveIntent());
  await expect(log.getByText('新建图片 · 3 张独立图片 · 使用 0 张参考图片')).toBeVisible();
  await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '3');
  await expect(log.locator('.agent-turn-inputs')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/designhub-intent-plan.png', animations: 'disabled' });
});
