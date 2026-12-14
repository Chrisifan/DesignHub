import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

for (const platform of ['Macintosh', 'Windows']) {
  test(`${platform} sidebar keeps one elastic handle through collapse, expansion and persistence`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript((value) => Object.defineProperty(navigator, 'userAgent', { value: `${value} DesignHub UI test`, configurable: true }), platform);
    await gotoTestWorkspace(page);
    const sidebar = page.getByRole('navigation', { name: '项目导航' });
    const handle = sidebar.getByRole('separator', { name: '调整侧栏宽度' });
    const frame = page.locator('.studio-frame');
    const width = async () => Math.round((await sidebar.boundingBox())!.width);
    await expect.poll(width).toBe(232);
    const bounds = (await handle.boundingBox())!;
    const y = bounds.y + bounds.height / 2;
    const x = bounds.x + bounds.width / 2;
    await page.mouse.move(x, y);
    await expect.poll(() => handle.locator('svg').getAttribute('opacity')).toBe('1');
    await page.screenshot({ path: `/tmp/designhub-sidebar-elastic-${platform}-hover.png` });
    await page.mouse.down();
    await page.mouse.move(x + 68, y);
    // Layout follows the pointer immediately; CSS easing must not trail the drag.
    expect(await width()).toBe(300);
    await expect(frame).toHaveCSS('transition-duration', '0s');
    await page.mouse.move(x - 32, y);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.mouse.move(x - 33, y);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(await width()).toBe(56);
    await expect(handle).toHaveAttribute('data-dragging');
    await page.mouse.move(x + 111, y);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await page.mouse.move(x + 112, y);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect(handle).toHaveAttribute('aria-valuenow', '344');
    await page.mouse.move(x + 88, y);
    await page.mouse.up();
    await expect.poll(width).toBe(320);
    await expect(frame).not.toHaveAttribute('data-sidebar-resizing');
    expect(await page.evaluate(() => localStorage.getItem('designhub.sidebar.width'))).toBe('320');
    await page.reload();
    await expect.poll(width).toBe(320);

    // Collapse from the saved width; a short pull remains compact after release.
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    await expect.poll(width).toBe(56);
    const compact = (await handle.boundingBox())!;
    const compactX = compact.x + compact.width / 2;
    await page.mouse.move(compactX, y);
    await page.mouse.down();
    await page.mouse.move(compactX + 260, y);
    await page.screenshot({ path: `/tmp/designhub-sidebar-elastic-${platform}-pull.png` });
    await page.mouse.up();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect(frame).not.toHaveAttribute('data-sidebar-resizing');
    await expect(handle).not.toHaveCSS('transform', /matrix\(1, 0, 0, 1, (?!0)[^,]+,/);
    const regrab = (await handle.boundingBox())!;
    const regrabX = regrab.x + regrab.width / 2;
    await page.mouse.move(regrabX, y);
    await page.mouse.down();
    await page.mouse.move(regrabX + 288, y);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.mouse.move(regrabX + 240, y);
    await page.mouse.up();
    await expect.poll(width).toBe(296);
    await expect(frame).not.toHaveAttribute('data-sidebar-resizing');
    await page.reload();
    await expect.poll(width).toBe(296);
    await page.getByRole('button', { name: '收起侧栏', exact: true }).click();
    await expect.poll(width).toBe(56);
    await page.getByRole('button', { name: '展开侧栏', exact: true }).click();
    await expect.poll(width).toBe(296);

    // Project mode uses the same handle but keeps its collapse preference separate.
    await sidebar.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
    await expect.poll(width).toBe(56);
    const project = (await handle.boundingBox())!;
    await page.mouse.move(project.x + project.width / 2, project.y + project.height / 2);
    await page.mouse.down();
    await page.mouse.move(project.x + project.width / 2 + 294, project.y + project.height / 2);
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await page.mouse.up();
    await expect.poll(width).toBe(350);
    await page.screenshot({ path: `/tmp/designhub-sidebar-elastic-${platform}-project.png` });
  });
}

test('sidebar cancels an auto-collapse and supports keyboard and reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoTestWorkspace(page);
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const handle = sidebar.getByRole('separator', { name: '调整侧栏宽度' });
  const bounds = (await handle.boundingBox())!;
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 42, y);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await expect(handle).toHaveAttribute('aria-valuenow', '232');
  expect(await page.evaluate(() => localStorage.getItem('designhub.sidebar.collapsed'))).toBe('false');
  await handle.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowLeft');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
  await page.keyboard.press('End');
  await expect(handle).toHaveAttribute('aria-valuenow', '360');
  expect(Math.round((await sidebar.boundingBox())!.width)).toBe(360);
});
