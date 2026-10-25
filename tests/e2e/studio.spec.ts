import { expect, test } from 'playwright/test';
import { gotoTestWorkspace, navigateFromUserMenu } from './test-workspace';

test('canvas composer keeps the dock beside a compact neural presence', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '春间市集', exact: true }).click();

  const composer = page.locator('.project-canvas-composer');
  const measurements = await composer.evaluate((element) => {
    const bounds = (selector: string) => {
      const rect = element.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    };
    const rect = element.getBoundingClientRect();
    return {
      composer: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      dock: bounds('.conversation-dock'),
      presence: bounds('.project-canvas-analysis-presence'),
      input: bounds('textarea'),
    };
  });
  expect(measurements.composer.width).toBeLessThanOrEqual(620);
  expect(measurements.composer.height).toBeLessThanOrEqual(150);
  expect(measurements.presence.x + measurements.presence.width).toBeLessThanOrEqual(measurements.dock.x + 1);
  expect(Math.abs(
    measurements.presence.y + measurements.presence.height / 2 - measurements.dock.y - measurements.dock.height / 2,
  )).toBeLessThanOrEqual(1);
  expect(measurements.input.width).toBeGreaterThan(300);
});

test('canvas composer keeps ratio and designer menus visible above the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '春间市集', exact: true }).click();

  const ratio = page.getByRole('combobox', { name: '设计稿比例' });
  await ratio.click();
  const ratioMenu = page.locator('.ui-select__menu--portal.is-open');
  await expect(ratioMenu).toBeVisible();
  expect((await ratioMenu.boundingBox())?.y ?? 0).toBeGreaterThan(0);
  expect((await ratioMenu.boundingBox())?.y ?? 0).toBeLessThan(await ratio.boundingBox().then((box) => box?.y ?? 0));
  await page.getByRole('option', { name: '原图' }).click();

  const designer = page.getByRole('combobox', { name: '设计师' });
  await designer.click();
  const designerMenu = page.locator('.ui-select__menu--portal.is-open');
  await expect(designerMenu).toBeVisible();
  const designerMenuBox = await designerMenu.boundingBox();
  expect(designerMenuBox?.y ?? 0).toBeLessThan(await designer.boundingBox().then((box) => box?.y ?? 0));
  expect(designerMenuBox?.width).toBe(174);
  expect(designerMenuBox?.height ?? 999).toBeLessThan(150);
  for (const avatar of await designerMenu.locator('.persona-artwork--avatar, .conversation-dock__designer-placeholder').all()) {
    expect((await avatar.boundingBox())?.width).toBe(20);
    expect((await avatar.boundingBox())?.height).toBe(20);
  }
  await designerMenu.getByRole('option', { name: '清晰商业' }).click();
  await expect(designerMenu).toBeHidden();
});

test('home composer keeps ratio and designer menus visible above the dock', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);

  const ratio = page.getByRole('combobox', { name: '设计稿比例' });
  await ratio.click();
  const ratioMenu = page.locator('.ui-select__menu--portal.is-open');
  await expect(ratioMenu).toBeVisible();
  await page.waitForTimeout(180);
  expect((await ratioMenu.boundingBox())?.width ?? 0).toBeCloseTo(86, 1);
  await page.getByRole('option', { name: '原图' }).click();

  const designer = page.getByRole('combobox', { name: '设计师' });
  await designer.click();
  const designerMenu = page.locator('.ui-select__menu--portal.is-open');
  await expect(designerMenu).toBeVisible();
  await page.waitForTimeout(180);
  const designerMenuBox = await designerMenu.boundingBox();
  expect(designerMenuBox?.width ?? 0).toBeCloseTo(174, 1);
  expect(designerMenuBox?.height ?? 999).toBeLessThan(150);
  for (const avatar of await designerMenu.locator('.persona-artwork--avatar, .conversation-dock__designer-placeholder').all()) {
    expect((await avatar.boundingBox())?.width).toBe(20);
    expect((await avatar.boundingBox())?.height).toBe(20);
  }
  await designerMenu.getByRole('option', { name: '清晰商业' }).click();
  await expect(designerMenu).toBeHidden();
});

test('project canvas persists layout and returns home through project actions', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  const canvas = page.getByRole('region', { name: '设计画布', exact: true });
  const stage = canvas.locator('.project-canvas-stage canvas');
  await expect(stage).toBeVisible();
  await stage.click({ position: { x: 300, y: 200 } });
  const exportButton = canvas.getByRole('button', { name: '导出所选设计稿', exact: true });
  await expect(exportButton).toBeEnabled();
  await exportButton.click();
  await expect(page.getByRole('status')).toHaveText('设计稿已导出。');
  await stage.hover();
  await page.mouse.wheel(0, -120);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('designhub.e2e.canvas-layout.project-e2e'))).not.toBeNull();
  const savedLayout = await page.evaluate(() => JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e') ?? '{}') as {
    viewport?: { zoom?: number };
    selectedDesignIds?: string[];
  });
  expect(savedLayout.viewport?.zoom).toBeGreaterThan(0.2);
  expect(savedLayout.viewport?.zoom).not.toBe(1);
  expect(savedLayout.selectedDesignIds).toEqual(['design-e2e-source']);
  await canvas.getByRole('button', { name: '项目操作', exact: true }).click();
  await canvas.getByRole('menuitem', { name: '返回首页', exact: true }).click();
  await expect(page.getByRole('heading', { name: '创作中心', exact: true })).toBeAttached();
  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  await expect(page.getByRole('region', { name: '设计画布', exact: true }).getByRole('button', { name: '导出所选设计稿', exact: true })).toBeEnabled();
});

for (const width of [1280, 1024]) {
  for (const theme of ['dark', 'light']) {
    for (const locale of ['zh-CN', 'en']) {
      test(`workspace navigation at ${width}px / ${theme} / ${locale}`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize({
          width,
          height: width === 1280 ? 800 : 720,
        });
        await page.addInitScript(
          ({ mode, language }) => {
            localStorage.setItem('designhub.ui.theme', mode);
            localStorage.setItem('designhub.ui.locale', language);
          },
          { mode: theme, language: locale },
        );
        await gotoTestWorkspace(page);
        const english = locale === 'en';
        await expect(
          page.getByRole('heading', {
            name: english ? 'Creative library' : '创作中心',
            exact: true,
          }),
        ).toBeAttached();
        const windowBar = page.locator('.window-bar');
        await expect(
          windowBar.getByRole('button', {
            name: english ? 'Switch theme' : '切换主题',
            exact: true,
          }),
        ).toBeVisible();
        await expect(
          windowBar.getByRole('button', {
            name: english ? '切换中文' : 'Switch to English',
            exact: true,
          }),
        ).toBeVisible();
        await expect(windowBar.locator('.window-workspace-name')).toHaveCount(0);
        await expect(page.locator('.studio-sidebar')).toHaveCount(0);
        await page
          .getByRole('button', {
            name: /Spring in bloom|春间市集/,
          })
          .click();
        await expect(
          page.getByRole('region', {
            name: english ? 'Design canvas' : '设计画布',
            exact: true,
          }),
        ).toBeVisible();
        const canvas = page.getByRole('region', {
          name: english ? 'Design canvas' : '设计画布',
          exact: true,
        });
        await expect(canvas.locator('.project-canvas-stage canvas')).toBeVisible();
        await expect(canvas.getByRole('button', { name: english ? 'Project actions' : '项目操作', exact: true })).toBeVisible();
        await expect(canvas.getByRole('toolbar', { name: english ? 'Image tools' : '图片工具', exact: true })).toBeVisible();
        await expect(page.getByRole('form', { name: english ? 'AI command dock' : 'AI 操作坞' })).toBeVisible();
        await expect(canvas.locator('.conversation-dock--compact')).toHaveCSS('position', 'relative');
        await expect(canvas.locator('.workbench-ruler--horizontal, .workbench-ruler--vertical, .canvas-layer-float, .canvas-inspector-float')).toHaveCount(0);
        await canvas.locator('.project-canvas-stage canvas').click({ position: { x: 300, y: 200 } });
        await expect(canvas.getByRole('button', { name: english ? 'Export selected design' : '导出所选设计稿', exact: true })).toBeEnabled();
        expect(await canvas.locator('.project-canvas-stage canvas').evaluate((element: HTMLCanvasElement) => {
          const context = element.getContext('2d');
          if (!context) return false;
          const pixels = context.getImageData(0, 0, element.width, element.height).data;
          return pixels.some((value, index) => index % 4 === 3 && value > 0);
        })).toBe(true);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(overflow).toBe(false);
        await page.screenshot({
          path: testInfo.outputPath('project-canvas.png'),
          fullPage: true,
        });
        await canvas.getByRole('button', { name: english ? 'Project actions' : '项目操作', exact: true }).click();
        await canvas.getByRole('menuitem', { name: english ? 'Back to home' : '返回首页', exact: true }).click();
        for (const name of english
          ? [
              'Designers',
              'Assets',
              'Connections',
              'Model tasks',
              'Trash & backups',
            ]
          : [
              '设计师',
              '素材库',
              '模型连接',
              '模型任务',
              '废纸篓与备份',
            ]) {
          await navigateFromUserMenu(page, name);
          await expect(page.getByRole('button', { name: /打开用户菜单|Open user menu/ })).toBeVisible();
          const drawer = page.getByRole('dialog');
          if (await drawer.isVisible().catch(() => false)) {
            await drawer.getByRole('button', {
              name: english ? 'Close' : '关闭',
              exact: true,
            }).click();
          }
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth > window.innerWidth,
            ),
          ).toBe(false);
          if (name === (english ? 'Designers' : '设计师')) {
            expect(
              await page.evaluate(
                () =>
                  document.documentElement.scrollHeight <= window.innerHeight &&
                  document.body.scrollHeight <= window.innerHeight,
              ),
            ).toBe(true);
          }
        }
      });
    }
  }
}

for (const theme of ['dark', 'light'] as const) {
  test(`desktop ${theme} shell uses the approved dimensions and glass material`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript((mode) => {
      localStorage.setItem('designhub.ui.theme', mode);
    }, theme);
    await gotoTestWorkspace(page);
    await expect(
      page.getByRole('heading', { name: '创作中心', exact: true }),
    ).toBeAttached();
    const shell = await page.evaluate(() => {
      const inspect = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector)!;
        const style = getComputedStyle(element);
        return {
          width: element.getBoundingClientRect().width,
          height: element.getBoundingClientRect().height,
          backdropFilter: style.backdropFilter,
          backgroundColor: style.backgroundColor,
          backgroundImage: style.backgroundImage,
          borderBottomWidth: style.borderBottomWidth,
          boxShadow: style.boxShadow,
        };
      };
      return {
        windowBar: inspect('.window-bar'),
        projects: inspect('.studio-home-projects'),
        composer: inspect('.conversation-dock--expanded'),
        backdrop: getComputedStyle(
          document.querySelector<HTMLElement>('.app-shell')!,
          '::before',
        ).backgroundImage,
      };
    });

    expect(shell.windowBar.height).toBe(40);
    expect(shell.windowBar.backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(shell.windowBar.borderBottomWidth).toBe('0px');
    expect(shell.projects.width).toBeGreaterThanOrEqual(260);
    for (const surface of [shell.projects, shell.composer]) {
      // Headless Chromium may expose reduced-transparency as the default; native
      // hosts still verify the blur path separately.
      expect(surface.backdropFilter === 'none' || surface.backdropFilter.includes('blur(')).toBe(true);
      expect(surface.backgroundImage !== 'none' || surface.backgroundColor !== 'rgba(0, 0, 0, 0)').toBe(true);
    }
    expect(shell.projects.boxShadow === 'none' || /(?:inset.*1px|1px.*inset)/u.test(shell.projects.boxShadow)).toBe(true);
    expect(shell.composer.boxShadow).not.toContain('14px 34px');
    await expect(page.locator('.studio-sidebar, .studio-toolbar')).toHaveCount(0);
    await expect(page.getByLabel('提示词建议')).toHaveCount(0);
    expect(shell.backdrop).toContain('radial-gradient');

    await page.getByRole('button', { name: /春间市集|Spring in bloom/ }).click();
    await expect(page.locator('.studio-sidebar')).toHaveCount(0);
    const composerStyle = await page.locator('.project-canvas-composer').evaluate((element) => {
      const style = getComputedStyle(element);
      return { bottom: style.bottom };
    });
    const dockStyle = await page.locator('.conversation-dock--compact').evaluate((element) => {
      const style = getComputedStyle(element);
      return { position: style.position, backdropFilter: style.backdropFilter };
    });
    expect(composerStyle.bottom).toBe('18px');
    expect(dockStyle.position).toBe('relative');
    expect(dockStyle.backdropFilter === 'none' || dockStyle.backdropFilter.includes('blur(')).toBe(true);
  });
}

test('reduced-transparency shell uses solid surfaces without blur', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
  });
  await page.addInitScript(() => {
    localStorage.setItem('designhub.ui.theme', 'dark');
  });
  await gotoTestWorkspace(page);

  const shell = await page.evaluate(() => {
    const inspect = (selector: string) => {
      const style = getComputedStyle(
        document.querySelector<HTMLElement>(selector)!,
      );
      return {
        backdropFilter: style.backdropFilter,
        backgroundColor: style.backgroundColor,
        backgroundImage: style.backgroundImage,
      };
    };
    return {
      matchesReducedTransparency: matchMedia(
        '(prefers-reduced-transparency: reduce)',
      ).matches,
      surfaces: [
        inspect('.studio-home-projects'),
        inspect('.conversation-dock--expanded'),
      ],
    };
  });

  expect(shell.matchesReducedTransparency).toBe(true);
  for (const surface of shell.surfaces) {
    expect(surface.backdropFilter).toBe('none');
    expect(surface.backgroundImage).toBe('none');
    expect(surface.backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  }
});

test('dot workspace follows the pointer without intercepting home controls', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);

  const shell = page.locator('.app-shell');
  await page.mouse.move(820, 360);
  await expect(shell).toHaveAttribute('data-pointer-active', 'true');
  const coordinates = await shell.evaluate((element) => ({
    x: element.style.getPropertyValue('--pointer-x'),
    y: element.style.getPropertyValue('--pointer-y'),
  }));
  expect(parseFloat(coordinates.x)).toBeGreaterThan(700);
  expect(parseFloat(coordinates.y)).toBeGreaterThan(250);

  const textbox = page.getByRole('textbox', { name: '设计需求' });
  await textbox.click();
  await expect(textbox).toBeFocused();
});

test('reduced motion keeps static dots without pointer following', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await gotoTestWorkspace(page);

  const shell = page.locator('.app-shell');
  await page.mouse.move(820, 360);
  await expect(shell).not.toHaveAttribute('data-pointer-active');
  const staticDots = await shell.evaluate(
    (element) => getComputedStyle(element, '::before').backgroundImage,
  );
  expect(staticDots).toContain('radial-gradient');
});

test('expanded dock creates a project with an attachment and hands analysis to the compact dock', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { conversationConnected: true });

  await page.locator('.conversation-dock--expanded').getByLabel('选择图片文件').setInputFiles({
    name: 'conversation-reference.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xw2X7wAAAABJRU5ErkJggg==', 'base64'),
  });
  await page.getByRole('textbox', { name: '设计需求' }).fill('为春季市集设计一张海报');
  await page.getByRole('button', { name: '发送并创建项目' }).click();

  await expect(page.getByRole('region', { name: '设计画布' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'AI 操作坞' })).toHaveClass(/conversation-dock--compact/);
  await expect(page.getByRole('textbox', { name: '设计需求' })).toHaveValue('');
});

test('submits background removal through the selected image connection', async ({ page }, testInfo) => {
  await gotoTestWorkspace(page, {
    version: 1,
    id: 'background-removal-scene',
    width: 1080,
    height: 1440,
    layers: [{
      id: 'source-image',
      type: 'image',
      assetId: 'asset-source-image',
      role: 'content',
      x: 80,
      y: 80,
      width: 920,
      height: 920,
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
    }],
  }, { imageConnected: true });

  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  await expect(page.getByRole('region', { name: '设计画布', exact: true })).toBeVisible();
  await page.locator('.project-canvas-stage canvas').click({ position: { x: 300, y: 200 } });
  await page.getByRole('button', { name: '去除背景', exact: true }).click();
  await page.getByRole('dialog', { name: '去除背景', exact: true }).getByRole('button', { name: '执行', exact: true }).click();

  await expect(page.locator('.studio-toast')).toContainText('去除背景任务已排队');
  await expect(page.getByRole('dialog', { name: '去除背景', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '1');
  await page.screenshot({ path: testInfo.outputPath('image-tool-placeholder.png'), fullPage: true });
});

test('image tool modal sizes short content without expanding the scroll area', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1200 });
  await gotoTestWorkspace(page, {
    version: 1,
    id: 'replace-background-modal-layout',
    width: 1080,
    height: 1440,
    layers: [{
      id: 'source-image', type: 'image', assetId: 'asset-source-image', role: 'content',
      x: 80, y: 80, width: 920, height: 920, rotation: 0, opacity: 1, visible: true, locked: false,
    }],
  }, { imageConnected: true });

  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  await page.locator('.project-canvas-stage canvas').click({ position: { x: 300, y: 200 } });
  await page.getByRole('button', { name: '替换背景', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: '替换背景', exact: true });
  const content = dialog.locator('.dialog-content');
  const footer = dialog.locator('.dialog-footer');
  await page.waitForTimeout(100);
  await expect(footer).toBeVisible();
  const [dialogBox, contentBox, footerBox] = await Promise.all([
    dialog.boundingBox(),
    content.boundingBox(),
    footer.boundingBox(),
  ]);
  expect(dialogBox).not.toBeNull();
  expect(contentBox).not.toBeNull();
  expect(footerBox).not.toBeNull();
  const lastFieldBox = await content.locator('.ui-field').last().boundingBox();
  expect(lastFieldBox).not.toBeNull();
  expect(contentBox!.height).toBeLessThan(520);
  expect(Math.abs((contentBox!.y + contentBox!.height) - footerBox!.y)).toBeLessThan(1);
  expect(footerBox!.y - lastFieldBox!.y - lastFieldBox!.height).toBeLessThanOrEqual(28);
  await content.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  const scrolledLastFieldBox = await content.locator('.ui-field').last().boundingBox();
  expect(await content.evaluate((element) => element.scrollHeight - element.clientHeight)).toBe(0);
  expect(scrolledLastFieldBox).not.toBeNull();
  expect(footerBox!.y - scrolledLastFieldBox!.y - scrolledLastFieldBox!.height).toBeLessThanOrEqual(28);
  expect(await content.evaluate((element) => element.scrollTop)).toBe(0);
  expect(await dialog.evaluate((element) => document.activeElement === element)).toBe(true);
});

for (const width of [1280, 1024]) {
  test(`keeps image tools on the project canvas at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await gotoTestWorkspace(page, {
      version: 1,
      id: `canvas-image-tools-direct-${width}`,
      width: 1080,
      height: 1440,
      layers: [],
    });

    await page.getByRole('button', { name: '春间市集', exact: true }).click();
    const projectCanvas = page.getByRole('region', { name: '设计画布', exact: true });
    await expect(projectCanvas).toBeVisible();
    await expect(projectCanvas.getByRole('toolbar', { name: '图片工具', exact: true })).toBeVisible();
    await expect(projectCanvas.getByRole('button', { name: '去除背景', exact: true })).toBeDisabled();
    await page.locator('.project-canvas-stage canvas').click({ position: { x: 300, y: 200 } });
    await expect(projectCanvas.getByRole('button', { name: '去除背景', exact: true })).toBeEnabled();
  });

  test(`exposes all image tools in the left toolbar at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 720 });
    await gotoTestWorkspace(page, {
      version: 1,
      id: `canvas-image-tools-${width}`,
      width: 1080,
      height: 1440,
      layers: [],
    });

    await page.getByRole('button', { name: '春间市集', exact: true }).click();
    const projectCanvas = page.getByRole('region', { name: '设计画布', exact: true });
    await page.locator('.project-canvas-stage canvas').click({ position: { x: 300, y: 200 } });
    const topToolbar = projectCanvas.locator('.project-canvas-toolbar--top');
    await expect(topToolbar).toBeVisible();
    await expect(topToolbar.getByRole('button', { name: '项目操作', exact: true })).toBeVisible();
    const leftToolbar = projectCanvas.locator('.project-canvas-image-tools');
    await expect(leftToolbar.getByRole('button', { name: '导出所选设计稿', exact: true })).toBeVisible();
    await expect(leftToolbar.getByRole('toolbar', { name: '图片工具', exact: true })).toBeVisible();
    await expect(leftToolbar.locator(':scope > span')).toHaveCount(0);
    const [downloadGroupBox, imageToolsBox] = await Promise.all([
      leftToolbar.locator('.project-canvas-toolbar__actions').boundingBox(),
      leftToolbar.getByRole('toolbar', { name: '图片工具', exact: true }).boundingBox(),
    ]);
    expect(downloadGroupBox).not.toBeNull();
    expect(imageToolsBox).not.toBeNull();
    expect(Math.abs(downloadGroupBox!.width - imageToolsBox!.width)).toBeLessThan(1);
    const projectActions = topToolbar.getByRole('button', { name: '项目操作', exact: true });
    await projectActions.click();
    const projectMenu = projectCanvas.getByRole('menu');
    await expect(projectMenu).toBeVisible();
    const downloadButtonBox = await leftToolbar.getByRole('button', { name: '导出所选设计稿', exact: true }).boundingBox();
    expect(await page.locator('.project-canvas-toolbar--top').evaluate((element) => Number(getComputedStyle(element).zIndex))).toBeGreaterThan(await leftToolbar.evaluate((element) => Number(getComputedStyle(element).zIndex)));
    expect(downloadButtonBox).not.toBeNull();
    expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('.project-canvas-menu__popover') !== null, {
      x: downloadButtonBox!.x + downloadButtonBox!.width / 2,
      y: downloadButtonBox!.y + downloadButtonBox!.height / 2,
    })).toBe(true);
    await projectActions.click();
    const [canvasBox, leftToolbarBox] = await Promise.all([projectCanvas.boundingBox(), leftToolbar.boundingBox()]);
    expect(canvasBox).not.toBeNull();
    expect(leftToolbarBox).not.toBeNull();
    expect(Math.abs((leftToolbarBox!.y + leftToolbarBox!.height / 2) - (canvasBox!.y + canvasBox!.height / 2))).toBeLessThan(16);
    for (const label of ['去除背景', '替换背景', '移除对象', '局部重绘', '扩展图片', '智能裁切', '放大图像', '调整尺寸', '移除水印']) {
      await expect(projectCanvas.getByRole('button', { name: label, exact: true })).toBeVisible();
      await expect(projectCanvas.getByRole('button', { name: label, exact: true })).toBeEnabled();
    }
    const removeBackgroundButton = leftToolbar.getByRole('button', { name: '去除背景', exact: true });
    await removeBackgroundButton.hover();
    const sideTooltip = page.getByRole('tooltip');
    await expect(sideTooltip).toHaveText('去除背景');
    const [removeBackgroundBox, sideTooltipBox] = await Promise.all([removeBackgroundButton.boundingBox(), sideTooltip.boundingBox()]);
    expect(removeBackgroundBox).not.toBeNull();
    expect(sideTooltipBox).not.toBeNull();
    expect(sideTooltipBox!.x).toBeGreaterThanOrEqual(removeBackgroundBox!.x + removeBackgroundBox!.width);
    expect(sideTooltipBox!.y + sideTooltipBox!.height / 2).toBeCloseTo(removeBackgroundBox!.y + removeBackgroundBox!.height / 2, 0);
    const toolBoxes = await Promise.all(['导出所选设计稿', '去除背景', '替换背景', '移除对象', '局部重绘', '扩展图片', '智能裁切', '放大图像', '调整尺寸', '移除水印']
      .map((label) => leftToolbar.getByRole('button', { name: label, exact: true }).boundingBox()));
    const visibleBoxes = toolBoxes.filter((box): box is NonNullable<typeof box> => box !== null);
    expect(Math.max(...visibleBoxes.map((box) => box.x)) - Math.min(...visibleBoxes.map((box) => box.x))).toBeLessThan(8);
    expect(Math.max(...visibleBoxes.map((box) => box.y)) - Math.min(...visibleBoxes.map((box) => box.y))).toBeGreaterThan(100);
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false);
  });
}

test('failed automatic project creation preserves the complete home draft', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { conversationConnected: true, failProjectCreation: true });

  await page.locator('.conversation-dock--expanded').getByLabel('选择图片文件').setInputFiles({
    name: 'failed-reference.png',
    mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xw2X7wAAAABJRU5ErkJggg==', 'base64'),
  });
  const textbox = page.getByRole('textbox', { name: '设计需求' });
  await textbox.fill('失败后仍保留');
  await page.getByRole('button', { name: '发送并创建项目' }).click();

  await expect(page.getByRole('heading', { name: '创作中心', exact: true })).toBeAttached();
  await expect(textbox).toHaveValue('失败后仍保留');
  await expect(page.getByRole('button', { name: '预览 failed-reference.png' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('无法创建项目，请重试。');
});

test('project list scrolls independently while creation controls remain fixed', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await gotoTestWorkspace(page, null, { projectCount: 18 });

  const projectList = page.locator('.studio-home-projects__list');
  const dock = page.locator('.conversation-dock--expanded');
  const designerRail = page.locator('.home-designer-rail');
  const before = await Promise.all([dock.boundingBox(), designerRail.boundingBox()]);
  await projectList.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(() => projectList.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const after = await Promise.all([dock.boundingBox(), designerRail.boundingBox()]);

  expect(Math.abs(after[0]!.x - before[0]!.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(after[0]!.y - before[0]!.y)).toBeLessThanOrEqual(2);
  expect(Math.abs(after[1]!.x - before[1]!.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(after[1]!.y - before[1]!.y)).toBeLessThanOrEqual(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('home-1024x720.png'), fullPage: true });

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(dock).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('home-1280x800.png'), fullPage: true });
});

test('designer repository offers creation and the selected home designer carries into a project', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await navigateFromUserMenu(page, '设计师');
  await expect(page.getByLabel('设计师档案库')).toBeVisible();
  await page.getByRole('button', { name: '新建档案', exact: true }).click();
  const portfolioDialog = page.getByRole('dialog', { name: /导入作品集分析/ });
  await expect(portfolioDialog).toBeVisible();
  await portfolioDialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '返回项目', exact: true }).click();
  await page.getByRole('button', { name: '查看设计师档案：清晰商业' }).click();
  const inspector = page.getByRole('dialog', { name: '设计师信息' });
  const dossier = inspector.getByRole('region', { name: '清晰商业设计师档案' });
  await expect(dossier).toContainText('清晰商业');
  await expect(dossier.getByRole('region', { name: '核心指标' })).toBeVisible();
  await expect(dossier.getByRole('region', { name: 'Style DNA' })).toBeAttached();
  await expect(dossier.getByRole('region', { name: '否定规则' })).toBeAttached();
  await expect(inspector.getByRole('region', { name: '精选作品' })).toContainText('春生特刊');
  await expect(inspector.getByText('项目引用')).toHaveCount(0);
  const assertInspectorLayout = async () => {
    const drawerBox = await inspector.boundingBox();
    const hostBox = await page.locator('[data-drawer-host]').boundingBox();
    expect(drawerBox).not.toBeNull();
    expect(hostBox).not.toBeNull();
    expect(drawerBox!.width).toBeGreaterThan(0);
    expect(drawerBox!.width).toBeLessThanOrEqual(hostBox!.width);
    await expect.poll(async () => {
      const settledDrawer = await inspector.boundingBox();
      const settledHost = await page.locator('[data-drawer-host]').boundingBox();
      return settledDrawer!.x + settledDrawer!.width - (settledHost!.x + settledHost!.width);
    }).toBeLessThanOrEqual(1);
    const settledDrawer = await inspector.boundingBox();
    expect(settledDrawer!.x).toBeGreaterThanOrEqual(hostBox!.x);
    const overflow = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('body *')]
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return { className: element.className, left: rect.left, right: rect.right, width: rect.width, display: style.display, visibility: style.visibility };
      })
      .filter((entry) => entry.right > window.innerWidth + 1
        && entry.left < window.innerWidth
        && entry.width > 0
        && entry.display !== 'none'
        && entry.visibility !== 'hidden'));
    expect(overflow).toEqual([]);
  };
  await assertInspectorLayout();
  await page.screenshot({ path: testInfo.outputPath('designer-inspector.png'), fullPage: true });
  await inspector.locator('.ui-drawer__content').evaluate((content) => { content.scrollTop = content.scrollHeight; });
  await expect(inspector.getByRole('region', { name: '精选作品' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('designer-inspector-bottom.png'), fullPage: true });
  await inspector.locator('.ui-drawer__content').evaluate((content) => { content.scrollTop = 0; });

  await page.setViewportSize({ width: 1024, height: 720 });
  await assertInspectorLayout();
  await expect(inspector.getByRole('button', { name: '关闭', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('designer-inspector-narrow.png'), fullPage: true });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight <= window.innerHeight &&
        document.body.scrollHeight <= window.innerHeight,
    ),
  ).toBe(true);
  await inspector.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('combobox', { name: '设计师' }).click();
  await page.getByRole('option', { name: /清晰商业/ }).click();
  await page.getByRole('button', { name: '新建项目', exact: true }).click();
  const canvas = page.getByRole('region', { name: '设计画布' });
  await expect(canvas).toBeVisible();
  await expect(page.getByRole('dialog', { name: '设计师信息' })).toHaveCount(0);
  await expect(canvas.getByRole('combobox', { name: '设计师' })).toHaveValue('e2e-commerce');
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <= window.innerWidth &&
        document.documentElement.scrollHeight <= window.innerHeight &&
        document.body.scrollWidth <= window.innerWidth &&
        document.body.scrollHeight <= window.innerHeight,
    ),
  ).toBe(true);
});

test('designer rules stay on one line with app tooltips in the home inspector', async ({ page }, testInfo) => {
  const longRule = '避免使用会破坏安全边距、信息层级与主体识别度的霓虹渐变、高强度装饰效果以及复杂背景纹理';
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '查看设计师档案：纸感排版' }).click();

  const inspector = page.getByRole('dialog', { name: '设计师信息' });
  const inspectorRule = inspector.locator('.designer-profile-rule__text');
  await expect(inspectorRule).toHaveText(longRule);
  await expect(inspectorRule).not.toHaveAttribute('title');
  await expect(inspectorRule).toHaveCSS('white-space', 'nowrap');
  await expect(inspectorRule).toHaveCSS('text-overflow', 'ellipsis');
  expect(await inspectorRule.evaluate((element) => element.scrollWidth >= element.clientWidth)).toBe(true);
  await inspectorRule.hover();
  await expect(page.getByRole('tooltip')).toHaveText(longRule);
  const inspectorTooltipBox = await page.getByRole('tooltip').boundingBox();
  expect(inspectorTooltipBox).not.toBeNull();
  const inspectorRuleBox = await inspectorRule.boundingBox();
  expect(inspectorRuleBox).not.toBeNull();
  expect(inspectorTooltipBox!.y + inspectorTooltipBox!.height).toBeLessThanOrEqual(inspectorRuleBox!.y);
  expect(inspectorTooltipBox!.x).toBeGreaterThanOrEqual(0);
  expect(inspectorTooltipBox!.x + inspectorTooltipBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: testInfo.outputPath('designer-inspector-rule-tooltip.png'), fullPage: true });
});

test('home designer cards stay below the conversation across viewports', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);
  const rail = page.getByRole('region', { name: '设计师灵感' });
  const cards = rail.locator('.home-designer-card');
  await expect(cards).toHaveCount(2);
  const desktopLayout = await rail.locator('.home-designer-rail__list').evaluate((list) => ({
    display: getComputedStyle(list).display,
    cardWidths: [...list.querySelectorAll<HTMLElement>('.home-designer-card')]
      .map((card) => card.getBoundingClientRect().width),
  }));
  expect(desktopLayout.display).toBe('flex');
  expect(desktopLayout.cardWidths.every((width) => width > 0)).toBe(true);
  const [composerBox, railBox] = await Promise.all([
    page.locator('.home-conversation-composer').boundingBox(),
    rail.boundingBox(),
  ]);
  expect(railBox!.y).toBeGreaterThanOrEqual(composerBox!.y + composerBox!.height);

  const firstCard = cards.first();
  await firstCard.locator('strong').evaluate((element) => {
    element.textContent = '纸感排版与编辑网格系统设计师档案超长名称用于边界验证';
    element.setAttribute('title', element.textContent);
  });
  await firstCard.locator('small').evaluate((element) => {
    element.textContent = '一条非常长的设计师署名，不应突破档案卡片的可视边界';
    element.setAttribute('title', element.textContent);
  });
  const containment = await firstCard.evaluate((card) => {
    const bounds = card.getBoundingClientRect();
    const textNodes = [...card.querySelectorAll<HTMLElement>('strong, small')];
    return {
      cardLeft: bounds.left,
      cardRight: bounds.right,
      textBounds: textNodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return { left: rect.left, right: rect.right, title: node.title };
      }),
    };
  });
  expect(containment.textBounds.every((bounds) => bounds.left >= containment.cardLeft - 1 && bounds.right <= containment.cardRight + 1)).toBe(true);
  expect(containment.textBounds.every((bounds) => bounds.title.length > 0)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('home-designer-cards.png'), fullPage: true });

  await page.setViewportSize({ width: 680, height: 720 });
  const narrowContainment = await rail.evaluate((element) => {
    const railBounds = element.getBoundingClientRect();
    const cardBounds = [...element.querySelectorAll<HTMLElement>('.home-designer-card')]
      .map((card) => card.getBoundingClientRect());
    return {
      cardsContained: cardBounds.every((bounds) => bounds.left >= railBounds.left - 1 && bounds.right <= railBounds.right + 1),
    };
  });
  expect(narrowContainment).toEqual({ cardsContained: true });
  await page.screenshot({ path: testInfo.outputPath('home-designer-cards-narrow.png'), fullPage: true });
});

test('compact project rows keep cover, title, and metadata aligned', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page);

  await page.getByRole('button', { name: '新建项目', exact: true }).click();
  await expect(page.getByTestId('project-canvas')).toBeVisible();
  await page.getByRole('button', { name: '项目操作', exact: true }).click();
  await page.getByRole('menuitem', { name: '返回首页', exact: true }).click();

  const metrics = await page.locator('.studio-home-project-row').evaluateAll((cards) => cards.map((card) => {
    const cardBounds = card.getBoundingClientRect();
    const readRect = (selector: string) => {
      const bounds = card.querySelector<HTMLElement>(selector)!.getBoundingClientRect();
      return { top: bounds.top - cardBounds.top, height: bounds.height };
    };
    return {
      height: cardBounds.height,
      cover: readRect('.studio-home-project-row__cover'),
      title: readRect('.studio-home-project-row__copy strong'),
      metadata: readRect('.studio-home-project-row__copy small'),
    };
  }));

  expect(metrics).toHaveLength(2);
  expect(new Set(metrics.map(({ height }) => height)).size).toBe(1);
  expect(new Set(metrics.map(({ title }) => title.top)).size).toBe(1);
  expect(new Set(metrics.map(({ metadata }) => metadata.top)).size).toBe(1);
  expect(metrics.every(({ cover }) => cover.height === 48)).toBe(true);
});

test('project detail uses the cover-led responsive project layout', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoTestWorkspace(page);
  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  const canvas = page.getByTestId('project-canvas');
  await expect(canvas).toBeVisible();
  await expect(canvas.getByText('春间市集', { exact: true })).toBeVisible();
  expect(await canvas.evaluate((element) => element.scrollWidth <= element.clientWidth + 160)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('project-canvas-wide.png'), fullPage: true });

  await page.setViewportSize({ width: 1024, height: 900 });
  await expect.poll(() => canvas.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('project-canvas-narrow.png'), fullPage: true });

  await expect(page.getByRole('region', { name: '设计画布', exact: true })).toBeVisible();
});

test('home owns project creation and the avatar menu omits redundant entries', async ({ page }) => {
  await gotoTestWorkspace(page);
  await expect(page.getByRole('button', { name: '新建项目', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '打开用户菜单', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: '首页', exact: true })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '新建项目', exact: true })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: '导入项目包', exact: true })).toBeVisible();
});

test('preferences survive reload and empty search can be cleared', async ({
  page,
}) => {
  await gotoTestWorkspace(page);
  await page
    .getByRole('searchbox', { name: '搜索项目' })
    .fill('does-not-exist');
  await expect(page.getByText('没有匹配的项目')).toBeVisible();
  await page.getByRole('button', { name: '清除搜索' }).click();
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await page.getByRole('button', { name: 'Switch theme' }).click();
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Creative library', exact: true }),
  ).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
