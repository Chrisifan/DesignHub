import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('new generation avoids dragged artwork, keeps gaps, and preserves placement through partial results and reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.addInitScript(() => {
    const key = 'designhub-placement-fixture';
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    const designs: import('../../src/features/projects/metadata').ProjectDesign[] = saved?.designs ?? Array.from({ length: 3 }, (_, index) => ({ id: `old-${index}`, projectId: 'project-e2e', assetId: `asset-${index}`, sourceTaskId: 'old-task', title: `图片 ${index + 1}`, width: 1080, height: 1440, createdAt: '2026-12-03T00:00:00Z' }));
    const tasks: import('../../src/features/tasks/state').TaskRecord[] = saved?.tasks ?? [{ id: 'old-task', requestId: 'old-request', state: 'completed', agentTurn: true, cancelRequested: false, attempt: 1, source: { kind: 'project', id: 'project-e2e' }, capability: 'design-generation', requestText: '已有三张海报', analysisThreadId: 'thread', createdAt: '2026-12-03T00:00:00Z', count: 3, result: { assetIds: designs.map((design) => design.assetId), imageCount: 3 }, generationSlots: (['primary', 'composition', 'expressive'] as const).map((id, index) => ({ id, direction: id, state: 'completed', attempt: 1, assetId: designs[index]!.assetId })) }];
    const persist = () => localStorage.setItem(key, JSON.stringify({ designs, tasks }));
    const originalList = window.designhub!.listActiveProjects!;
    window.designhub!.listActiveProjects = async (input) => (await originalList(input))!.map((project) => ({ ...project, designs, canvasLayout: JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e') ?? JSON.stringify({ viewport: { zoom: .2, offsetX: 50, offsetY: 80 }, nodes: { 'old-0': { x: 0, y: 0 }, 'old-1': { x: 1167, y: 0 }, 'old-2': { x: 2334, y: 0 } }, selectedDesignIds: [] })) }));
    // Match IPC snapshots: fixture mutations must not change React state between polls.
    const assetReads: string[] = [];
    let canvasPolls = 0;
    Object.assign(window, { canvasRefreshStats: () => ({ assetReads: [...assetReads], canvasPolls }) });
    window.designhub!.listProjectDesigns = async () => { canvasPolls += 1; return structuredClone(designs); };
    window.designhub!.listTasks = async () => structuredClone(tasks);
    window.designhub!.loadProjectCanvasLayout = async () => JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e') ?? JSON.stringify({ viewport: { zoom: .2, offsetX: 50, offsetY: 80 }, nodes: { 'old-0': { x: 0, y: 0 }, 'old-1': { x: 1167, y: 0 }, 'old-2': { x: 2334, y: 0 } }, selectedDesignIds: [] }));
    window.designhub!.readAsset = async ({ assetId }) => {
      assetReads.push(assetId);
      return Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xw2X7wAAAABJRU5ErkJggg=='), (char) => char.charCodeAt(0));
    };
    Object.assign(window, { beginPlacementBatch: () => {
      tasks.push({ id: 'next', requestId: 'next-request', state: 'running', agentTurn: true, cancelRequested: false, attempt: 1, source: { kind: 'project', id: 'project-e2e' }, capability: 'design-generation', requestText: '新生成两张海报', analysisThreadId: 'thread', createdAt: '2026-12-03T00:01:00Z', count: 2, agentEvents: [{ kind: 'generation', at: '2026-12-03T00:01:00Z' }], generationSlots: (['primary', 'composition'] as const).map((id) => ({ id, direction: id, state: 'running', attempt: 1 })), designContext: { version: 1, libraryId: 'library-e2e', projectId: 'project-e2e', brief: '', userMessage: '', baseRevisionId: null, attachmentAssetIds: [], canvas: { width: 1080, height: 1440, currentImageAssetIds: designs.map((design) => design.assetId) } } }); persist();
    }, finishPlacementSlot: (index: number) => {
      const task = tasks.find((entry) => entry.id === 'next')!;
      const slot = task.generationSlots![index]!;
      slot.state = 'completed'; slot.assetId = `new-asset-${index}`;
      designs.push({ id: `new-${index}`, assetId: slot.assetId, projectId: 'project-e2e', sourceTaskId: task.id, sourceConversationTaskId: task.id, title: `图片 ${index + 1}`, width: 1080, height: 1440, createdAt: '2026-12-03T00:01:30Z' });
      if (task.generationSlots!.every((entry) => entry.state === 'completed')) { task.state = 'completed'; task.result = { assetIds: task.generationSlots!.map((entry) => entry.assetId!), imageCount: 2 }; }
      persist();
    } });
  });
  await page.reload();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const stage = page.getByTestId('project-canvas-stage');
  const readStats = () => page.evaluate(() => (window as unknown as { canvasRefreshStats: () => { assetReads: string[]; canvasPolls: number } }).canvasRefreshStats());
  await expect.poll(async () => (await readStats()).assetReads).toEqual(expect.arrayContaining(['asset-0', 'asset-1', 'asset-2']));
  const idle = await readStats();
  await expect.poll(async () => (await readStats()).canvasPolls).toBeGreaterThanOrEqual(idle.canvasPolls + 3);
  expect((await readStats()).assetReads).toEqual(idle.assetReads);
  const readLayout = () => page.evaluate(() => JSON.parse(localStorage.getItem('designhub.e2e.canvas-layout.project-e2e') ?? 'null') as { viewport: { zoom: number; offsetX: number; offsetY: number }; nodes: Record<string, { x: number; y: number }> } | null);
  // Restored viewport is .2: drag the first real image 450px right and 1000px down in canvas coordinates.
  const frame = (await stage.boundingBox())!;
  await page.mouse.move(frame.x + 50 + 108, frame.y + 80 + 144);
  await page.mouse.down();
  await page.mouse.move(frame.x + 50 + 108 + 90, frame.y + 80 + 144 + 200, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await readLayout())?.nodes['old-0']?.y).toBeCloseTo(1000);
  const moved = (await readLayout())!.nodes;
  await page.evaluate(() => (window as unknown as { beginPlacementBatch: () => void }).beginPlacementBatch());
  await expect(stage).toHaveAttribute('data-pending-design-count', '2');
  const generating = await readStats();
  await expect.poll(async () => (await readStats()).canvasPolls).toBeGreaterThanOrEqual(generating.canvasPolls + 3);
  expect((await readStats()).assetReads).toEqual(generating.assetReads);
  await page.screenshot({ path: '/tmp/designhub-placement-pending.png', animations: 'disabled' });
  await page.evaluate(() => (window as unknown as { finishPlacementSlot: (index: number) => void }).finishPlacementSlot(1));
  await expect(stage).toHaveAttribute('data-pending-design-count', '1');
  await expect.poll(async () => (await readLayout())?.nodes['new-1']).toBeTruthy();
  const partial = (await readLayout())!.nodes['new-1'];
  await page.evaluate(() => (window as unknown as { finishPlacementSlot: (index: number) => void }).finishPlacementSlot(0));
  await expect(stage).toHaveAttribute('data-pending-design-count', '0');
  await expect.poll(async () => (await readStats()).assetReads).toEqual(expect.arrayContaining(['new-asset-0', 'new-asset-1']));
  await expect.poll(async () => (await readLayout())?.nodes['new-0']).toBeTruthy();
  const layout = (await readLayout())!;
  for (const id of ['old-0', 'old-1', 'old-2']) expect(layout.nodes[id]).toEqual(moved[id]);
  expect(layout.nodes['new-1']).toEqual(partial);
  const bottom = Math.max(...['old-0', 'old-1', 'old-2'].map((id) => layout.nodes[id]!.y + 1440));
  expect(layout.nodes['new-0']!.y - bottom).toBeGreaterThanOrEqual(173);
  expect(layout.nodes['new-1']!.x - layout.nodes['new-0']!.x - 1080).toBeGreaterThanOrEqual(86);
  expect(layout.nodes['new-1']!.y).toBe(layout.nodes['new-0']!.y);
  await page.screenshot({ path: '/tmp/designhub-placement-results.png', animations: 'disabled' });
  await page.reload();
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  await expect(page.getByRole('button', { name: '在画布中查看 图片 1' })).toHaveCount(2);
  const reloaded = (await readLayout())!;
  for (const id of Object.keys(layout.nodes)) expect(reloaded.nodes[id]).toEqual(layout.nodes[id]);
});
