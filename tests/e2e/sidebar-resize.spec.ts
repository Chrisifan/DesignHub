import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('home sidebar opens and closes without a gap or shifting the composer', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(() => {
    localStorage.setItem('designhub.sidebar.width', '213');
    localStorage.setItem('designhub.sidebar.collapsed', 'true');
    localStorage.setItem('designhub.ui.theme', 'dark');
  });
  await gotoTestWorkspace(page, null, { projectCount: 40 });
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await page.locator('.studio-home').evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  const home = page.locator('.studio-home');
  const composer = home.locator('.home-conversation-composer');
  const expectSidebarFlush = async (width: number) => {
    await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(width);
    expect((await home.boundingBox())!.x).toBe(width);
  };
  await expectSidebarFlush(56);
  const collapsedComposer = await composer.boundingBox();
  const expansion = await sidebar.evaluate(async (element) => {
    const material = () => {
      const style = getComputedStyle(element, '::before');
      return [style.visibility, style.background, style.backdropFilter];
    };
    const coverBounds = () => {
      const { x, y, width, height } = element.querySelector('.studio-sidebar__cover')!.getBoundingClientRect();
      return [x, y, width, height].map(Math.round);
    };
    const before = material();
    element.querySelector<HTMLButtonElement>('button[aria-label="展开侧栏"]')!.click();
    await new Promise(requestAnimationFrame);
    const during = material();
    const expandedCover = coverBounds();
    await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { before, during, expandedCover, settledCover: coverBounds() };
  });
  expect(expansion.during).toEqual(expansion.before);
  expect(expansion.expandedCover).toEqual(expansion.settledCover);
  await expectSidebarFlush(213);
  expect(await composer.boundingBox()).toEqual(collapsedComposer);

  const samples = await sidebar.evaluate(async (element) => {
    const main = element.parentElement!.querySelector('.studio-main')!;
    const cover = element.querySelector('.studio-sidebar__cover')!;
    const composer = main.querySelector('.home-conversation-composer')!;
    const geometry = () => {
      const { x, y, width, height } = composer.getBoundingClientRect();
      return { sidebarWidth: element.clientWidth, coverLeft: cover.getBoundingClientRect().left, workspace: [x, y, width, height] };
    };
    const positions = [geometry()];
    const edges = new Set<string>();
    const materials = new Set<string>();
    element.querySelector<HTMLButtonElement>('button[aria-label="收起侧栏"]')!.click();
    await new Promise<void>((resolve) => {
      const start = performance.now();
      const sample = (time: number) => {
        positions.push(geometry());
        const material = getComputedStyle(element, '::before');
        if (element.hasAttribute('data-sidebar-animating')) edges.add(material.transform);
        materials.add(JSON.stringify([material.visibility, material.background, material.backdropFilter]));
        if (time - start < 250) requestAnimationFrame(sample);
        else resolve();
      };
      requestAnimationFrame(sample);
    });
    return { positions, edges: [...edges], materials: [...materials] };
  });
  expect(samples.edges.length).toBeGreaterThan(2);
  expect(samples.materials).toEqual([JSON.stringify(expansion.before)]);
  expect(samples.positions.at(-1)?.sidebarWidth).toBe(56);
  expect(new Set(samples.positions.map((sample) => sample.coverLeft)).size).toBe(2);
  expect(new Set(samples.positions.map((sample) => sample.workspace.join(','))).size).toBe(1);
  await expectSidebarFlush(56);
});

test('expanding the sidebar narrows the project workspace while keeping the conversation width', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.addInitScript(() => localStorage.setItem('designhub.chat.width', '560'));
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  const canvas = page.getByTestId('project-canvas-stage').locator('canvas').first();
  await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(56);
  await expect(canvas).toBeVisible();

  const stage = page.getByTestId('project-canvas-stage');
  await stage.evaluate((element) => Promise.all(element.closest('.studio-view-shell')!.getAnimations().map((animation) => animation.finished)));
  const pane = page.getByRole('region', { name: '项目对话', exact: true });
  const divider = page.getByRole('separator', { name: '调整对话宽度' });
  const expectPaneNextToSidebar = async () => {
    await expect.poll(async () => {
      const sidebarBox = (await sidebar.boundingBox())!;
      return (await pane.boundingBox())!.x - sidebarBox.x - sidebarBox.width;
    }).toBe(8);
  };
  await expectPaneNextToSidebar();
  const initialStage = (await stage.boundingBox())!;
  const initialPaneWidth = (await pane.boundingBox())!.width;
  const initialDividerWidth = (await divider.getAttribute('aria-valuenow'))!;
  for (const { label, sidebarWidth } of [{ label: '展开侧栏', sidebarWidth: 232 }, { label: '收起侧栏', sidebarWidth: 56 }]) {
    const { animated, chatLeft } = await canvas.evaluate(async (element, label) => {
      document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await new Promise(requestAnimationFrame);
      const frame = element.closest('.studio-frame')!;
      const sidebar = frame.querySelector('.studio-sidebar')!;
      const chatLeft = frame.querySelector('.project-chat-pane')!.getBoundingClientRect().left;
      const animations = sidebar.getAnimations({ subtree: true }).filter(({ effect }) =>
        effect instanceof KeyframeEffect && effect.pseudoElement === '::before');
      const animated = animations.some(({ effect }) => effect instanceof KeyframeEffect &&
        new Set(effect.getKeyframes().map((frame) => frame.transform)).size > 1);
      await Promise.all(animations.map((animation) => animation.finished));
      return { animated, chatLeft };
    }, label);
    expect(animated).toBe(true);
    expect(chatLeft).toBe(sidebarWidth + 8);
    await expect.poll(async () => (await sidebar.boundingBox())?.width).toBe(sidebarWidth);
    await expectPaneNextToSidebar();
    await expect.poll(async () => (await pane.boundingBox())!.width).toBeCloseTo(initialPaneWidth);
    await expect(divider).toHaveAttribute('aria-valuenow', initialDividerWidth);
    const offset = sidebarWidth - 56;
    await expect.poll(async () => (await stage.boundingBox())!.x).toBeCloseTo(initialStage.x + offset);
    await expect.poll(async () => (await stage.boundingBox())!.width).toBeCloseTo(initialStage.width - offset);
  }
  expect(await page.evaluate(() => localStorage.getItem('designhub.chat.width'))).toBe('560');
});

test('project sidebar drag stays continuous and keeps the canvas covered', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 900 });
  await gotoTestWorkspace(page);
  const sidebar = page.getByRole('navigation', { name: '项目导航' });
  await sidebar.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await sidebar.getByRole('button', { name: '展开侧栏', exact: true }).click();
  await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');

  const stage = page.getByTestId('project-canvas-stage');
  const canvas = stage.locator('canvas').first();
  await expect(canvas).toBeVisible();
  const initialWidth = await canvas.evaluate((element: HTMLCanvasElement) => element.width);
  const handle = sidebar.getByRole('separator', { name: '调整侧栏宽度' });
  const bounds = (await handle.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (const delta of [24, 48, 72]) {
    await page.mouse.move(x + delta, y);
    expect(Math.round((await sidebar.boundingBox())!.width)).toBe(232 + delta);
    await stage.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(canvas).toHaveJSProperty('width', initialWidth);
  }
  await page.mouse.up();
  await expect(canvas).toHaveJSProperty('width', initialWidth - 72);
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(304);

  const nextHandle = (await handle.boundingBox())!;
  const nextX = nextHandle.x + nextHandle.width / 2;
  await page.mouse.move(nextX, y);
  await page.mouse.down();
  await page.mouse.move(nextX - 104, y);
  const previousLeft = (await stage.boundingBox())!.x;
  await page.mouse.move(nextX - 105, y);
  await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
  expect(Math.abs((await stage.boundingBox())!.x - previousLeft)).toBeLessThan(3);

  await page.mouse.move(nextX - 200, y);
  await expect.poll(async () => {
    const pane = (await stage.boundingBox())!;
    const buffer = (await canvas.boundingBox())!;
    return buffer.x + buffer.width - pane.x - pane.width;
  }).toBeGreaterThanOrEqual(-1);
  await page.mouse.up();
  await expect(page.locator('.studio-frame')).not.toHaveAttribute('data-sidebar-resizing');
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
  await expect.poll(async () => (await stage.boundingBox())!.x).toBeLessThan(previousLeft);
  await expect.poll(async () => await canvas.evaluate((element: HTMLCanvasElement) => element.width) - (await stage.boundingBox())!.width).toBeCloseTo(0, 0);
});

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
  await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(360);
  await expect(sidebar).not.toHaveAttribute('data-sidebar-animating');
});
