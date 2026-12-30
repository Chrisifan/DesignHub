import { expect, test } from 'playwright/test';
import { defaultAgentBudgetLimits, type AgentRun } from '../../src/features/agent/run-model';
import { gotoTestWorkspace } from './test-workspace';

test('OneLoop composer grows with text and keeps attachments and controls usable in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { conversationConnected: true });
  const dock = page.getByRole('form', { name: 'AI 操作坞' });
  const input = dock.getByRole('textbox', { name: '设计需求' });
  for (const height of [600, 800, 1000]) {
    await page.setViewportSize({ width: 1280, height });
    const home = page.locator('.studio-home');
    await expect.poll(async () => {
      const frame = (await home.boundingBox())!;
      const box = (await dock.boundingBox())!;
      return Math.abs(box.y + box.height / 2 - frame.y - frame.height / 2);
    }).toBeLessThan(2);
    await expect.poll(async () => Math.round((await dock.boundingBox())!.width)).toBe(680);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: '/tmp/designhub-composer-before.png' });
  const send = dock.getByRole('button', { name: '发送并创建项目' });
  await expect(send).toHaveCSS('border-radius', '50%');
  await expect(send).toBeDisabled();
  const initial = (await input.boundingBox())!.height;
  await input.fill(Array.from({ length: 20 }, (_, index) => `第 ${index + 1} 行：保留产品包装，调整自然光和画面布局。`).join('\n'));
  await expect.poll(async () => (await input.boundingBox())!.height).toBeGreaterThan(initial);
  expect((await input.boundingBox())!.height).toBeLessThanOrEqual(240);
  await expect(send).toBeEnabled();
  await input.fill('设计一张夏日海报');
  await page.getByLabel('选择图片文件').setInputFiles({ name: '参考图.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEioAAAAASUVORK5CYII=', 'base64') });
  const attachment = dock.getByRole('button', { name: '预览 参考图.png' });
  await expect(attachment).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await dock.getByRole('combobox', { name: '设计稿比例' }).click();
    await page.getByRole('option', { name: '1 : 1', exact: true }).click();
    await expect(dock.getByRole('combobox', { name: '设计稿比例' })).toHaveValue('1:1');
    await expect(page.getByRole('listbox')).toBeHidden();
    await input.focus();
    await page.mouse.move(1100, 600);
    await page.screenshot({ path: `/tmp/designhub-composer-home-${theme}.png`, animations: 'disabled' });
  }
  await attachment.click();
  await expect(page.getByRole('dialog', { name: '参考图.png' })).toBeVisible();
  await page.keyboard.press('Escape');
  await dock.getByRole('button', { name: '删除 参考图.png' }).click();
  await expect(attachment).toHaveCount(0);
});

test('project composer keeps its toolbar in a single row in the narrowest conversation pane', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { conversationConnected: true });
  const timestamp = '2026-12-08T00:00:00Z';
  const run: AgentRun = {
    version: 1, id: 'composer-run', libraryId: 'library-e2e', projectId: 'project-e2e', goal: '设计海报', state: 'completed',
    steps: [], artifacts: [], approvals: [], planningComplete: true, revision: 1, acceptance: { status: 'unverified', checks: [] },
    budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, reasoningCalls: 1, imageCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null },
    contextUsage: { inputTokens: 8000, contextWindow: 100000, source: 'estimated', timestamp }, createdAt: timestamp, updatedAt: timestamp,
  };
  await page.evaluate((run) => {
    window.designhub!.sendAgentMessage = async () => run;
    window.designhub!.listAgentRuns = async () => [run];
  }, run);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const chat = page.getByRole('region', { name: '项目对话', exact: true });
  const dock = chat.getByRole('form', { name: 'AI 操作坞' });
  const input = dock.getByRole('textbox', { name: '设计需求' });
  await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(304);
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(304);
  const resizer = page.getByRole('separator', { name: '调整对话宽度' });
  await resizer.focus();
  for (let step = 0; step < 10; step += 1) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(Number(await resizer.getAttribute('aria-valuemin')));
  await expect(dock.getByRole('status', { name: /上下文.*8%/u })).toBeVisible();
  const toolbar = dock.locator('.conversation-dock__toolbar');
  await expect.poll(() => toolbar.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const controls = Array.from(element.querySelectorAll(':scope > div > :not([hidden])'), (control) => control.getBoundingClientRect());
    return controls.length === 6 && controls.every((control, index) =>
      control.width > 0 && control.left >= (controls[index - 1]?.right ?? bounds.left) - 1 && control.right <= bounds.right + 1
      && Math.abs(control.top + control.height / 2 - (bounds.top + bounds.height / 2)) < 1);
  })).toBe(true);

  const inputHeight = (await input.boundingBox())!.height;
  const emptyDockHeight = (await dock.boundingBox())!.height;
  await input.fill(Array.from({ length: 20 }, (_, index) => `第 ${index + 1} 行：调整光线和画面布局。`).join('\n'));
  expect((await input.boundingBox())!.height).toBe(inputHeight);
  expect((await dock.boundingBox())!.height).toBe(emptyDockHeight);
  await input.evaluate((element) => { element.scrollTop = 0; });
  await input.hover();
  await page.mouse.wheel(0, 144);
  await expect.poll(() => input.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  const imageFiles = Array.from({ length: 8 }, (_, index) => ({
    name: `参考图 ${index + 1}.png`,
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aEioAAAAASUVORK5CYII=', 'base64'),
  }));
  await input.evaluate((element, base64) => {
    const contents = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([contents], '参考图 1.png', { type: 'image/png' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  }, imageFiles[0]!.buffer.toString('base64'));
  await expect(input).toHaveValue(/@\[参考图 1\.png\]/u);
  await dock.getByLabel('选择图片文件').setInputFiles(imageFiles.slice(1));
  await expect(input).toHaveValue(/@\[参考图 1\.png\].*@\[参考图 8\.png\]/su);
  expect((await dock.boundingBox())!.height).toBe(emptyDockHeight);
  await expect(page.locator('.project-image-pane .workspace-pane__count')).toHaveText('9');

  await input.fill('参考 @参考图');
  const references = dock.getByRole('listbox', { name: '引用画布图片' });
  await expect(references).toBeInViewport();
  await expect(references.getByRole('option')).toHaveCount(8);
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(input).toHaveValue('参考 @[参考图 2.png] ');
  await expect(references).toBeHidden();

  await input.fill('保留产品包装，改成夏日背景');
  await expect(dock.getByRole('button', { name: '发送', exact: true })).toHaveCSS('border-radius', '50%');
  for (const name of ['设计稿比例', '默认生成张数', '设计师']) {
    const select = dock.getByRole('combobox', { name, exact: true });
    await select.click();
    await expect(page.getByRole('listbox')).toBeInViewport();
    await page.keyboard.press('Escape');
  }
  expect(await dock.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-composer-project-narrow.png' });
});
