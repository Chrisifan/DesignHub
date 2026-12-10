import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { readPsd } from 'ag-psd';
import { _electron, expect, test } from 'playwright/test';
import { preparePsdProviderCanvas } from '../../src/desktop/services/psd-provider-canvas';

test('exports a real layered PSD through Electron IPC and the configured vision/image providers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-native-psd-')); const libraryPath = join(root, 'library');
  await mkdir(libraryPath);
  const square = await sharp({ create: { width: 50, height: 50, channels: 4, background: '#dd3344' } }).png().toBuffer();
  const source = await sharp({ create: { width: 160, height: 120, channels: 4, background: 'white' } }).composite([{ input: square, left: 30, top: 50 }]).png().toBuffer();
  const foreground = await sharp({ create: { width: 160, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: square, left: 30, top: 50 }]).png().toBuffer();
  const clean = await sharp({ create: { width: 160, height: 120, channels: 4, background: 'white' } }).png().toBuffer();
  const backgroundFrame = await preparePsdProviderCanvas(clean); const foregroundFrame = await preparePsdProviderCanvas(foreground);
  const calls: string[] = [];
  const exportVisionCalls: string[] = [];
  let finishAnalysis: (() => void) | undefined;
  const server = createServer((request, response) => {
    let body = ''; request.on('data', (chunk) => { body += chunk.toString(); });
    request.on('end', () => {
      calls.push(request.url ?? '');
      response.writeHead(200, { 'content-type': 'application/json' });
      if (request.url?.includes('/chat/completions')) {
        const review = body.includes('reconstructed layered composite');
        if (review || body.includes('useful, independently editable Photoshop reconstruction')) exportVisionCalls.push(review ? 'review' : 'analysis');
        const result = review ? { issues: [] } : { background: 'plain white', layers: [{ kind: 'image', name: '红色主体', description: 'red square', bounds: { x: .1875, y: .416, width: .3125, height: .417 }, reconstructOcclusion: false }, { kind: 'text', name: '标题', text: 'Hello PSD', bounds: { x: .1, y: .05, width: .8, height: .25 }, font: 'ArialMT', fontSize: .15, color: '#222222', align: 'left' }], warnings: [] };
        const send = () => response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }] }));
        if (!review && body.includes('useful, independently editable Photoshop reconstruction')) finishAnalysis = send;
        else send();
      } else if (request.url?.includes('/images/edits')) {
        const transparent = body.includes('name="background"\r\n\r\ntransparent');
        response.end(JSON.stringify({ data: [{ b64_json: (transparent ? foregroundFrame : backgroundFrame).bytes.toString('base64') }] }));
      } else { response.end('{}'); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile'), DESIGNHUB_PROVIDER_BASE_URL: `http://127.0.0.1:${address.port}/v1`, DESIGNHUB_PROVIDER_API_KEY: 'local-test-only' } });
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, libraryPath);
    const page = await app.firstWindow(); await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    const binding = await page.evaluate(async (bytes) => {
      const api = window.designhub!; const library = await api.chooseProjectLibrary!(); if (!library) throw new Error('NO_LIBRARY');
      await api.saveProfile!({ displayName: 'PSD 验证', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: 'PSD 导出验证' }); if (!project) throw new Error('NO_PROJECT');
      const scope = { libraryId: library.libraryId, projectId: project.projectId };
      const imported = await api.importAssets!({ ...scope, items: [{ name: 'poster.png', mimeType: 'image/png', data: new Uint8Array(bytes) }] });
      const importedAsset = imported?.[0]; if (importedAsset?.status !== 'success') throw new Error('NO_ASSET');
      await api.addProjectDesigns!({ ...scope, designs: [{ id: 'native-poster', assetId: importedAsset.asset.id, sourceTaskId: 'import', title: '测试海报', width: 160, height: 120, createdAt: new Date().toISOString() }] });
      return scope;
    }, [...source]);
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, root);
    await page.reload(); await page.getByRole('button', { name: '打开项目 PSD 导出验证' }).click();
    await page.evaluate((scope) => { void window.designhub!.exportProjectDesign!({ ...scope, requestId: 'native-psd-job', designId: 'native-poster', format: 'psd', chooseDirectory: true, scene: { version: 1, id: 'native-poster', width: 160, height: 120, layers: [] } }).catch(() => undefined); }, binding);
    const panel = page.getByRole('complementary', { name: 'PSD 后台任务' });
    await expect(panel).toContainText('识别背景、主体和文字');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('textbox', { name: '设计需求' }).fill('导出时继续编辑');
    await expect(page.getByRole('textbox', { name: '设计需求' })).toHaveValue('导出时继续编辑');
    await page.getByRole('button', { name: '返回首页', exact: true }).click();
    await expect(page.getByRole('button', { name: '发送并创建项目', exact: true })).toBeVisible();
    await expect(panel).toContainText('识别背景、主体和文字');
    await page.reload();
    await expect(page.getByRole('progressbar', { name: '正在检查启动环境…' })).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(panel).toContainText('识别背景、主体和文字');
    expect(finishAnalysis).toBeDefined(); finishAnalysis!();
    await expect(panel).toContainText('已导出 3 个可编辑图层', { timeout: 15000 });
    const result = await page.evaluate(async (scope) => (await window.designhub!.listPsdExports!(scope.libraryId))?.find((job) => job.requestId === 'native-psd-job')?.result, binding);
    expect(result).toMatchObject({ layerCount: 3, sha256: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    const targetPath = result!.path;
    const psd = readPsd(await readFile(targetPath), { skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    expect(psd).toMatchObject({ width: 160, height: 120 });
    expect(psd.children?.map((layer) => layer.name)).toEqual(['原图（对照）', '背景', '红色主体', '标题']);
    expect(psd.children?.at(-1)?.text?.text).toBe('Hello PSD');
    expect(await page.evaluate(async (scope) => window.designhub!.getPsdExportProgress!({ ...scope, requestId: 'native-psd-job' }), binding)).toMatchObject({ stage: 'completed' });
    expect(await page.evaluate(async (scope) => window.designhub!.listExportHistory!(scope.libraryId, scope.projectId), binding)).toContainEqual(expect.objectContaining({ format: 'psd', targetPath, status: 'success' }));
    expect(calls.filter((url) => url.includes('/images/edits'))).toHaveLength(2);
    expect(exportVisionCalls).toEqual(['analysis', 'review']);
    await panel.getByRole('button', { name: '完成', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('button', { name: '打开项目 PSD 导出验证' })).toBeVisible();
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(async (scope) => window.designhub!.listPsdExports!(scope.libraryId), binding)).toEqual([]);
    expect(await page.evaluate(async (scope) => window.designhub!.listExportHistory!(scope.libraryId, scope.projectId), binding)).toContainEqual(expect.objectContaining({ format: 'psd', targetPath, status: 'success' }));
    await page.getByRole('button', { name: '打开项目 PSD 导出验证' }).click();
    const log = page.getByRole('log', { name: '对话记录' });
    await expect(log.getByRole('link', { name: '分层 PSD' })).toBeVisible();
    expect(await page.evaluate(async (scope) => window.designhub!.listToolActivities!(scope), binding)).toContainEqual(expect.objectContaining({ id: 'native-psd-job', state: 'completed', path: targetPath }));
    await page.getByRole('button', { name: '返回首页', exact: true }).click();

    await app.evaluate(({ dialog }) => { dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] }); });
    await page.evaluate(async (scope) => window.designhub!.exportProjectDesign!({ ...scope, requestId: 'native-cancelled-job', designId: 'native-poster', format: 'psd', chooseDirectory: true, scene: { version: 1, id: 'native-poster', width: 160, height: 120, layers: [] } }), binding);
    await expect(panel).toContainText('已取消导出');
    await panel.getByRole('button', { name: '完成', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('progressbar', { name: '正在检查启动环境…' })).toBeVisible();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('button', { name: '打开项目 PSD 导出验证' })).toBeVisible();
    await expect(panel).toHaveCount(0);
    expect(await page.evaluate(async (scope) => window.designhub!.listPsdExports!(scope.libraryId), binding)).toEqual([]);
  } finally { finishAnalysis?.(); await app.close(); await new Promise<void>((resolve) => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});
