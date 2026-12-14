import { expect, test } from 'playwright/test';
import { gotoTestWorkspace, navigateToWorkspacePage } from './test-workspace';

test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36' });

test('settings keep concise rows and appearance at the first navigation level', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await navigateToWorkspacePage(page, '设置');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(dialog.locator('.settings-hub-nav .ui-icon')).toHaveCount(0);
  await dialog.getByRole('button', { name: '外观', exact: true }).click();
  await expect(dialog.getByText('主题不改变布局、字号或图像颜色。', { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('radiogroup', { name: '主题', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: '主题说明', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('radio', { name: '深色', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '常规', exact: true }).click();
  const section = dialog.getByRole('region', { name: '模型图片', exact: true });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('spinbutton', { name: '模型图片压缩阈值（MB）', exact: true })).toBeVisible();
  await expect(section.getByRole('heading')).toHaveCount(0);
  await expect(section.getByText('设置发送给模型前触发图片压缩的文件大小，默认 20 MB。', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/formelier-settings-general-light.png', animations: 'disabled' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: '/tmp/formelier-settings-general-dark.png', animations: 'disabled' });
});

test('model editor retains Windows keyboard focus and scroll position while replacing drafts', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { conversationConnected: true, imageConnected: true });
  await page.evaluate(() => {
    window.designhub!.saveProviderConfig = async (input) => { localStorage.setItem('test.updated-config', JSON.stringify(input.config)); return true; };
    window.designhub!.storeCredential = async () => true;
  });
  await navigateToWorkspacePage(page, '设置');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('region', { name: 'OpenAI 兼容接口 · 视觉分析模型', exact: true }).getByRole('button', { name: '编辑', exact: true }).click();
  const editor = dialog.getByRole('region', { name: '编辑模型配置', exact: true });
  for (const [label, value] of [['API 地址', 'https://changed.example.test/v1'], ['API 密钥', 'replacement-key']]) {
    const field = editor.getByLabel(label, { exact: true });
    await field.click();
    await field.press('ControlOrMeta+A');
    await field.press('Backspace');
    await expect(field).toBeFocused();
    await field.pressSequentially(value);
    await expect(field).toHaveValue(value);
    await expect(field).toBeFocused();
  }
  const model = editor.getByRole('combobox', { name: '输入模型 ID', exact: true });
  await model.fill('vision-new');
  await model.press('Enter');
  const vision = editor.getByRole('radio', { name: /vision-new/ });
  await vision.check();
  await expect(vision).toBeChecked();
  const scroll = await dialog.locator('.settings-hub-body').evaluate(element => element.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await vision.press('Tab');
  expect(await dialog.locator('.settings-hub-body').evaluate(element => element.scrollTop)).toBeGreaterThanOrEqual(scroll);
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('test.updated-config')!));
  expect(saved.conversation.baseUrl).toBe('https://changed.example.test/v1');
  expect(saved.conversation.models['vision-analysis']).toBe('vision-new');
  expect(saved.image.models['image-generation']).toBeTruthy();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
