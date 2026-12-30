import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('OneLoop sidebar keeps project actions reachable and adapts its material to the theme', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem('designhub.ui.theme', 'light'));
  await gotoTestWorkspace(page, null, { projectCount: 3 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await expect(page.locator('.window-bar')).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: '项目列表' })).toHaveCount(0);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.y)).toBe(0);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
  await sidebar.getByRole('group', { name: '主导航' }).getByRole('button', { name: '项目', exact: true }).click();
  await expect(page.getByRole('button', { name: '导入项目', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '新建空白项目', exact: true })).toBeEnabled();
  await expect(sidebar.locator('.studio-sidebar__project')).toHaveCount(3);
  await expect(sidebar.locator('.studio-sidebar__project').first().locator('img')).toHaveCount(1);
  await page.getByRole('button', { name: '新建空白项目', exact: true }).click();
  const creation = page.getByRole('dialog', { name: '新建项目', exact: true });
  await expect(creation).toBeVisible();
  await expect(page.getByTestId('drawer-backdrop')).toHaveCSS('z-index', '0');
  await page.keyboard.press('Escape');
  await expect(creation).toHaveCount(0);
  await sidebar.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.screenshot({ path: '/tmp/designhub-oneloop-home-light.png' });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await expect.poll(() => page.locator('.studio-main').evaluate((element) => getComputedStyle(element).backgroundColor)).toBe('rgb(21, 21, 23)');
  await expect(sidebar.locator('.studio-sidebar__item.is-active')).toHaveCSS('background-color', 'rgb(67, 69, 74)');
  await page.screenshot({ path: '/tmp/designhub-oneloop-home-dark.png' });
  await sidebar.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  await expect(sidebar.getByRole('button', { name: '新建空白项目', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '项目操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '重命名项目', exact: true }).click();
  const rename = page.getByRole('dialog', { name: '重命名项目', exact: true });
  await expect(rename).toHaveCSS('border-radius', '6px');
  await expect(rename).toHaveCSS('opacity', '1');
  await page.screenshot({ path: '/tmp/designhub-oneloop-rename-dark.png' });
  await page.keyboard.press('Escape');
  await expect(rename).toHaveCount(0);
  await sidebar.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await sidebar.getByRole('button', { name: '图像工具', exact: true }).click();
  await page.getByRole('combobox', { name: '批量工具', exact: true }).click();
  await page.getByRole('option', { name: '尺寸转换', exact: true }).click();
  await expect(page.getByRole('heading', { name: '尺寸转换', exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: '打开用户菜单', exact: true }).click();
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['模型任务', '废纸篓与备份', '导入项目包', '设置', '检查并修复']);
  await page.screenshot({ path: '/tmp/designhub-user-menu-deduplicated.png', animations: 'disabled' });
});

test('the project directory scrolls its cards while its controls stay fixed', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { projectCount: 40 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await sidebar.getByRole('button', { name: '项目', exact: true }).click();

  const directory = page.locator('.project-directory');
  const filters = directory.getByRole('group', { name: '项目视图' });
  const search = directory.getByRole('searchbox', { name: '搜索项目' });
  const controls = [directory.locator('header'), filters, search];
  const cards = directory.locator('.studio-home-project-row');
  await expect(cards).toHaveCount(40);

  for (const view of ['全部项目', '按分类']) {
    await filters.getByRole('button', { name: view }).click();
    await expect(cards.first()).toBeInViewport({ ratio: 1 });
    await expect(cards.last()).not.toBeInViewport();
    const positions = await Promise.all(controls.map((control) => control.boundingBox()));
    const [, filterBox, searchBox] = positions;
    expect(filterBox!.x).toBeGreaterThan(searchBox!.x + searchBox!.width);
    expect(searchBox!.y + searchBox!.height / 2).toBeCloseTo(filterBox!.y + filterBox!.height / 2);

    await cards.first().hover();
    await page.mouse.wheel(0, 5000);
    await expect(cards.last()).toBeInViewport({ ratio: 1 });
    await expect(cards.first()).not.toBeInViewport();
    expect(await Promise.all(controls.map((control) => control.boundingBox()))).toEqual(positions);
  }
});

test('OneLoop dialogs keep fixed headings, scrollable content, and keyboard dismissal in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((next) => { document.documentElement.dataset.theme = next; }, theme);
    await page.getByRole('button', { name: '打开用户菜单', exact: true }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '设置', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('border-radius', '12px');
    await expect(dialog).toHaveCSS('opacity', '1');
    await expect(dialog).toHaveCSS('background-color', theme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(44, 44, 46)');
    const backdrop = await dialog.evaluate((element) => { const style = getComputedStyle(element, '::backdrop'); return { background: style.backgroundColor, blur: style.backdropFilter }; });
    expect(backdrop).toEqual({ background: 'rgba(0, 0, 0, 0.24)', blur: 'blur(8px)' });
    const bounds = (await dialog.boundingBox())!;
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: `/tmp/designhub-oneloop-dialog-${theme}.png` });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  }
});

test('OneLoop shared controls follow the system theme as well as an explicit theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await gotoTestWorkspace(page);
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  const colors = () => page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.background = 'var(--surface-container-low)';
    document.body.append(probe);
    const background = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return { background, primary: style.getPropertyValue('--primary').trim() };
  });
  await expect.poll(async () => (await colors()).background).toBe('rgb(249, 250, 251)');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await colors()).background).toBe('rgb(27, 27, 28)');
});
