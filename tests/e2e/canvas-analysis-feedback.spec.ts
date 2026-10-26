import { readFileSync } from 'node:fs';
import { expect, test } from 'playwright/test';
import sharp from 'sharp';
import { gotoTestWorkspace } from './test-workspace';

// High-frequency stripes expose a broken backdrop even when computed CSS still reports blur().
const panelStyles = ['src/app/styles/tokens.css', 'src/app/studio/workbench.css', 'src/app/studio/project-canvas.css']
  .map((path) => readFileSync(path, 'utf8')).join('\n');

for (const theme of ['light', 'dark']) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test(`analysis panel blurs the canvas during and after entry: ${theme}, ${reducedMotion}`, async ({ page }) => {
      await page.setViewportSize({ width: 900, height: 600 });
      await page.emulateMedia({ reducedMotion });
      for (const entry of ['expanded', 'enter-from-presence']) {
        await page.setContent(`<html data-theme="${theme}"><style>${panelStyles}
          body { margin: 0; }
          .project-canvas-surface { position: relative; height: 600px; background: repeating-linear-gradient(90deg, #000 0 5px, #fff 5px 10px); }
          .workbench-analysis-panel { height: 320px; }
        </style><section class="project-canvas-surface"><div class="project-canvas-analysis-stack">
          <div class="project-canvas-analysis-panel project-canvas-analysis-panel--${entry}">
            <aside class="workbench-analysis-panel"><div class="workbench-analysis-panel__header">分析结果</div></aside>
          </div>
        </div></section></html>`);
        const panel = page.locator('.project-canvas-analysis-panel');
        for (const phase of ['entering', 'finished']) {
          await panel.evaluate((element, phase) => {
            for (const animation of element.getAnimations()) {
              if (phase === 'finished') animation.finish();
              else {
                animation.pause();
                animation.currentTime = Number(animation.effect!.getTiming().duration) * 0.8;
              }
            }
          }, phase);
          const bounds = (await panel.boundingBox())!;
          const pixels = await page.screenshot({ clip: { x: Math.round(bounds.x + 40), y: Math.round(bounds.y + 180), width: 180, height: 2 } });
          const { channels } = await sharp(pixels).stats();
          expect(channels[0].stdev, `${entry} ${phase}: stripes should be blurred`).toBeLessThan(8);
        }
      }
    });
  }
}

test('canvas stays navigable while generation is pending or running and preserves the viewport on acknowledgement', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    const analysis = {
      id: 'analysis-feedback', requestId: 'analysis-feedback', capability: 'conversation' as const,
      state: 'completed' as const, source: { kind: 'project' as const, id: 'project-e2e' },
      cancelRequested: false, attempt: 1, analysisThreadId: 'thread-feedback',
      createdAt: '2026-10-26T00:00:00.000Z', requestText: '生成海报', result: { text: '已完成分析，可以生成。' },
      designContext: { version: 1 as const, libraryId: 'library-e2e', projectId: 'project-e2e', brief: '',
        canvas: { width: 800, height: 600, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: '', baseRevisionId: null },
    };
    const generation = {
      ...analysis, id: 'generation-feedback', capability: 'design-generation' as const, state: 'running' as const,
      parentConversationTaskId: analysis.id,
      generationSlots: (['primary', 'composition', 'expressive'] as const).map((id) => ({ id, direction: id, state: 'running' as const, attempt: 1 })),
    };
    let acknowledged = false;
    window.designhub!.listTasks = async () => acknowledged ? [analysis, generation] : [analysis];
    window.designhub!.submitDesignGeneration = () => new Promise((resolve) => {
      window.addEventListener('test:acknowledge-generation', () => {
        acknowledged = true;
        resolve(generation);
      }, { once: true });
    });
  });
  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  await page.getByRole('button', { name: '生成多张', exact: true }).click();
  const stage = page.getByTestId('project-canvas-stage');
  await expect(stage).toHaveAttribute('data-pending-design-count', '3');
  await expect(page.getByRole('button', { name: '生成多张', exact: true })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: '图片正在生成' })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('designhub.e2e.canvas-layout.project-e2e'))).not.toBeNull();
  const readViewport = () => page.evaluate(() => JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e')!).viewport as { zoom: number; offsetX: number; offsetY: number });
  const initial = await readViewport();
  const bounds = (await stage.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 90);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await readViewport()).zoom).toBeLessThan(initial.zoom);
  const zoomed = await readViewport();
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 100, bounds.y + 150, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await readViewport()).offsetX).toBeCloseTo(zoomed.offsetX + 100);
  const viewport = await readViewport();
  await page.evaluate(() => window.dispatchEvent(new Event('test:acknowledge-generation')));
  await expect(stage).toHaveAttribute('data-pending-design-count', '3');
  await expect(page.getByRole('status').filter({ hasText: '设计稿生成任务已排队。' })).toBeVisible();
  expect(await readViewport()).toEqual(viewport);
  await page.mouse.wheel(0, 120);
  await expect.poll(async () => (await readViewport()).zoom).toBeLessThan(viewport.zoom);
  // Keep the task running through a real polling cycle; refreshing must not restore the old view.
  await expect.poll(() => stage.getAttribute('data-pending-design-count')).toBe('3');
  const runningViewport = await readViewport();
  await page.waitForTimeout(1400);
  expect(await readViewport()).toEqual(runningViewport);
});

test('a blocked analysis explains the next step and can recover with the original image references', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await gotoTestWorkspace(page, null, { conversationConnected: true, imageConnected: true });
  await page.evaluate(() => {
    const blocked = {
      id: 'analysis-blocked', requestId: 'analysis-blocked', capability: 'conversation' as const,
      state: 'completed' as const, source: { kind: 'project' as const, id: 'project-e2e' },
      cancelRequested: false, attempt: 1, analysisThreadId: 'thread-blocked',
      contextAssetIds: ['asset-layout', 'asset-person'],
      createdAt: '2026-10-26T00:00:00.000Z', requestText: '参考图一构图，使用图二人物新建海报',
      result: { text: '左侧大标题，右侧人物。'.repeat(80) },
      visualContextPlan: { version: 1 as const, items: [], clarificationRequired: true },
    };
    let task = blocked;
    window.designhub!.listTasks = async () => [task];
    window.designhub!.submitConversation = async (input) => {
      if (input.message !== blocked.requestText || input.conversationParentTaskId !== blocked.id
        || input.analysisThreadId !== blocked.analysisThreadId
        || input.referencedAssetIds?.join(',') !== 'asset-layout,asset-person') throw new Error('LOST_ANALYSIS_CONTEXT');
      task = { ...blocked, id: 'analysis-recovered', visualContextPlan: { ...blocked.visualContextPlan, clarificationRequired: false } };
      return task;
    };
  });
  await page.getByRole('button', { name: '春间市集', exact: true }).click();
  const panel = page.getByRole('complementary', { name: '设计分析', exact: true });
  await expect(panel.getByRole('status')).toContainText('请在对话框说明');
  const status = await panel.getByRole('status').boundingBox();
  const footer = await panel.locator('.workbench-analysis-panel__footer').boundingBox();
  expect(status!.y).toBeGreaterThanOrEqual(footer!.y);
  await expect(panel.getByRole('button', { name: '生成单张' })).toBeDisabled();
  await panel.evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))));
  await page.screenshot({ path: test.info().outputPath('analysis-blocked.png') });
  await panel.getByRole('button', { name: '重新分析' }).click();
  await expect(panel.getByRole('status')).toContainText('可以生成设计稿');
  await expect(panel.getByRole('button', { name: '生成单张' })).toBeEnabled();
  await expect(panel.getByRole('button', { name: '重新分析' })).toHaveCount(0);
});
