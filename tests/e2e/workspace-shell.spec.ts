import { test, expect } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('workspace keeps a frosted navigation rail and independent chat/canvas panels', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('designhub.ui.theme', 'light'));
  await gotoTestWorkspace(page, null, { projectCount: 3, conversationConnected: true });

  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  expect((await sidebar.boundingBox())!.width).toBe(232);
  await page.screenshot({ path: '/tmp/designhub-home-light.png' });
  expect(await sidebar.evaluate((element) => getComputedStyle(element, '::before').backdropFilter)).toContain('blur');
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  const chat = page.getByRole('region', { name: '项目对话', exact: true });
  const canvas = page.getByRole('region', { name: '图片画布', exact: true });
  await expect(chat).toBeVisible();
  await expect(canvas).toBeVisible();
  const ready = chat.getByTestId('project-canvas-analysis-presence');
  await expect(ready).toHaveText('就绪');
  await expect(ready).toHaveAttribute('data-busy', 'false');
  await expect(ready.locator('.ui-icon')).toBeVisible();
  expect(await ready.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(22, 131, 64)');
  const input = chat.getByRole('textbox', { name: '设计需求' });
  await input.fill('保留包装，换成夏日背景');
  await page.getByRole('button', { name: '仅画布', exact: true }).click();
  await expect(chat).toBeHidden();
  await page.getByRole('button', { name: '对话与画布', exact: true }).click();
  await expect(input).toHaveValue('保留包装，换成夏日背景');
  const divider = page.getByRole('separator', { name: '调整对话宽度' });
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveAttribute('aria-valuenow', '396');
  await input.fill('');
  for (const width of [1440, 1280, 1024]) {
    await page.setViewportSize({ width, height: width === 1024 ? 720 : 900 });
    await expect(input).toBeVisible();
    const chatBox = await chat.boundingBox();
    const canvasBox = await canvas.boundingBox();
    expect(chatBox!.x).toBeGreaterThanOrEqual(56);
    expect(chatBox!.x + chatBox!.width).toBeLessThanOrEqual(canvasBox!.x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (width === 1024) {
      await divider.focus();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(Math.round(chatBox!.width) - 16);
      const handle = (await divider.boundingBox())!;
      await page.mouse.move(handle.x + handle.width / 2, handle.y + 100);
      await page.mouse.down();
      await page.mouse.move(1000, handle.y + 100);
      await page.mouse.up();
      const max = Number(await divider.getAttribute('aria-valuemax'));
      await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(max);
      await divider.focus();
      await page.keyboard.press('ArrowLeft');
      await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(max - 16);
    }
    await page.screenshot({ path: `/tmp/designhub-project-light-${width}.png` });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  expect(await ready.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(34, 197, 94)');
  await page.screenshot({ path: '/tmp/designhub-project-dark.png' });
  const dock = chat.getByRole('form', { name: 'AI 操作坞' });
  const dockBox = await dock.boundingBox();
  expect(dockBox!.y + dockBox!.height).toBeLessThanOrEqual(900);
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
});

test('conversation history stays chronological and image tools remain within the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => localStorage.setItem('designhub.ui.theme', 'light'));
  await gotoTestWorkspace(page, null, { conversationConnected: true, imageConnected: true });
  await page.evaluate(() => {
    const base = { requestId: 'request', capability: 'conversation' as const, state: 'completed' as const, source: { kind: 'project' as const, id: 'project-e2e' }, cancelRequested: false, attempt: 1, analysisThreadId: 'thread' };
    let tasks = [
      { ...base, id: 'first', createdAt: '2026-12-01T00:00:00Z', requestText: '做一张夏日促销海报', result: { text: '## 设计方向\n\n保留产品外观，使用清爽的浅色背景。\n\n- 左侧留出标题区域\n- 使用自然光影' } },
      { ...base, id: 'second', createdAt: '2026-12-01T00:01:00Z', requestText: '背景再暖一点，产品不要变', result: { text: '## 调整方案\n\n保留主体和包装，背景调整为温暖的米色，增加柔和的夏日光线。' } },
    ];
    window.designhub!.listTasks = async () => tasks;
    window.designhub!.submitConversation = async (input) => {
      const next = { ...base, id: crypto.randomUUID(), createdAt: new Date().toISOString(), requestText: input.message, result: { text: '已保留原有主体，并更新设计方向。' } };
      tasks = [...tasks, next];
      return next;
    };
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByText('保留产品外观，使用清爽的浅色背景。')).toBeVisible();
  await expect(log.getByText('保留主体和包装，背景调整为温暖的米色，增加柔和的夏日光线。')).toBeVisible();
  await expect(page.getByRole('button', { name: '分析历史', exact: false })).toHaveCount(0);
  const order = await log.locator('.project-chat-turn').allTextContents();
  expect(order[0]).toContain('做一张夏日促销海报');
  expect(order[1]).toContain('背景再暖一点');
  const input = page.getByRole('textbox', { name: '设计需求' });
  await input.fill('继续优化光影');
  await input.press('Enter');
  await expect(log.getByText('已保留原有主体，并更新设计方向。')).toBeVisible();
  await expect(input).toHaveValue('');
  await page.screenshot({ path: '/tmp/designhub-project-conversation.png' });
  const canvas = page.getByTestId('project-canvas-stage');
  const bounds = (await canvas.boundingBox())!;
  await page.screenshot({ path: '/tmp/designhub-context-workspace-before.png', animations: 'disabled' });
  await page.mouse.click(bounds.x + 320, bounds.y + 170, { button: 'right' });
  await page.getByRole('menuitem', { name: '调整尺寸', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '调整尺寸', exact: true });
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(bounds.y);
  expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height);
});
