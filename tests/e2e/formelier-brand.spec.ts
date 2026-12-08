import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

for (const theme of ['light', 'dark'] as const) {
  test(`Formelier splash shows only its identity and progress in ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript((value) => {
      localStorage.setItem('designhub.ui.theme', value);
      window.designhub = { loadProfile: () => new Promise(() => {}) } as never;
    }, theme);
    await page.goto('/');
    await expect(page).toHaveTitle('Formelier');
    const splash = page.locator('.startup-splash');
    await expect(splash).toHaveText('Formelier');
    await expect(splash.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    const logo = splash.locator(`.brand-logo__${theme}`);
    await expect(logo).toBeVisible();
    await expect(logo).toHaveJSProperty('naturalWidth', 512);
    await expect(splash.locator(`.brand-logo__${theme === 'light' ? 'dark' : 'light'}`)).toBeHidden();
    await page.screenshot({ path: `/tmp/formelier-splash-${theme}.png`, animations: 'disabled' });
  });
}

test('Formelier sidebar and home follow explicit and system themes', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await expect(page.getByRole('heading', { name: '欢迎使用 Formelier' })).toBeVisible();
  const brand = page.locator('.studio-sidebar__brand');
  await expect(brand).toHaveText('Formelier');
  for (const theme of ['dark', 'light'] as const) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    const logo = brand.locator(`.brand-logo__${theme}`);
    await expect(logo).toBeVisible();
    await expect(logo).toHaveJSProperty('naturalWidth', 512);
    await expect(brand.locator(`.brand-logo__${theme === 'light' ? 'dark' : 'light'}`)).toBeHidden();
    await page.screenshot({ path: `/tmp/formelier-home-${theme}.png`, animations: 'disabled' });
  }
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  await expect(brand.locator('.brand-logo__dark')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(brand.locator('.brand-logo__light')).toBeVisible();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(brand.locator('.brand-logo__light')).toBeVisible();
  await expect(brand).toHaveAttribute('aria-label', '返回首页');
});
