import { expect, test } from 'playwright/test';
import sharp from 'sharp';
import { gotoTestWorkspace } from './test-workspace';

test('macOS home titlebar joins the sidebar and page in both states', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh DesignHub UI test', configurable: true });
    localStorage.setItem('designhub.ui.theme', 'dark');
  });
  await gotoTestWorkspace(page);
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  const screenshot = await page.screenshot({ scale: 'css', clip: { x: 120, y: 46, width: 1, height: 5 } });
  const { data, info } = await sharp(screenshot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const channelChanges = data.subarray(0, 3).map((channel, i) => Math.abs(channel - data[4 * info.channels + i]));
  expect(Math.max(...channelChanges)).toBeLessThanOrEqual(3);

  await sidebar.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');
  const titlebar = await page.screenshot({ scale: 'css', clip: { x: 28, y: 5, width: 53, height: 1 } });
  const { data: titlebarPixels, info: titlebarInfo } = await sharp(titlebar).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pageOffset = (titlebarInfo.width - 1) * titlebarInfo.channels;
  expect([...titlebarPixels.subarray(0, 3)]).toEqual([...titlebarPixels.subarray(pageOffset, pageOffset + 3)]);

  // Sample the handoff itself: both endpoints can look right while the window backing flashes through.
  const sampleTitlebar = async () => {
    const pixel = await page.screenshot({ scale: 'css', clip: { x: 28, y: 5, width: 1, height: 1 } });
    return [...await sharp(pixel).removeAlpha().raw().toBuffer()];
  };
  const compact = await sampleTitlebar();
  await sidebar.evaluate(async (element) => {
    element.querySelector<HTMLButtonElement>('button[aria-label="展开侧栏"]')!.click();
    await new Promise(requestAnimationFrame);
    const animations = element.parentElement!.getAnimations({ subtree: true });
    for (const animation of animations) {
      animation.pause();
      animation.currentTime = 100;
    }
  });
  const midway = await sampleTitlebar();
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) if (animation.playState === 'paused') animation.play();
  });
  await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');
  const expanded = await sampleTitlebar();
  expect(midway).toHaveLength(3);
  midway.forEach((value, channel) => {
    expect(value).toBeGreaterThanOrEqual(Math.min(compact[channel], expanded[channel]) - 3);
  });
});

for (const theme of ['dark', 'light'] as const) {
  test(`collapsed macOS surfaces join cleanly in ${theme} theme`, async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh DesignHub UI test', configurable: true }));
    await gotoTestWorkspace(page);
    await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    const sidebar = page.getByRole('navigation', { name: '项目导航' });
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
    await page.mouse.move(900, 600);
    const pane = page.getByRole('region', { name: '项目对话', exact: true });
    const bounds = (await pane.boundingBox())!;
    const screenshot = await page.screenshot({ animations: 'disabled', path: `/tmp/designhub-sidebar-${theme}-project.png` });
    const { data, info } = await sharp(screenshot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => [...data.subarray((Math.floor(y) * info.width + Math.floor(x)) * info.channels, (Math.floor(y) * info.width + Math.floor(x)) * info.channels + 3)];
    // Sample actual rendered pixels: the traffic-light strip must match the titlebar.
    expect(pixel(28, 5)).toEqual(pixel(80, 5));
    // A pane flush with the rail must not expose wedges of the titlebar underlay.
    expect(pixel(bounds.x + 1, bounds.y + 1)).toEqual(pixel(bounds.x + 16, bounds.y + 1));
    const corner = pixel(bounds.x + 1, bounds.y + bounds.height - 2);
    const edge = pixel(bounds.x + 16, bounds.y + bounds.height - 2);
    // The light composer casts a soft shadow near the bottom of the pane.
    expect(Math.max(...corner.map((channel, index) => Math.abs(channel - edge[index])))).toBeLessThanOrEqual(3);
    await expect(pane).toHaveCSS('border-bottom-left-radius', '0px');
    await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
    await expect(pane).toHaveCSS('border-top-left-radius', '8px');
    await sidebar.getByRole('group', { name: '主导航' }).getByRole('button', { name: '首页', exact: true }).click();
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
    await expect(page.locator('.studio-body')).toHaveCSS('border-top-left-radius', '0px');
    const home = await sharp(await page.screenshot({ animations: 'disabled', path: `/tmp/designhub-sidebar-${theme}-home.png` })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([...home.data.subarray((5 * home.info.width + 28) * home.info.channels, (5 * home.info.width + 28) * home.info.channels + 3)])
      .toEqual([...home.data.subarray((5 * home.info.width + 80) * home.info.channels, (5 * home.info.width + 80) * home.info.channels + 3)]);
  });
}

test('sidebar follows the reference groups, compact project rows and navigation controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { projectCount: 3 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
  const links = sidebar.getByRole('group', { name: '主导航' });
  await expect(links.getByRole('button')).toHaveText(['首页', '项目', '素材库', '设计师', '图像工具']);
  await expect(sidebar.locator('.studio-sidebar__project-copy small')).toHaveCount(0);
  await expect(sidebar.locator('.studio-sidebar__actions')).toHaveCount(0);
  await sidebar.getByRole('button', { name: '快速访问', exact: true }).click();
  await expect(sidebar.getByRole('button', { name: '打开项目 春间市集', exact: true })).toHaveCount(0);
  await sidebar.getByRole('button', { name: '快速访问', exact: true }).click();
  await links.getByRole('button', { name: '项目', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '项目列表' })).toBeVisible();
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await page.getByRole('button', { name: '后退', exact: true }).click();
  await expect(page.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeVisible();
  await page.getByRole('button', { name: '前进', exact: true }).click();
  await expect(page.getByRole('complementary', { name: '项目列表' })).toBeVisible();
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await sidebar.getByRole('button', { name: '搜索', exact: true }).click();
  const search = page.getByRole('dialog', { name: '搜索', exact: true });
  await expect(search.getByRole('searchbox')).toBeFocused();
  await search.getByRole('searchbox').fill('春间');
  await search.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
  await page.mouse.move(900, 700);
  await page.screenshot({ path: '/tmp/designhub-reference-sidebar-expanded.png' });
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  await page.mouse.move(900, 700);
  await page.screenshot({ path: '/tmp/designhub-reference-sidebar-collapsed.png' });
});

test('Windows layout keeps collapse in the brand row and expand below the compact brand', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Windows DesignHub UI test', configurable: true }));
  await gotoTestWorkspace(page);
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const brand = sidebar.locator('.studio-sidebar__head');
  const collapse = page.getByRole('button', { name: '收起侧栏', exact: true });
  const heading = (await brand.boundingBox())!;
  const button = (await collapse.boundingBox())!;
  expect(button.y).toBeGreaterThanOrEqual(heading.y);
  expect(button.y + button.height).toBeLessThanOrEqual(heading.y + heading.height);
  await collapse.click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  const compactBrand = (await brand.boundingBox())!;
  const history = (await sidebar.locator('.studio-sidebar__history').boundingBox())!;
  expect(history.x).toBeGreaterThanOrEqual(56);
  await sidebar.getByRole('button', { name: '返回首页', exact: true }).click();
  const expand = (await page.getByRole('button', { name: '展开侧栏', exact: true }).boundingBox())!;
  expect(expand.y).toBeGreaterThanOrEqual(compactBrand.y + compactBrand.height);
  await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
});

test('long quick access lists scroll without pushing the account out of the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { projectCount: 40 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await sidebar.getByRole('button', { name: '快速访问设置', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '全部', exact: true }).click();
  const list = sidebar.locator('.studio-sidebar__projects');
  const account = sidebar.getByRole('button', { name: '打开用户菜单', exact: true });
  await expect(account).toBeInViewport();
  expect(await list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
  await sidebar.getByRole('button', { name: '打开项目 测试项目 40', exact: true }).scrollIntoViewIfNeeded();
  await expect(account).toBeInViewport();
  await sidebar.getByRole('button', { name: '打开项目 测试项目 40', exact: true }).click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await expect(account).toBeInViewport();
  await account.click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '设置', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: '跟随系统', exact: true })).toBeVisible();
});

test('quick access limits persist and the open project stays reachable beyond the limit', async ({ page }) => {
  await gotoTestWorkspace(page, null, { projectCount: 15 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const projects = sidebar.locator('.studio-sidebar__project');
  await expect(projects).toHaveCount(8);
  await sidebar.getByRole('region', { name: '最近项目' }).hover();
  await sidebar.getByRole('button', { name: '快速访问设置', exact: true }).click();
  await expect(page.getByRole('menuitemradio', { name: '8 个项目', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('menuitemradio', { name: '8 个项目', exact: true })).toBeFocused();
  await page.screenshot({ path: '/tmp/designhub-quick-access-expanded.png' });
  await page.keyboard.press('Escape');
  const settings = sidebar.getByRole('button', { name: '快速访问设置', exact: true });
  await expect(settings).toBeFocused();
  await expect(page.getByRole('menu', { name: '显示项目数量', exact: true })).toHaveCount(0);
  await settings.press('ArrowDown');
  await page.keyboard.press('Home');
  await expect(page.getByRole('menuitemradio', { name: '5 个项目', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(projects).toHaveCount(5);
  await page.reload();
  await expect(projects).toHaveCount(5);
  await sidebar.getByRole('button', { name: '搜索', exact: true }).click();
  const search = page.getByRole('dialog', { name: '搜索', exact: true });
  await search.getByRole('searchbox').fill('测试项目 15');
  await search.getByRole('button', { name: '打开项目 测试项目 15', exact: true }).click();
  await expect(projects).toHaveCount(6);
  await expect(sidebar.getByRole('button', { name: '打开项目 测试项目 15', exact: true })).toHaveAttribute('aria-current', 'page');
  await sidebar.getByRole('button', { name: '快速访问设置', exact: true }).click();
  const menu = page.getByRole('menu', { name: '显示项目数量', exact: true });
  await expect(menu).toBeInViewport();
  const menuBox = (await menu.boundingBox())!;
  expect(menuBox.x).toBeGreaterThanOrEqual(56);
  await page.screenshot({ path: '/tmp/designhub-quick-access-collapsed.png' });
  await page.getByRole('menuitemradio', { name: '12 个项目', exact: true }).click();
  await expect(projects).toHaveCount(13);
  await sidebar.getByRole('button', { name: '快速访问设置', exact: true }).click();
  await page.getByRole('menuitemradio', { name: '全部', exact: true }).click();
  await expect(projects).toHaveCount(15);
});

test('history restores the project context of an earlier asset-library visit', async ({ page }) => {
  await gotoTestWorkspace(page, null, { projectCount: 2 });
  await page.evaluate(() => {
    window.designhub!.listAssets = async (input) => {
      document.body.dataset.assetProject = input?.projectId ?? '';
      return [];
    };
  });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const visitLibrary = async () => {
    if (await sidebar.getAttribute('data-collapsed') === 'true') {
      await sidebar.getByRole('button', { name: '展开侧栏', exact: true }).click();
    }
    await sidebar.getByRole('button', { name: '素材库', exact: true }).click();
  };
  await sidebar.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await visitLibrary();
  await expect(page.locator('body')).toHaveAttribute('data-asset-project', 'project-e2e');
  await sidebar.getByRole('button', { name: '打开项目 测试项目 2', exact: true }).click();
  await visitLibrary();
  const second = await page.locator('body').getAttribute('data-asset-project');
  expect(second).not.toBe('project-e2e');
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await page.getByRole('button', { name: '后退', exact: true }).click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await page.getByRole('button', { name: '后退', exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-asset-project', 'project-e2e');
  await expect(page.locator('.toolbar-page-title')).toHaveText('素材库');
});

test('collapsed macOS project header keeps history and sidebar controls outside window drag regions', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'Macintosh DesignHub UI test', configurable: true }));
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const navigation = page.getByRole('navigation', { name: '项目导航' });
  await expect(navigation).toHaveAttribute('data-collapsed', 'true');
  const toolbar = page.locator('.project-canvas-toolbar--top');
  // Native Electron hit testing considers drag regions even behind a floating control.
  await expect.poll(() => toolbar.evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('no-drag');
  await expect.poll(() => page.locator('.project-canvas-toolbar__title').evaluate((element) => getComputedStyle(element).getPropertyValue('-webkit-app-region'))).toBe('drag');
  const expand = page.getByRole('button', { name: '展开侧栏', exact: true });
  const box = (await expand.boundingBox())!;
  expect(await expand.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return Boolean(hit && element.contains(hit));
  })).toBe(true);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(navigation).toHaveAttribute('data-collapsed', 'false');
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await page.getByRole('button', { name: '后退', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '设计需求' })).toBeVisible();
  await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
  await page.getByRole('button', { name: '前进', exact: true }).click();
  await expect(page.getByRole('region', { name: '设计画布', exact: true })).toBeVisible();
  await expect(navigation).toHaveAttribute('data-collapsed', 'true');
});
