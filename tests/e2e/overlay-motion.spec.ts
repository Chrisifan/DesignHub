import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('menus, native modals and drawers animate both directions and respect reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await gotoTestWorkspace(page);
  await page.evaluate(() => {
    document.addEventListener('transitionrun', (event) => {
      const element = event.target as HTMLElement;
      if (event.propertyName !== 'opacity' || event.pseudoElement || !element.dataset.overlayState) return;
      element.dataset.fade = element.dataset.overlayState;
    });
  });
  const account = page.getByRole('button', { name: '打开用户菜单' });
  await account.click();
  const menu = page.locator('.studio-user-menu__popover');
  await expect(menu).toHaveAttribute('data-fade', 'open');
  await expect(menu).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('data-fade', 'closing');
  await expect(menu).toHaveCount(0);

  const imageCount = page.getByRole('combobox', { name: '默认生成张数' });
  await imageCount.click();
  const select = page.locator('.conversation-dock__count-menu');
  await expect(select).toHaveAttribute('data-fade', 'open');
  await expect(select).toHaveCSS('opacity', '1');
  await imageCount.press('Escape');
  await expect(select).toHaveAttribute('data-fade', 'closing');
  await expect(select).toHaveCount(0);

  await account.click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  const settings = page.locator('dialog.settings-dialog');
  await expect(settings).toHaveAttribute('data-fade', 'open');
  await expect(settings).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveAttribute('data-fade', 'closing');
  await expect(settings).toHaveCount(0);
  await expect(account).toBeFocused();

  await page.getByRole('button', { name: '打开项目 春间市集' }).click();
  const drawer = page.locator('.ui-drawer-root');
  await page.getByRole('button', { name: '新建空白项目' }).click();
  await expect(drawer).toHaveAttribute('data-fade', 'open');
  await expect(drawer).toHaveCSS('opacity', '1');
  await drawer.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(drawer).toHaveAttribute('data-fade', 'closing');
  await expect(drawer).toHaveCount(0);

  const projectActions = page.getByRole('button', { name: '项目操作', exact: true });
  await projectActions.click();
  await page.getByRole('menuitem', { name: '设置分类', exact: true }).click();
  const category = page.locator('.project-category-picker');
  await expect(category).toHaveAttribute('data-fade', 'open');
  await expect(category).toHaveCSS('opacity', '1');
  const categoryHeight = await category.evaluate((element) => element.getBoundingClientRect().height);
  await category.getByRole('textbox').fill('没有匹配的分类');
  expect(await category.evaluate((element) => element.getBoundingClientRect().height)).toBe(categoryHeight);
  await page.keyboard.press('Escape');
  await expect(category).toHaveAttribute('data-fade', 'closing');
  await expect(category).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.project-canvas-menu__popover')).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await account.click();
  await expect(menu).toHaveCSS('transition-property', 'none');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});
