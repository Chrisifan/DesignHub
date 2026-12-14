import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('opens application settings as a modal over the current project and restores the launcher on close', async ({ page }) => {
  await gotoTestWorkspace(page);
  const project = page.getByRole('button', { name: '打开项目 春间市集', exact: true });
  await project.click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  const launcher = page.getByRole('button', { name: '打开用户菜单', exact: true });
  await launcher.click();
  await page.getByRole('menuitem', { name: '设置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '外观', exact: true }).click();
  await expect(dialog.getByRole('radio', { name: '跟随系统', exact: true })).toBeVisible();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(launcher).toBeFocused();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
});
