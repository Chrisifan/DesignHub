import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test } from 'playwright/test';

test('renders the docked workspace in a real Electron window with sidebar material', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-workspace-shell-'));
  const libraryDirectory = join(root, 'library');
  await mkdir(libraryDirectory);
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile') } });
  try {
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
    }, libraryDirectory);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!();
      if (!library) throw new Error('LIBRARY_NOT_CREATED');
      await api.saveProfile!({ displayName: '界面验证', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: '原生材质验证' });
      localStorage.setItem('designhub.ui.theme', 'light');
    });
    await page.reload();
    const sidebar = page.getByRole('navigation', { name: '项目导航' });
    await expect(sidebar).toBeVisible({ timeout: 15000 });
    await expect(sidebar.locator('.studio-sidebar__cover')).toHaveCount(1);
    const collapse = page.getByRole('button', { name: '收起侧栏', exact: true });
    const homeSend = page.getByRole('button', { name: '发送并创建项目', exact: true });
    await expect(homeSend).toHaveCSS('border-radius', '50%');
    const expandedToggle = (await collapse.boundingBox())!;
    expect(expandedToggle.y).toBe(11);
    expect(expandedToggle.x).toBe(198);
    await page.getByRole('button', { name: '打开项目 原生材质验证' }).click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(56);
    const chat = page.getByRole('region', { name: '项目对话', exact: true });
    await expect(chat).toBeVisible();
    const chatWidth = (await chat.boundingBox())!.width;
    const canvas = page.getByRole('region', { name: '图片画布', exact: true });
    const canvasHeader = canvas.locator('header').first();
    await expect(canvas).toBeVisible();
    await expect(canvasHeader).toHaveCSS('-webkit-app-region', 'drag');
    const stage = canvas.getByTestId('project-canvas-stage');
    await expect.poll(async () => (await stage.boundingBox())!.y).toBeCloseTo((await chat.boundingBox())!.y);
    const composer = page.getByRole('form', { name: 'AI 操作坞' });
    await expect(composer.getByRole('button', { name: '发送', exact: true })).toHaveCSS('border-radius', '50%');
    const input = composer.getByRole('textbox', { name: '设计需求' });
    const initialHeight = (await input.boundingBox())!.height;
    await input.fill(Array.from({ length: 12 }, () => '保留包装，调整背景和自然光。').join('\n'));
    await expect.poll(() => input.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true);
    expect((await input.boundingBox())!.height).toBe(initialHeight);
    await input.fill('');
    const material = await sidebar.evaluate((element) => ({ reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches, filter: getComputedStyle(element, '::before').backdropFilter, background: getComputedStyle(element, '::before').backgroundColor }));
    console.log('Native sidebar material:', material);
    if (material.reduced) expect(material.filter).toBe('none');
    else expect(material.filter).toContain('blur');
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
    const native = await app.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      return { background: window.getBackgroundColor(), visible: window.isVisible(), bounds: window.getBounds() };
    });
    console.log('Native window:', native);
    expect(native.visible).toBe(true);
    const compactToggle = (await page.getByRole('button', { name: '展开侧栏', exact: true }).boundingBox())!;
    expect(compactToggle.y).toBe(11);
    expect(compactToggle.x).toBe(156);
    await expect(page.getByRole('button', { name: '后退', exact: true })).toBeEnabled();
    await page.screenshot({ path: '/tmp/designhub-native-workspace.png' });
    await page.getByRole('button', { name: '展开侧栏' }).click();
    await expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    await expect.poll(async () => Math.round((await sidebar.boundingBox())!.width)).toBe(232);
    await expect.poll(async () => (await chat.boundingBox())!.width).toBeCloseTo(chatWidth);
    await page.screenshot({ path: '/tmp/designhub-native-sidebar.png' });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.getByRole('textbox', { name: '设计需求' })).toBeVisible();
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
