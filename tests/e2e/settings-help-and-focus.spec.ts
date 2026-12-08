import { expect, test } from 'playwright/test';
import { gotoTestWorkspace, navigateFromUserMenu } from './test-workspace';

test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36' });

test('settings explain options beside their names on hover and keyboard focus', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoTestWorkspace(page);
  await navigateFromUserMenu(page, '设置');
  await expect(page.getByText('更改会自动保存', { exact: true })).toHaveCount(0);
  for (const [title, description] of [
    ['文件导出', '也可以在对话导出时快捷设置'],
    ['外观', '主题不改变布局'],
    ['语言与地区', '日期与数字跟随所选语言'],
  ]) {
    const help = page.getByRole('button', { name: `${title}说明`, exact: true });
    await help.hover();
    await expect(page.getByRole('tooltip')).toContainText(description);
    await page.mouse.move(10, 10);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await help.focus();
    await expect(page.getByRole('tooltip')).toContainText(description);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
  const compressionHelp = page.getByRole('img', { name: '压缩阈值说明', exact: true }).locator('..');
  await compressionHelp.focus();
  await expect(page.getByRole('tooltip')).toContainText('更改会自动保存，用于后续请求');
  await expect(page.getByRole('tooltip')).toBeInViewport();
  await page.screenshot({ path: '/tmp/formelier-settings-help-light.png', animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.getByRole('button', { name: '文件导出说明', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  await page.screenshot({ path: '/tmp/formelier-settings-help-dark.png', animations: 'disabled' });
});

test('configured model fields keep focus while replacing values with Windows keyboard shortcuts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { conversationConnected: true, imageConnected: true });
  await page.evaluate(() => {
    window.designhub!.saveProviderConfig = async (input) => { localStorage.setItem('test.updated-config', JSON.stringify(input.config)); return true; };
    window.designhub!.storeCredential = async () => true;
  });
  await navigateFromUserMenu(page, '模型连接');
  const dialog = page.getByRole('dialog', { name: '连接配置', exact: true });
  const profiles = [
    { name: '对话与视觉', url: '对话服务地址', models: ['对话模型', '视觉模型'] },
    { name: '图片生成与编辑', url: '图片服务地址', models: ['生成模型', '编辑模型'] },
  ];
  for (const profile of profiles) {
    await dialog.getByRole('button', { name: profile.name, exact: true }).click();
    for (const label of [profile.url, ...profile.models, `${profile.name} API 密钥`]) {
      const input = dialog.getByRole('textbox', { name: label, exact: true });
      // Password inputs have no implicit textbox role.
      const field = label.endsWith('API 密钥') ? dialog.getByLabel(label, { exact: true }) : input;
      await field.click();
      await field.press('ControlOrMeta+A');
      await field.press('Backspace');
      await expect(field).toBeFocused();
      const value = label === profile.url ? 'https://changed.example.test/v1' : 'replacement-value';
      await field.pressSequentially(value, { delay: 10 });
      await expect(field).toHaveValue(value);
      await expect(field).toBeFocused();
    }
    await dialog.getByRole('button', { name: '保存密钥', exact: true }).click();
    await dialog.getByRole('button', { name: '保存配置', exact: true }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('test.updated-config'))).toContain('https://changed.example.test/v1');
  }
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('test.updated-config')!));
  expect(saved.conversation.models).toEqual({ conversation: 'replacement-value', 'vision-analysis': 'replacement-value' });
  expect(saved.image.models).toEqual({ 'image-generation': 'replacement-value', 'image-editing': 'replacement-value' });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
