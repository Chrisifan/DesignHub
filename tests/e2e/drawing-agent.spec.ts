import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('drawing turns show process, output links, follow-ups and persistent history without confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    const key = 'designhub.agent-test';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{"tasks":[],"designs":[]}');
    const tasks: import('../../src/features/tasks/state').TaskRecord[] = saved.tasks;
    const designs: import('../../src/features/projects/metadata').ProjectDesign[] = saved.designs;
    const persist = () => localStorage.setItem(key, JSON.stringify({ tasks, designs }));
    window.designhub!.listTasks = async () => tasks;
    window.designhub!.listProjectDesigns = async () => designs;
    window.designhub!.submitConversation = async (input) => {
      if (input.execution !== 'drawing-agent') throw new Error('DIRECT_IMAGE_EXECUTION_REQUIRED');
      const task: import('../../src/features/tasks/state').TaskRecord = { id: crypto.randomUUID(), requestId: crypto.randomUUID(), requestText: input.message, agentTurn: true, state: 'running', cancelRequested: false, attempt: 1, capability: 'design-generation', source: { kind: 'project', id: input.projectId! }, analysisThreadId: 'agent-thread', conversationParentTaskId: input.conversationParentTaskId, createdAt: new Date().toISOString(), agentEvents: [{ kind: 'context', at: new Date().toISOString() }, { kind: 'generation', at: new Date().toISOString() }], generationSlots: [{ id: 'primary', direction: 'primary', state: 'running', attempt: 1 }] };
      tasks.push(task); persist();
      return task;
    };
    Object.assign(window, { finishDrawing: () => {
      const task = tasks[tasks.length - 1]!;
      task.state = 'completed'; task.generationSlots![0]!.state = 'completed';
      task.agentEvents!.push({ kind: 'persistence', at: new Date().toISOString() }, { kind: 'completed', at: new Date().toISOString() });
      task.result = { assetIds: ['agent-output'], imageCount: 1 };
      designs.push({ id: `design-${task.id}`, projectId: task.source!.id, assetId: 'agent-output', sourceTaskId: task.id, sourceConversationTaskId: task.id, width: 1080, height: 1440, title: `作图结果 ${designs.length + 1}`, createdAt: new Date().toISOString() }); persist();
    } });
    window.designhub!.readAsset = async () => new Uint8Array([137,80,78,71]);
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  const input = page.getByRole('textbox', { name: '设计需求' });
  await input.fill('制作一张夏日产品海报');
  await input.press('Enter');
  await expect(log.getByText('正在绘制图片')).toBeVisible();
  await expect(page.getByRole('button', { name: '生成单张' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '分析历史', exact: true })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/designhub-agent-progress.png' });
  await page.evaluate(() => (window as unknown as { finishDrawing: () => void }).finishDrawing());
  const result = log.getByRole('button', { name: '在画布中查看 作图结果 1' });
  await expect(result).toBeVisible();
  await result.click();
  await expect(result).toHaveAttribute('aria-pressed', 'true');
  await input.fill('保留主体，背景再暖一点');
  await input.press('Enter');
  await expect(log.getByText('保留主体，背景再暖一点')).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('designhub.agent-test')!).tasks[1].conversationParentTaskId)).toBeTruthy();
  await page.evaluate(() => (window as unknown as { finishDrawing: () => void }).finishDrawing());
  await expect(log.getByRole('button', { name: '在画布中查看 作图结果 2' })).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-agent-results.png' });
  const records = await page.evaluate(() => localStorage.getItem('designhub.agent-test')!);
  await page.reload();
  await page.evaluate((json) => {
    const records = JSON.parse(json);
    window.designhub!.listTasks = async () => records.tasks;
    window.designhub!.listProjectDesigns = async () => records.designs;
  }, records);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(log.getByText('制作一张夏日产品海报')).toBeVisible();
  await expect(log.getByRole('button', { name: /在画布中查看 作图结果/ })).toHaveCount(2);
});

test('clarification choices appear above the composer, survive reload, and bind the answer to the question', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.addInitScript(() => {
    const task: import('../../src/features/tasks/state').TaskRecord = { id: 'question', requestId: 'question-request', requestText: '帮我修改一下海报', agentTurn: true, state: 'completed', cancelRequested: false, attempt: 1, capability: 'design-generation', source: { kind: 'project', id: 'project-e2e' }, analysisThreadId: 'question-thread', createdAt: '2026-12-02T12:00:00Z', result: { text: '你希望调整海报的哪个部分？' }, agentPlan: { action: 'clarify', brief: '确认修改范围', summary: '需要确认修改范围', checks: [], visualContext: { version: 1, items: [], clarificationRequired: true }, releasedAssetIds: [], message: '你希望调整海报的哪个部分？', question: { options: ['仅调整背景配色', '重新设计整体构图', '修改标题文字'], recommendedOption: '仅调整背景配色' } } };
    const tasks = [task];
    window.designhub!.listTasks = async () => tasks;
    let attempts = 0;
    window.designhub!.submitConversation = async (input) => {
      attempts += 1;
      if (attempts === 1) throw new Error('SUBMISSION_FAILED');
      const next = { ...task, id: 'answer', requestId: 'answer-request', requestText: input.message, conversationParentTaskId: input.conversationParentTaskId, createdAt: '2026-12-02T12:01:00Z', agentPlan: { ...task.agentPlan!, action: 'discuss' as const, question: undefined, message: '已记录选择' }, result: { text: '已记录选择' } };
      tasks.push(next);
      return next;
    };
  });
  await page.reload();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const card = page.locator('.drawing-question');
  const input = page.getByRole('textbox', { name: '设计需求' });
  await expect(card).toBeVisible();
  expect((await card.boundingBox())!.y + (await card.boundingBox())!.height).toBeLessThan((await input.boundingBox())!.y);
  await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '0');
  await page.getByRole('button', { name: '收起问题' }).click();
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: '展开问题' }).click();
  await page.getByRole('button', { name: '重新设计整体构图', exact: true }).click();
  await page.getByRole('button', { name: '收起问题' }).click();
  await page.getByRole('button', { name: '展开问题' }).click();
  await expect(page.getByRole('button', { name: '重新设计整体构图', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '发送回答' }).click();
  await expect(page.getByRole('button', { name: '重新设计整体构图', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '发送回答' })).toBeEnabled();
  await page.screenshot({ path: '/tmp/designhub-question-options.png', animations: 'disabled' });
  await page.reload();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(card).toBeVisible();
  await input.fill('保留主体');
  await card.getByRole('textbox', { name: '自行撰写回复' }).fill('主体不变，只改背景');
  await page.getByRole('button', { name: '发送回答' }).click();
  await expect(page.getByRole('button', { name: '发送回答' })).toBeEnabled();
  await page.getByRole('button', { name: '发送回答' }).click();
  await expect(card).toHaveCount(0);
  await expect(input).toHaveValue('保留主体');
  await expect(page.getByRole('log').getByText('主体不变，只改背景', { exact: true })).toBeVisible();
  expect(await page.evaluate(async () => (await window.designhub!.listTasks!('library-e2e'))!.find((task) => task.id === 'answer')?.conversationParentTaskId)).toBe('question');
});
