import { expect, test } from 'playwright/test';
import { writeFile } from 'node:fs/promises';
import { toDataURL } from 'qrcode';
import { gotoTestWorkspace, navigateToWorkspacePage } from './test-workspace';

test('Feishu setup is reachable in Settings and supports QR, pairing, reconnect and connection removal', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await gotoTestWorkspace(page);
  const qr = await toDataURL('https://open.feishu.cn/page/launcher?user_code=TEST-ONLY', { width: 320 });
  await page.evaluate(({ qr }) => {
    const api = window.designhub;
    if (!api) throw new Error('Test desktop bridge missing');
    let status: import('../../src/platform/feishu-contracts').FeishuConnectionStatus = { state: 'disconnected', enabled: false, bound: false };
    let listener: ((value: typeof status) => void) | undefined;
    api.getFeishuStatus = async () => status;
    api.onFeishuStatusChanged = (callback) => { listener = callback; return () => { listener = undefined; }; };
    api.startFeishuRegistration = async () => { status = { state: 'registering', enabled: false, bound: false }; return status; };
    window.addEventListener('feishu-test-timeout', () => { status = { state: 'error', enabled: false, bound: false, errorCode: 'FEISHU_REGISTRATION_TIMEOUT' }; listener?.(status); });
    window.addEventListener('feishu-test-qr', () => { status = { ...status, state: 'registering', registrationUrl: 'https://open.feishu.cn/page/launcher?user_code=TEST-ONLY', qrDataUrl: qr }; listener?.(status); });
    api.openFeishuRegistration = async () => true;
    api.disconnectFeishu = async () => { status = { state: 'disconnected', appId: status.appId, bound: status.bound, enabled: false }; return status; };
    api.connectFeishu = async () => { status = { state: 'connected', appId: 'cli_test', bound: true, enabled: true }; return status; };
    api.forgetFeishu = async () => { status = { state: 'disconnected', bound: false, enabled: false }; return true; };
    window.addEventListener('feishu-test-pair', () => { status = { state: 'connected', enabled: true, appId: 'cli_test', bound: false, pairingCode: 'abcdef123456abcdef123456' }; listener?.(status); });
  }, { qr });
  await navigateToWorkspacePage(page, '设置');
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('button', { name: '飞书连接', exact: true }).click();
  const section = dialog.getByRole('region', { name: '飞书连接', exact: true });
  await section.getByRole('button', { name: '设置飞书', exact: true }).click();
  await expect(section.getByText('正在准备飞书授权。', { exact: true })).toBeVisible();
  await expect(section.getByText(/电脑联网且不休眠/)).toHaveCount(0);
  const stage = section.getByTestId('feishu-connection-stage');
  const spinnerBox = (await stage.locator('.feishu-connection__pending').boundingBox())!;
  const textBox = (await stage.getByRole('status').boundingBox())!;
  const stageBox = (await stage.boundingBox())!;
  const sectionBox = (await section.boundingBox())!;
  expect(Math.abs(stageBox.width - sectionBox.width)).toBeLessThan(2);
  expect(Math.abs(spinnerBox.x + spinnerBox.width / 2 - stageBox.x - stageBox.width / 2)).toBeLessThan(2);
  expect(Math.abs(textBox.x + textBox.width / 2 - stageBox.x - stageBox.width / 2)).toBeLessThan(2);
  expect(Math.abs((spinnerBox.y + textBox.y + textBox.height) / 2 - stageBox.y - stageBox.height / 2)).toBeLessThan(2);
  await page.evaluate(() => { window.dispatchEvent(new Event('feishu-test-timeout')); });
  await expect(stage.getByRole('alert')).toContainText('获取二维码超时');
  await expect(stage.locator('.feishu-connection__pending')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/formelier-feishu-timeout.png', animations: 'disabled' });
  await section.getByRole('button', { name: '重试', exact: true }).click();
  await expect(section.getByText('正在准备飞书授权。', { exact: true })).toBeVisible();

  const cancel = section.getByRole('button', { name: '取消设置', exact: true });
  const buttonStates = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: '/tmp/designhub-feishu-preparing-' + theme + '.png', animations: 'disabled' });
    const normal = await cancel.evaluate((element) => {
      const style = getComputedStyle(element); const box = element.getBoundingClientRect();
      const footer = element.closest('footer')!.getBoundingClientRect();
      return { background: style.backgroundColor, border: style.borderColor, borderWidth: style.borderWidth, width: box.width, height: box.height, rightGap: footer.right - box.right };
    });
    await cancel.hover();
    await page.screenshot({ path: '/tmp/designhub-feishu-cancel-hover-' + theme + '.png', animations: 'disabled' });
    const hover = await cancel.evaluate((element) => ({ background: getComputedStyle(element).backgroundColor, border: getComputedStyle(element).borderColor }));
    await cancel.focus();
    const focus = await cancel.evaluate((element) => ({ outline: getComputedStyle(element).outlineStyle, width: getComputedStyle(element).outlineWidth }));
    buttonStates.push({ theme, normal, hover, focus });
    await cancel.evaluate((element) => element.blur());
    await page.mouse.move(0, 0);
  }
  await writeFile(testInfo.outputPath('feishu-button-states.json'), JSON.stringify(buttonStates, null, 2));
  await page.evaluate(() => { window.dispatchEvent(new Event('feishu-test-qr')); });
  await expect(section.getByRole('img', { name: '飞书连接二维码' })).toBeVisible();
  await expect(section.getByRole('button', { name: '在浏览器中打开' })).toBeVisible();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await page.screenshot({ path: '/tmp/designhub-feishu-' + theme + '.png', animations: 'disabled' });
  }
  await page.setViewportSize({ width: 600, height: 650 });
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/designhub-feishu-narrow.png', animations: 'disabled' });
  await page.evaluate(() => { window.dispatchEvent(new Event('feishu-test-pair')); });
  await expect(section.getByText('绑定 abcdef123456abcdef123456', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: '断开连接', exact: true }).click();
  await section.getByRole('button', { name: '重新连接', exact: true }).click();
  await expect(section.getByText('已连接 · 已绑定', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: '移除连接', exact: true }).click();
  await section.getByRole('button', { name: '移除飞书连接', exact: true }).click();
  await expect(section.getByRole('button', { name: '设置飞书', exact: true })).toBeVisible();
});
