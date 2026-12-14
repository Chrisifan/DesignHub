import { expect, test, type Locator, type Page } from 'playwright/test';
import { gotoTestWorkspace, navigateToWorkspacePage } from './test-workspace';

test.use({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36' });

const expectReadableText = async (locator: Locator, minimumSize = 12) => {
  const metrics = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    let background = style.backgroundColor;
    let parent = element.parentElement;
    while (background === 'rgba(0, 0, 0, 0)' && parent) {
      background = getComputedStyle(parent).backgroundColor;
      parent = parent.parentElement;
    }
    const luminance = (color: string) => {
      const channels = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const ink = luminance(style.color);
    const ground = luminance(background);
    return {
      contrast: (Math.max(ink, ground) + 0.05) / (Math.min(ink, ground) + 0.05),
      size: parseFloat(style.fontSize),
      font: style.fontFamily,
    };
  });
  expect(metrics.contrast).toBeGreaterThanOrEqual(4.5);
  expect(metrics.size).toBeGreaterThanOrEqual(minimumSize);
  expect(metrics.font).toContain('Microsoft YaHei UI');
};

const expectLocalIcons = async (page: Page, scope: Locator) => {
  const sources = await scope.locator('.ui-icon:visible').evaluateAll((icons) =>
    [...new Set(icons.map((icon) => getComputedStyle(icon).maskImage.match(/url\(["']?(.*?)["']?\)/)?.[1]))],
  );
  expect(sources.length).toBeGreaterThan(0);
  for (const source of sources) {
    expect(source).toBeTruthy();
    const response = await page.request.get(source!);
    expect(response.ok(), source).toBe(true);
    expect(response.headers()['content-type'], source).toContain('image/svg+xml');
    expect(await response.text()).toContain('<svg');
  }
};

for (const preference of ['system', 'light', 'dark'] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`onboarding stays readable with ${preference} preference on ${scheme} system`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: 1024, height: 600 },
        deviceScaleFactor: 1.25,
        colorScheme: scheme,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/144.0.0.0 Safari/537.36',
      });
      const page = await context.newPage();
      await page.addInitScript((theme) => {
        localStorage.setItem('designhub.ui.theme', theme);
        const library = { libraryId: 'onboarding-test', name: 'Test', directory: 'C:\\DesignHub', formatVersion: 1, openMode: 'writable' as const };
        (window as typeof window & { designhub?: unknown }).designhub = {
          loadProfile: async () => null,
          getProjectLibraryStatus: async () => ({ state: 'unselected' }),
          chooseProjectLibrary: async () => library,
          saveProfile: async () => ({ formatVersion: 1, displayName: '测试用户', avatarDataUrl: '', onboarding: { profileCompleted: true, modelStepCompleted: false } }),
        };
      }, preference);
      await page.goto('/');
      const heading = page.getByRole('heading', { name: '设置你的资料' });
      await expect(heading).toBeVisible();
      const next = page.getByRole('button', { name: '继续', exact: true });
      await expect(next).toBeDisabled();
      await expectReadableText(next);
      await expectReadableText(heading, 20);
      await expectReadableText(page.locator('.onboarding-step__heading p'));
      await expectReadableText(page.locator('.onboarding-field > span').first());
      await expectLocalIcons(page, page.locator('.onboarding-shell'));
      await page.getByRole('textbox', { name: '昵称' }).fill('测试用户');
      await page.getByRole('button', { name: '选择存储文件夹' }).click();
      await expect(next).toBeEnabled();
      await expectReadableText(next);
      await next.scrollIntoViewIfNeeded();
      const bounds = (await next.boundingBox())!;
      expect(bounds.y).toBeGreaterThanOrEqual(40);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(600);
      await page.screenshot({ path: `/tmp/designhub-readability-profile-${preference}-${scheme}.png` });
      await next.click();
      await expect(page.getByRole('heading', { name: '配置模型连接' })).toBeVisible();
      const finish = page.getByRole('button', { name: '完成并进入首页' });
      await expectReadableText(finish);
      await finish.scrollIntoViewIfNeeded();
      expect((await finish.boundingBox())!.y + (await finish.boundingBox())!.height).toBeLessThanOrEqual(600);
      await page.screenshot({ path: `/tmp/designhub-readability-model-${preference}-${scheme}.png` });
      await context.close();
    });
  }
}

test('settings headings and icons render locally in both themes', async ({ page }) => {
  await gotoTestWorkspace(page);
  await navigateToWorkspacePage(page, '设置');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    const material = await page.locator('.studio-sidebar').evaluate((element) => {
      const style = getComputedStyle(element, '::before');
      return { background: style.backgroundColor, filter: style.backdropFilter };
    });
    expect(material.background).toBe(theme === 'light' ? 'rgb(249, 250, 251)' : 'rgb(27, 27, 28)');
    expect(material.filter).toBe('none');
    await expectReadableText(page.getByRole('heading', { name: '本机操作者' }), 16);
    await expectLocalIcons(page, page.locator('.settings-layout'));
    await page.screenshot({ path: `/tmp/designhub-readability-settings-${theme}.png` });
  }
});
