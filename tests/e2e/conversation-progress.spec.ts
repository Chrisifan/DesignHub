import { expect, test } from 'playwright/test';
import { defaultAgentBudgetLimits, type AgentRun } from '../../src/features/agent/run-model';
import { buildPlan } from '../../src/features/agent/agent-plan';
import { gotoTestWorkspace } from './test-workspace';

test('shows a compact delivery disclosure only after a multi-image request starts', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page);
  const time = '2026-12-06T00:00:00Z';
  const run: AgentRun = {
    version: 1, id: 'delivery-run', libraryId: 'library-e2e', projectId: 'project-e2e',
    goal: '分别制作横版 16:9 和竖版 9:16 海报', messages: [{ id: 'message', role: 'user', text: '分别制作横版 16:9 和竖版 9:16 海报', createdAt: time }],
    state: 'running', steps: [], artifacts: [], approvals: [], planningComplete: false, revision: 0, acceptance: { status: 'unverified', checks: [] },
    budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, reasoningCalls: 1, imageCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null },
    createdAt: time, updatedAt: time,
    delivery: { messageId: 'message', expectedImageCount: 2, slots: [
      { id: 'wide', brief: '横版海报', ratio: '16:9' }, { id: 'portrait', brief: '竖版海报', ratio: '9:16' },
    ] },
  };
  const publish = async () => {
    run.plan = buildPlan(run);
    await page.evaluate(next => {
      window.designhub!.sendAgentMessage = async () => next;
      window.designhub!.listAgentRuns = async () => [next];
    }, run);
  };
  await publish();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText(run.goal, { exact: true })).toBeVisible();
  await expect(log.getByText('交付进度')).toHaveCount(0);
  run.updatedAt = '2026-12-06T00:00:01Z';
  run.steps = [{ id: 'draw', messageId: 'message', tool: 'generate-image', params: {}, dependsOn: [],
    state: 'running', attempt: 1, deliverySlotId: 'wide', imageResultStage: 'retrieving' }];
  await publish();
  await expect(log.getByText('正在取回结果图片')).toBeVisible();
  const delivery = log.locator('.conversation-run__delivery');
  const summary = delivery.locator('summary');
  await expect(summary).toHaveText(/交付进度\s*0\/2/u);
  await expect(summary).toHaveCSS('list-style-type', 'none');
  await expect(delivery.getByText('16:9', { exact: true })).toBeHidden();
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(delivery.getByText('16:9', { exact: true })).toBeVisible();
  await expect(delivery.getByText('9:16', { exact: true })).toBeVisible();
  expect(await delivery.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
});

test('streams thinking and tool activity in the conversation, then folds the completed process', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  const run: AgentRun = { version: 1, id: 'run-progress', libraryId: 'library-e2e', projectId: 'project-e2e', goal: '保留标题，调整海报为蓝色系', messages: [{ id: 'message', role: 'user', text: '保留标题，调整海报为蓝色系', createdAt: '2026-12-06T00:00:00Z' }], state: 'running', steps: [], artifacts: [], approvals: [], planningComplete: false, revision: 0, acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, reasoningCalls: 1, imageCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-06T00:00:00Z', updatedAt: '2026-12-06T00:00:00Z' };
  await page.evaluate((initial) => {
    window.designhub!.sendAgentMessage = async () => initial;
    window.designhub!.listAgentRuns = async () => [initial];
    window.designhub!.listAgentMemory = async () => [];
  }, run);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('思考中', { exact: true })).toBeVisible();
  await expect(log.getByRole('button', { name: '暂停', exact: true })).not.toBeVisible();
  await expect(log.getByText('预算与消耗')).not.toBeVisible();
  await expect(log.getByText('验收结果 · 未验证')).toHaveCount(0);
  const update = async (patch: Partial<AgentRun>) => {
    Object.assign(run, patch, { updatedAt: new Date(Date.parse(run.updatedAt) + 1000).toISOString() });
    await page.evaluate((next) => { window.designhub!.listAgentRuns = async () => [next]; }, run);
  };
  await update({ progress: { messageId: 'message', text: '保留现有标题，先调整背景与主体的蓝色层次。' } });
  await expect(log.getByText(run.progress!.text)).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-progress-thinking.png' });
  await update({ steps: [{ id: 'read', messageId: 'message', tool: 'read-project', params: {}, dependsOn: [], state: 'completed', attempt: 1 }, { id: 'draw', messageId: 'message', tool: 'generate-image', params: {}, dependsOn: ['read'], state: 'running', attempt: 1 }] });
  const active = log.getByText('生成图片', { exact: true });
  await expect(active).toBeVisible();
  await expect(active).toHaveCSS('animation-name', 'agent-progress-sweep');
  await expect(active).toHaveCSS('animation-duration', '4.8s');
  const textBox = (await active.boundingBox())!;
  const lineBox = (await active.locator('..').boundingBox())!;
  expect(textBox.width).toBeLessThan(lineBox.width / 2);
  await expect(log.getByText('读取项目', { exact: true })).toBeVisible();
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await active.evaluate((element) => { for (const animation of element.getAnimations()) { animation.pause(); animation.currentTime = 1200; } });
    await page.screenshot({ path: `/tmp/designhub-progress-running-${theme}.png` });
  }
  await update({ progress: { kind: 'reply', stepId: 'burst', messageId: 'message', text: '这段已经收到的答复，会在多个绘制帧中连续显示，而不是整段突然跳出。' }, steps: run.steps.map((step) => ({ ...step, state: 'completed' as const })) });
  await expect(log.getByText('这段已经收到的答复，会在多个绘制帧中连续显示，而不是整段突然跳出。')).toBeVisible();
  await update({ progress: undefined, steps: run.steps.map((step) => ({ ...step, state: 'running' as const })) });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(active).toHaveCSS('animation-name', 'none');
  await expect(active).not.toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await update({ steps: [...run.steps.map((step) => ({ ...step, state: 'completed' as const })), { id: 'inspect', messageId: 'message', tool: 'inspect-image', params: {}, dependsOn: ['draw'], state: 'running', attempt: 1 }] });
  await expect(log.getByText('正在检查', { exact: true })).toBeVisible();
  await expect(log.getByText('检查图片', { exact: true })).toBeVisible();
  await update({ progress: { kind: 'reply', stepId: 'reply', messageId: 'message', text: '已保留标题' }, steps: run.steps.map((step) => ({ ...step, state: 'completed' as const })) });
  await expect(log.getByText('已保留标题', { exact: true })).toBeVisible();
  await expect(log.locator('.agent-turn-process')).not.toHaveAttribute('open');
  await log.locator('.agent-turn-process > summary').click();
  await expect(log.locator('.agent-turn-process')).toHaveAttribute('open');
  await update({ progress: { kind: 'reply', stepId: 'reply', messageId: 'message', text: '已保留标题并调整为蓝色系' } });
  await expect(log.getByText('已保留标题并调整为蓝色系', { exact: true })).toBeVisible();
  await expect(log.locator('.agent-turn-process')).toHaveAttribute('open');
  await log.locator('.agent-turn-process > summary').click();
  await update({ state: 'completed', steps: [...run.steps.map((step) => ({ ...step, state: 'completed' as const })), { id: 'reply', messageId: 'message', tool: 'discuss', params: {}, dependsOn: ['inspect'], state: 'completed', attempt: 1, summary: '已保留标题并调整为蓝色系，可在右侧画布查看。' }] });
  await expect(log.getByText('已保留标题并调整为蓝色系，可在右侧画布查看。')).toBeVisible();
  await expect(log.locator('.agent-turn-process')).not.toHaveAttribute('open');
  await expect(log.locator('.agent-progress-text')).toHaveCount(0);
  await expect(log.getByText('任务详情', { exact: true })).toHaveCount(0);
  await expect(log.getByText('预算与消耗', { exact: true })).toHaveCount(0);
  await expect(log.getByText('记住的要求', { exact: true })).toHaveCount(0);
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `/tmp/designhub-progress-complete-${theme}.png` });
  }
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.screenshot({ path: '/tmp/designhub-progress-complete-1024.png' });
});

test('partial image corrections show the answer without internal acceptance or task panels', async ({ page }) => {
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    const run: import('../../src/features/agent/run-model').AgentRun = {
      version: 1, id: 'partial', libraryId: 'library-e2e', projectId: 'project-e2e', goal: '让右上角星星完整显示', state: 'partial', planningComplete: true, revision: 1,
      steps: [
        { id: 'intent', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: '我先查看当前图片，调整右上角星星的位置或边距。' },
        { id: 'inspect-1', tool: 'inspect-image', params: {}, dependsOn: [], state: 'completed', attempt: 1, acceptance: { status: 'failed', checks: [] } },
        { id: 'correct', tool: 'edit-image', correctionOf: 'inspect-1', params: {}, dependsOn: [], state: 'completed', attempt: 1 },
        { id: 'inspect-2', tool: 'inspect-image', params: {}, dependsOn: [], state: 'completed', attempt: 1, acceptance: { status: 'failed', checks: [] } },
        { id: 'answer', tool: 'discuss', params: {}, dependsOn: [], state: 'completed', attempt: 1, summary: '已调整星星的位置，最新图片已放到画布。这次检查仍未确认星星是否完整，请查看图片后告诉我需要调整的位置。' },
      ], artifacts: [], approvals: [], acceptance: { status: 'partial', checks: [{ id: 'size', description: '尺寸不符', status: 'failed' }] },
      budget: { limits: { toolExecutions: 12, imageCalls: 8, reasoningCalls: 32, correctionsPerImage: 1, searches: 3, extracts: 5 }, used: { toolExecutions: 3, imageCalls: 1, reasoningCalls: 1, correctionsPerImage: 1, searches: 0, extracts: 0 }, actualCost: null, estimatedCost: null },
      createdAt: '2026-12-06T00:00:00Z', updatedAt: '2026-12-06T00:00:00Z',
    };
    window.designhub!.sendAgentMessage = async () => run;
    window.designhub!.listAgentRuns = async () => [run];
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText(/已调整星星的位置/u)).toBeVisible();
  await expect(log.getByText(/我先查看当前图片/u)).not.toBeVisible();
  for (const label of ['接受此结果', '部分完成', '检查结果', '继续', '任务详情', '预算与消耗', '记住的要求']) await expect(log.getByText(label, { exact: true })).toHaveCount(0);
  await expect(log.locator('.agent-turn-process')).not.toHaveAttribute('open');
  await log.getByText('处理过程', { exact: true }).click();
  await expect(log.getByText('修正图片', { exact: true })).toBeVisible();
  await expect(log.getByRole('button')).toHaveCount(0);
  await log.getByText('处理过程', { exact: true }).click();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: `/tmp/designhub-conversation-clean-partial-${theme}.png` });
  }
  await expect(page.getByRole('textbox', { name: '设计需求' })).toBeEnabled();
});
