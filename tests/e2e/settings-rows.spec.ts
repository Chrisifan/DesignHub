import { expect, test } from 'playwright/test';
import { gotoTestWorkspace, navigateToWorkspacePage } from './test-workspace';

test('settings align labels and controls in equal rows and keep General concise', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    window.designhub.loadAgentSettings = async () => ({ enabled: true, toolMode: 'native', providerId: 'openai-compatible', context: { maxInputTokens: 16000, modelContextTokens: 20096, reservedOutputTokens: 4096 }, search: { enabled: false, baseUrl: 'https://api.tavily.com' } });
    window.designhub.saveAgentSettings = async (input) => { localStorage.setItem('test.row-settings', JSON.stringify(input)); return true; };
    window.designhub.loadWorkspaceSettings = async () => null;
    window.designhub.saveWorkspaceSettings = async () => true;
    window.designhub.getAppUpdateStatus = async () => ({ state: 'unsupported', currentVersion: '0.1.6' });
    window.designhub.loadExportDirectory = async () => '/Users/designer/Downloads';
    window.designhub.chooseExportDirectory = async () => '/Users/designer/Artwork';
    window.designhub.getFeishuStatus = async () => ({ state: 'disconnected', enabled: false, bound: false });
  });
  await navigateToWorkspacePage(page, '设置');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('button', { name: '对话与搜索', exact: true }).click();
  const protocol = dialog.getByRole('combobox', { name: '模型工具协议', exact: true });
  await expect(protocol).toBeEnabled();
  const label = dialog.getByText('模型工具协议', { exact: true });
  const labelBox = (await label.boundingBox())!;
  const controlBox = (await protocol.boundingBox())!;
  expect(controlBox.x).toBeGreaterThan(labelBox.x + labelBox.width);
  expect(Math.abs(labelBox.y + labelBox.height / 2 - controlBox.y - controlBox.height / 2)).toBeLessThan(2);
  expect(Math.round(controlBox.width)).toBe(200);
  const rowRight = await protocol.locator('xpath=ancestor::label').evaluate((element) => element.getBoundingClientRect().right);
  expect(Math.abs(controlBox.x + controlBox.width - rowRight)).toBeLessThan(1);
  for (const label of ['输入上下文上限', '模型上下文窗口', '预留输出额度']) {
    const box = (await dialog.getByRole('spinbutton', { name: label, exact: true }).boundingBox())!;
    expect(Math.round(box.width)).toBe(200);
    expect(Math.abs(box.x + box.width - rowRight)).toBeLessThan(1);
  }
  const searchToggle = dialog.getByRole('checkbox', { name: '启用联网搜索', exact: true });
  await expect(searchToggle).toHaveCSS('width', '36px');
  await expect(searchToggle).toHaveCSS('height', '22px');
  await searchToggle.check();
  await dialog.getByRole('spinbutton', { name: '输入上下文上限', exact: true }).fill('18000');
  await dialog.getByRole('button', { name: '保存设置', exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test.row-settings') ?? '{}').context?.maxInputTokens)).toBe(18000);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('test.row-settings')!).search.enabled)).toBe(true);

  for (const section of ['对话与搜索', '外观', '常规']) {
    await dialog.getByRole('button', { name: section, exact: true }).click();
    const rows = dialog.locator('.settings-row, .settings-form-rows .ui-field');
    await expect(rows.first()).toBeVisible();
    const heights = await rows.evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().height)));
    expect(heights.every((height) => height === 64)).toBe(true);
    const controls = dialog.locator('.settings-hub-body input:not([type="radio"]):not([type="checkbox"]), .settings-hub-body .ui-select__trigger, .settings-hub-body .ui-button');
    for (const control of await controls.all()) {
      if (await control.isVisible()) {
        const box = (await control.boundingBox())!;
        expect(Math.round(box.height)).toBe(36);
        if (await control.evaluate((element) => element.tagName === 'INPUT')) expect(Math.round(box.width)).toBe(200);
      }
    }
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      await page.screenshot({ path: '/tmp/formelier-settings-rows-' + section + '-' + theme + '.png', animations: 'disabled' });
    }
  }
  await expect(dialog.getByRole('heading', { name: '本机操作者', exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/更新整个客户端/)).toHaveCount(0);
  await expect(dialog.getByText(/画布和对话导出统一使用此目录/)).toHaveCount(0);
  await dialog.getByRole('button', { name: '更改导出目录', exact: true }).click();
  await expect(dialog.getByText('/Users/designer/Artwork', { exact: true })).toBeVisible();
  const compression = dialog.getByRole('spinbutton', { name: '模型图片压缩阈值（MB）', exact: true });
  await compression.fill('24');
  await expect(dialog.getByRole('region', { name: '模型图片', exact: true }).getByRole('status')).toHaveText('已保存');
  await dialog.getByRole('button', { name: '外观', exact: true }).click();
  await dialog.getByRole('radio', { name: '深色', exact: true }).check();
  await expect(dialog.getByRole('radio', { name: '深色', exact: true })).toBeChecked();
  for (const width of [600, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const section of ['外观', '对话与搜索', '常规']) {
      await dialog.getByRole('button', { name: section, exact: true }).click();
      expect(await dialog.locator('.settings-hub-main').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
      const expectedHeight = width <= 480 ? 84 : 64;
      const rowHeights = await dialog.locator('.settings-row, .settings-form-rows .ui-field').evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().height)));
      expect(rowHeights.every((height) => height === expectedHeight)).toBe(true);
      await page.screenshot({ path: '/tmp/formelier-settings-rows-' + section + '-' + width + '.png', animations: 'disabled' });
    }
  }
});
