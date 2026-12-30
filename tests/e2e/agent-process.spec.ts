import { expect, test } from 'playwright/test';
import { defaultAgentBudgetLimits, type AgentRun } from '../../src/features/agent/run-model';
import { gotoTestWorkspace } from './test-workspace';

test('shows one particle orb for the live conversation, changes its motion with the tool, and removes it on stop', async ({ page }) => {
  await gotoTestWorkspace(page, null, { conversationConnected: true });
  const time = '2026-12-06T00:00:00Z';
  const run: AgentRun = {
    version: 1, id: 'orb-run', libraryId: 'library-e2e', projectId: 'project-e2e', goal: '查找海报参考',
    state: 'running', steps: [], artifacts: [], approvals: [], planningComplete: false, revision: 0,
    acceptance: { status: 'unverified', checks: [] },
    budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null },
    createdAt: time, updatedAt: time,
  };
  await page.evaluate((initial) => {
    let visible: AgentRun | undefined;
    const api = window.designhub!;
    api.listAgentRuns = async () => visible ? [visible] : [];
    api.sendAgentMessage = async ({ message }) => {
      visible = { ...initial, messages: [{ id: 'orb-message', role: 'user', text: message, createdAt: initial.createdAt }] };
      return visible;
    };
    api.controlAgentRun = async ({ action }) => {
      if (action !== 'stop' || !visible) throw new Error('Unexpected run action');
      visible = { ...visible, state: 'stopped', pauseReason: 'AGENT_STOPPED', updatedAt: '2026-12-06T00:00:02Z' };
      return visible;
    };
    Object.assign(window, { startOrbSearch: () => {
      if (!visible) throw new Error('Expected a submitted run');
      visible = { ...visible, updatedAt: '2026-12-06T00:00:01Z', steps: [
        { id: 'search', messageId: 'orb-message', tool: 'search-web', params: {}, dependsOn: [], state: 'running', attempt: 1 },
      ] };
    } });
  }, run);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  const orb = log.locator('.agent-process-orb');
  const status = log.getByRole('status');
  await expect(orb).toHaveCount(0);
  await page.getByRole('textbox', { name: '设计需求' }).fill(run.goal);
  await page.getByRole('button', { name: '发送', exact: true }).click();
  await expect(status).toHaveText('正在规划处理步骤');
  await expect(status).toHaveCSS('animation-name', 'agent-progress-sweep');
  await expect(orb).toHaveAttribute('data-orb-mode', 'reason');
  await expect(orb).toHaveCSS('width', '28px');
  await page.evaluate(() => (window as unknown as { startOrbSearch: () => void }).startOrbSearch());
  await expect(orb).toHaveAttribute('data-orb-mode', 'search');
  await expect(status).toHaveCSS('animation-name', 'agent-progress-sweep');
  await expect(orb).toHaveCount(1);
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await expect(log.getByText(/已按你的操作停止本轮处理/u)).toBeVisible();
  await expect(orb).toHaveCount(0);
});

test('streams process updates with loading motion and keeps image checks compact until opened', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    const task: import('../../src/features/tasks/state').TaskRecord = { id: 'live', requestId: 'request-live', requestText: '制作三张系列海报', state: 'running', cancelRequested: false, attempt: 1, agentTurn: true, source: { kind: 'project', id: 'project-e2e' }, capability: 'design-generation', createdAt: '2026-12-03T01:00:00Z', updatedAt: '2026-12-03T01:00:01Z', agentEvents: [{ kind: 'context', at: '2026-12-03T01:00:00Z' }, { kind: 'planning', at: '2026-12-03T01:00:01Z', detail: '识别为新的系列设计，' }] };
    let designs: import('../../src/features/projects/metadata').ProjectDesign[] = [];
    window.designhub!.listTasks = async () => [task];
    window.designhub!.listProjectDesigns = async () => designs;
    Object.assign(window, { extendSummary: () => { task.agentEvents![1]!.detail = '识别为新的系列设计，分别绘制三张独立海报，保留统一配色并区分主体。'; task.updatedAt = '2026-12-03T01:00:02Z'; }, finishProcess: () => {
      task.state = 'completed'; task.count = 3; task.updatedAt = '2026-12-03T01:00:03Z';
      const reviews = [{ verdict: 'passed' as const, summary: '主体和文字符合本张海报的要求。', issues: [] }, { verdict: 'needs-review' as const, summary: '仍有一处需要留意。' + '保留主体、构图和配色，只需调整文字，其他细节保持不变。'.repeat(30), issues: ['标题少了一个字'] }, { verdict: 'unverified' as const, summary: '检查服务暂时不可用，图片已保留。', issues: [] }];
      task.generationSlots = (['primary', 'composition', 'expressive'] as const).map((id, index) => ({ id, direction: id, state: 'completed', attempt: 1, assetId: `output-${index}`, review: reviews[index] }));
      task.result = { assetIds: ['output-0', 'output-1', 'output-2'], imageCount: 3, text: '已生成 3 张图片，可在下方查看并定位到画布。\n\n图片 1：以浅绿色与大面积留白呈现清爽的系列海报。\n\n图片 2 仍有细节需调整，详见缩略图的「需留意」；图片 3 未完成视觉检查，请查看实际效果。' };
      task.agentEvents!.push({ kind: 'checking', detail: '旧记录中很长的检查全文不应铺在过程里。', at: '2026-12-03T01:00:03Z' }, { kind: 'completed', at: '2026-12-03T01:00:03Z' });
      designs = task.generationSlots.map((slot, index) => ({ id: `output-design-${index}`, projectId: 'project-e2e', assetId: slot.assetId!, sourceTaskId: 'live', title: `图片 ${index + 1}`, width: 1080, height: 1440, createdAt: '2026-12-03T01:00:03Z' }));
    } });
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('识别为新的系列设计，', { exact: true })).toBeVisible();
  const orb = log.locator('.agent-process-orb');
  const label = log.getByText('思考中', { exact: true });
  await expect(orb).toBeVisible();
  await expect(label).toHaveCSS('animation-name', 'agent-progress-sweep');
  await expect(orb).toHaveAttribute('data-orb-mode', 'reason');
  const readFrame = () => orb.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const initialFrame = await readFrame();
  await expect.poll(readFrame).not.toBe(initialFrame);
  await page.evaluate(() => (window as unknown as { extendSummary: () => void }).extendSummary());
  await expect(log.getByText('识别为新的系列设计，分别绘制三张独立海报，保留统一配色并区分主体。')).toBeVisible({ timeout: 2500 });
  await expect(log.getByText('识别为新的系列设计，', { exact: true })).toHaveCount(0);
  await expect(log.getByText('"summary"')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/designhub-process-stream.png', animations: 'allow' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(label).toHaveCSS('animation-name', 'none');
  await expect(label).not.toHaveCSS('-webkit-text-fill-color', 'rgba(0, 0, 0, 0)');
  await expect.poll(() => orb.evaluate(async (canvas: HTMLCanvasElement) => {
    const first = canvas.toDataURL();
    for (let frame = 0; frame < 4; frame += 1) await new Promise(requestAnimationFrame);
    return canvas.toDataURL() === first;
  })).toBe(true);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(() => (window as unknown as { finishProcess: () => void }).finishProcess());
  const cards = log.locator('.agent-output-card');
  await expect(cards).toHaveCount(3);
  await expect(orb).toHaveCount(0);
  await expect(log.locator('.agent-turn-review')).toHaveCount(0);
  const answer = log.getByText('图片 1：以浅绿色与大面积留白呈现清爽的系列海报。', { exact: true });
  await expect(answer).toBeVisible();
  expect(await answer.evaluate((element) => element.closest('.agent-turn-process'))).toBeNull();
  expect(await answer.evaluate((element) => element.compareDocumentPosition(element.closest('.project-chat-assistant')!.querySelector('.agent-turn-results')!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await expect(log.getByText('已生成 3/3 张图片', { exact: true })).toHaveCount(0);
  await expect(log.getByText('主体和文字符合本张海报的要求。')).toBeHidden();
  await expect(cards.nth(0).getByText('已检查')).toBeVisible();
  await expect(cards.nth(1).getByText('需留意')).toBeVisible();
  await expect(cards.nth(2).getByText('未验证')).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-process-compact-reviews.png', animations: 'disabled' });
  const before = await cards.evaluateAll((elements) => elements.map((element) => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y + (element.closest('.project-chat-timeline')?.scrollTop ?? 0), width: rect.width, height: rect.height }; }));
  const reviewTrigger = cards.nth(1).getByRole('button', { name: '图片 2：需留意，查看详情' });
  await reviewTrigger.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip.getByText('标题少了一个字')).toBeAttached();
  await expect(tooltip).toBeVisible();
  expect(await cards.evaluateAll((elements) => elements.map((element) => { const rect = element.getBoundingClientRect(); return { x: rect.x, y: rect.y + (element.closest('.project-chat-timeline')?.scrollTop ?? 0), width: rect.width, height: rect.height }; }))).toEqual(before);
  expect(await tooltip.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await tooltip.hover();
  await tooltip.evaluate((element) => { element.scrollTop = 140; });
  await expect(tooltip).toBeVisible();
  await expect.poll(() => tooltip.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.screenshot({ path: '/tmp/designhub-review-tooltip.png', animations: 'disabled' });
  await reviewTrigger.focus();
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await page.getByRole('textbox', { name: '设计需求' }).focus();
  await reviewTrigger.focus();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('End');
  await expect.poll(() => tooltip.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(page.getByText('主体和文字符合本张海报的要求。')).toHaveCount(0);
  const imageButton = cards.nth(1).getByRole('button', { name: '在画布中查看 图片 2' });
  await imageButton.click();
  await expect(imageButton).toHaveAttribute('aria-pressed', 'true');
});
