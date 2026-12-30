import { expect, test } from 'playwright/test';
import sharp from 'sharp';

import { gotoTestWorkspace } from './test-workspace';

for (const outcome of ['success', 'detection-failure', 'task-failure'] as const) {
  test(`watermark removal: ${outcome}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await gotoTestWorkspace(page, null, { imageConnected: true, conversationConnected: true });
    const sourceBytes = Array.from(await sharp({ create: { width: 800, height: 600, channels: 4, background: '#d8e2dc' } }).png().toBuffer());
    await page.evaluate(async ({ result, sourceBytes }) => {
      const api = window.designhub;
      const designs = await api.listProjectDesigns!({ libraryId: 'library-e2e', projectId: 'project-e2e' }) ?? [];
      const state = { submissions: 0, maskBytes: [] as number[], committed: false, renderedAssets: [] as string[] };
      Object.assign(window, { __watermarkTest: state });
      const readAsset = api.readAsset!.bind(api);
      const importAssets = api.importAssets!.bind(api);
      api.importAssets = async (input) => {
        const data = input.items[0]?.data;
        state.maskBytes = data instanceof Uint8Array ? Array.from(data) : [];
        return importAssets(input);
      };
      api.listProjectDesigns = async () => structuredClone(designs);
      api.readAsset = async (input) => {
        if (input.assetId === 'watermark-output' || input.assetId === 'asset-source-image') {
          state.renderedAssets.push(input.assetId);
          return new Uint8Array(sourceBytes);
        }
        return readAsset(input);
      };
      api.detectWatermarks = async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        if (result === 'detection-failure') throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
        return [{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }];
      };
      api.submitImageEdit = async (input) => {
        state.submissions += 1;
        state.committed = Boolean(input.projectDesign);
        const task = { id: 'watermark-e2e', requestId: 'watermark-e2e-request', state: result === 'task-failure' ? 'failed' as const : 'completed' as const, capability: 'image-editing' as const, tool: 'remove-watermark' as const, source: { kind: 'project' as const, id: 'project-e2e' }, sourceAssetId: input.sourceAssetId, sourceDesignId: input.sourceDesignId, cancelRequested: false, attempt: 1, ...(result === 'task-failure' ? { errorCode: 'PROVIDER_UNAVAILABLE' } : { result: { assetIds: ['watermark-output'] } }) };
        if (result === 'success' && input.projectDesign) designs.push({ id: 'watermark-design', projectId: 'project-e2e', assetId: 'watermark-output', sourceTaskId: task.id, width: input.projectDesign.width, height: input.projectDesign.height, title: '去水印结果', createdAt: new Date().toISOString() });
        api.listTasks = async () => [task];
        return task;
      };
    }, { result: outcome, sourceBytes });
    await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
    await page.getByTestId('project-canvas-stage').locator('canvas').first().click({ button: 'right', position: { x: 300, y: 200 } });
    await page.getByRole('menuitem', { name: '移除水印', exact: true }).click();
    await expect(page.getByLabel('正在识别水印')).toBeAttached();
    await expect(page.getByRole('dialog', { name: '移除水印' })).toHaveCount(0);
    if (outcome === 'success') {
      await expect.poll(() => page.evaluate(() => (Reflect.get(window, '__watermarkTest') as { renderedAssets: string[] }).renderedAssets.includes('watermark-output'))).toBe(true);
      await expect(page.getByRole('dialog', { name: '移除水印' })).toHaveCount(0);
      const state = await page.evaluate(() => Reflect.get(window, '__watermarkTest') as { submissions: number; maskBytes: number[]; committed: boolean });
      expect(state.submissions).toBe(1);
      expect(state.committed).toBe(true);
      const { data, info } = await sharp(Buffer.from(state.maskBytes)).raw().toBuffer({ resolveWithObject: true });
      expect([info.width, info.height, info.channels]).toEqual([800, 600, 4]);
      expect(data[3]).toBe(255);
      expect(data[(120 * 800 + 80) * 4 + 3]).toBe(0);
      await page.screenshot({ path: testInfo.outputPath('canvas-success.png') });
    } else {
      const dialog = page.getByRole('dialog', { name: '移除水印' });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
      await expect(dialog.getByRole('status')).toContainText(outcome === 'detection-failure' ? 'WATERMARK_DETECTION_INVALID_RESPONSE' : 'PROVIDER_UNAVAILABLE');
      await expect(dialog.locator('img')).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath('manual-collapsed.png') });
      await dialog.getByRole('button', { name: '框选区域' }).click();
      await expect(dialog.getByRole('img', { name: '用于框选区域的原图' })).toBeVisible();
      await dialog.locator('.canvas-mask-editor__stage').scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('manual-expanded.png') });
      const stage = await dialog.locator('.canvas-mask-editor__stage').boundingBox();
      expect(stage).not.toBeNull();
      await page.mouse.move(stage!.x + stage!.width * 0.1, stage!.y + stage!.height * 0.2);
      await page.mouse.down();
      await page.mouse.move(stage!.x + stage!.width * 0.4, stage!.y + stage!.height * 0.3);
      await page.mouse.up();
      await expect(dialog.getByRole('button', { name: '应用遮罩' })).toBeEnabled();
      await dialog.getByRole('button', { name: '应用遮罩' }).click();
      await expect(dialog).toHaveCount(0);
      const state = await page.evaluate(() => Reflect.get(window, '__watermarkTest') as { submissions: number; committed: boolean });
      expect(state.submissions).toBe(outcome === 'detection-failure' ? 1 : 2);
      expect(state.committed).toBe(true);
    }
  });
}

test('watermark detection hands off one placeholder without shifting its sibling', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await gotoTestWorkspace(page, null, { imageConnected: true, conversationConnected: true });
  const bytes = Array.from(await sharp({ create: { width: 800, height: 600, channels: 4, background: '#d8e2dc' } }).png().toBuffer());
  await page.addInitScript(async (sourceBytes) => {
    const api = window.designhub;
    const designs = await api.listProjectDesigns!({ libraryId: 'library-e2e', projectId: 'project-e2e' }) ?? [];
    const source = designs[0]!;
    designs.push({ ...source, id: 'sibling', assetId: 'sibling-asset', title: 'Sibling' });
    let resolveDetection: (regions: Array<{ x: number; y: number; width: number; height: number }>) => void;
    const detection = new Promise<Array<{ x: number; y: number; width: number; height: number }>>((resolve) => { resolveDetection = resolve; });
    let task: Awaited<ReturnType<NonNullable<typeof api.submitImageEdit>>> | undefined;
    const state = {
      layout: { viewport: { zoom: 0.45, offsetX: 40, offsetY: 40 }, nodes: { [source.id]: { x: 0, y: 0 }, sibling: { x: 824, y: 0 } }, selectedDesignIds: [source.id] } as import('../../src/features/projects/metadata').ProjectCanvasLayout,
      resolveDetection: () => resolveDetection([{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]),
      finish: () => {
        task!.state = 'completed';
        task!.result = { assetIds: ['watermark-output'] };
        designs.push({ ...source, id: 'watermark-result', assetId: 'watermark-output', sourceTaskId: task!.id, title: 'Removed' });
      },
    };
    Object.assign(window, { __watermarkLifecycle: state });
    const listProjects = api.listActiveProjects!.bind(api);
    api.listActiveProjects = async (input) => (await listProjects(input))?.map((project) => ({ ...project, designs, canvasLayout: state.layout })) ?? null;
    api.listProjectDesigns = async () => structuredClone(designs);
    api.readAsset = async () => new Uint8Array(sourceBytes);
    api.loadProjectCanvasLayout = async () => structuredClone(state.layout);
    api.saveProjectCanvasLayout = async (input) => { state.layout = structuredClone(input.layout); return input.layout; };
    api.detectWatermarks = async () => detection;
    api.listTasks = async () => task ? [structuredClone(task)] : [];
    api.submitImageEdit = async (input) => {
      task = { id: 'watermark-running', requestId: 'watermark-running-request', state: 'running', capability: 'image-editing', tool: 'remove-watermark', source: { kind: 'project', id: 'project-e2e' }, sourceAssetId: input.sourceAssetId, sourceDesignId: input.sourceDesignId, cancelRequested: false, attempt: 1 };
      return structuredClone(task);
    };
  }, bytes);
  await page.reload();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const watermarkAction = page.getByRole('menuitem', { name: '移除水印', exact: true });
  await expect(async () => {
    await page.getByTestId('project-canvas-stage').press('Shift+F10');
    await expect(watermarkAction).toBeVisible({ timeout: 500 });
  }).toPass({ timeout: 5000 });
  await watermarkAction.click();
  await expect(page.getByRole('status', { name: '正在识别水印' })).toBeVisible();
  const canvasPositions = () => page.evaluate(() => Reflect.get(window, '__watermarkLifecycle').layout.nodes);
  const savedPositions = { 'design-e2e-source': { x: 0, y: 0 }, sibling: { x: 824, y: 0 } };
  expect(await canvasPositions()).toEqual(savedPositions);
  await page.screenshot({ path: testInfo.outputPath('detecting.png') });
  await page.evaluate(() => Reflect.get(window, '__watermarkLifecycle').resolveDetection());
  await expect(page.getByLabel('正在识别水印')).toHaveCount(0);
  await expect(page.getByRole('log', { name: '对话记录' }).getByRole('status')).toHaveText(/处理中/);
  expect(await canvasPositions()).toEqual(savedPositions);
  await page.screenshot({ path: testInfo.outputPath('running.png') });
  await page.evaluate(() => Reflect.get(window, '__watermarkLifecycle').finish());
  await expect.poll(canvasPositions).toEqual({ ...savedPositions, 'watermark-result': { x: 0, y: 648 } });
  await expect(page.getByRole('dialog', { name: '移除水印' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('completed.png') });
});
