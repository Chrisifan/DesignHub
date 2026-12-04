import { expect, test } from 'playwright/test';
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

test('project composer fits the narrow conversation pane and stays centered in conversation-only mode', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { conversationConnected: true });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const chat = page.getByRole('region', { name: '项目对话', exact: true });
  const dock = chat.getByRole('form', { name: 'AI 操作坞' });
  const input = dock.getByRole('textbox', { name: '设计需求' });
  const resizer = page.getByRole('separator', { name: '调整对话宽度' });
  await resizer.focus();
  for (let step = 0; step < 10; step += 1) await page.keyboard.press('ArrowLeft');
  await expect.poll(async () => Math.round((await chat.boundingBox())!.width)).toBe(300);
  await input.fill('保留产品包装，改成夏日背景');
  await expect(dock.getByRole('button', { name: '发送', exact: true })).toHaveCSS('border-radius', '50%');
  for (const name of ['设计稿比例', '设计师']) {
    const select = dock.getByRole('combobox', { name, exact: true });
    await select.click();
    await expect(page.getByRole('listbox')).toBeInViewport();
    await page.keyboard.press('Escape');
  }
  expect(await dock.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-composer-project-narrow.png' });
  await page.getByRole('button', { name: '仅对话', exact: true }).click();
  await expect.poll(async () => (await dock.boundingBox())!.width).toBeLessThanOrEqual(680);
  await expect(input).toHaveValue('保留产品包装，改成夏日背景');
  await page.screenshot({ path: '/tmp/designhub-composer-project-wide.png' });
});
