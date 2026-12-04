import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron, expect, test } from 'playwright/test';

test('stops real streamed planning and result downloads without publishing late images', async () => {
  test.setTimeout(60_000);
  const root = await mkdtemp(join(tmpdir(), 'designhub-native-cancel-'));
  const libraryPath = join(root, 'library');
  await mkdir(libraryPath);
  let mode: 'planning' | 'download' = 'planning';
  let planningStarted = false;
  let planningClosed = false;
  let downloadStarted = false;
  let downloadClosed = false;
  let imageRequests = 0;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk.toString(); });
    request.on('end', () => {
      if (request.url === '/result.png') {
        downloadStarted = true;
        response.on('close', () => { downloadClosed = true; });
        response.writeHead(200, { 'Content-Type': 'image/png' });
        response.write(Buffer.from([137, 80, 78, 71]));
      } else if (request.url?.includes('/images/')) {
        imageRequests++;
        const address = server.address() as { port: number };
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ data: [{ url: `http://127.0.0.1:${address.port}/result.png` }] }));
      } else if (request.url?.includes('/chat/completions')) {
        const payload = JSON.parse(body);
        if (mode === 'planning') {
          response.writeHead(200, { 'Content-Type': 'text/event-stream' });
          planningStarted = true;
          response.on('close', () => { planningClosed = true; });
          response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '{"summary":"开始规划' } }] })}\n\n`);
        } else {
          const plan = { action: 'generate', contextMode: 'new', outputCount: 1, outputs: [{ brief: '一张蓝色海报' }], brief: '一张蓝色海报', summary: '绘制蓝色海报', checks: ['蓝色'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] };
          if (payload.stream) {
            response.writeHead(200, { 'Content-Type': 'text/event-stream' });
            response.end(`data: ${JSON.stringify({ choices: [{ delta: { content: JSON.stringify(plan) } }] })}\n\ndata: [DONE]\n\n`);
          } else {
            response.writeHead(200, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }));
          }
        }
      } else { response.writeHead(404); response.end(); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile'), DESIGNHUB_PROVIDER_BASE_URL: `http://127.0.0.1:${address.port}/v1`, DESIGNHUB_PROVIDER_API_KEY: 'local-test-only' } });
  let closed = false;
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, libraryPath);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    const binding = await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!();
      if (!library) throw new Error('NO_LIBRARY');
      await api.saveProfile!({ displayName: '取消验证', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: '取消链路验证' });
      if (!project) throw new Error('NO_PROJECT');
      return { libraryId: library.libraryId, projectId: project.projectId };
    });
    await page.reload();
    await page.getByRole('button', { name: '打开项目 取消链路验证' }).click();
    const submit = () => page.evaluate(async (input) => (await window.designhub!.submitConversation!({ ...input, execution: 'drawing-agent', connectionId: 'openai-compatible', message: '画一张蓝色海报', defaultImageCount: 1 }))!.id, binding);
    const state = (id: string) => page.evaluate(async ({ binding, id }) => (await window.designhub!.listTasks!(binding.libraryId))!.find((task) => task.id === id)?.state, { binding, id });
    const firstId = await submit();
    await expect.poll(() => planningStarted).toBe(true);
    await page.evaluate(async ({ libraryId, port }) => {
      await window.designhub!.saveProviderConfig!({ connectionId: 'openai-compatible', config: { conversation: { baseUrl: `http://127.0.0.1:${port}/v1`, models: {} }, image: { baseUrl: `http://127.0.0.1:${port}/v1`, imageTransport: 'images', models: {} } } });
      await window.designhub!.listTasks!(libraryId);
    }, { libraryId: binding.libraryId, port: address.port });
    expect(await state(firstId)).toBe('running');
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await expect.poll(() => state(firstId)).toBe('cancelled');
    await expect.poll(() => planningClosed).toBe(true);
    expect(imageRequests).toBe(0);
    mode = 'download';
    const secondId = await submit();
    await expect.poll(() => downloadStarted).toBe(true);
    await page.getByRole('button', { name: '停止', exact: true }).click();
    await expect.poll(() => state(secondId)).toBe('cancelled');
    await expect.poll(() => downloadClosed).toBe(true);
    expect(imageRequests).toBe(1);
    expect(await page.evaluate(async (input) => (await window.designhub!.getProjectMetadata!(input.libraryId, input.projectId))?.designs ?? [], binding)).toEqual([]);
    await expect(page.getByRole('button', { name: /在画布中查看/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '停止', exact: true })).toHaveCount(0);
    await expect(page.getByRole('alert').getByText('已停止', { exact: true })).toHaveCount(2);
    await expect(page.locator('.agent-process-spinner')).toHaveCount(0);
    await page.screenshot({ path: '/tmp/designhub-native-task-cancellation.png', animations: 'disabled' });
    await page.reload();
    await expect.poll(() => state(secondId)).toBe('cancelled');
    expect(await state(firstId)).toBe('cancelled');
    await page.getByRole('button', { name: '打开项目 取消链路验证' }).click();
    mode = 'planning';
    planningClosed = false;
    const switchingId = await submit();
    await expect(page.getByRole('button', { name: '停止', exact: true })).toBeVisible();
    const nextLibrary = join(root, 'second-library');
    await mkdir(nextLibrary);
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, nextLibrary);
    await page.evaluate(async () => window.designhub!.chooseProjectLibrary!());
    await expect.poll(() => planningClosed).toBe(true);
    const stored = JSON.parse(await readFile(join(libraryPath, '.designhub', 'tasks.json'), 'utf8')) as Array<{ id: string; state: string }>;
    expect(stored.find((task) => task.id === switchingId)?.state).toBe('cancelled');
    expect(stored.map((task) => task.id)).toEqual([firstId, secondId, switchingId]);
    planningStarted = false;
    planningClosed = false;
    const quittingId = await page.evaluate(async () => {
      const library = await window.designhub!.getProjectLibraryStatus!();
      if (library?.state !== 'ready') throw new Error('NO_LIBRARY');
      const project = await window.designhub!.createProjectContainer!({ libraryId: library.library.libraryId, operationId: crypto.randomUUID(), name: '退出收尾' });
      const task = await window.designhub!.submitConversation!({ libraryId: library.library.libraryId, projectId: project!.projectId, execution: 'drawing-agent', connectionId: 'openai-compatible', message: '画蓝色海报' });
      return task!.id;
    });
    await expect.poll(() => planningStarted).toBe(true);
    await app.close();
    closed = true;
    await expect.poll(() => planningClosed).toBe(true);
    const afterQuit = JSON.parse(await readFile(join(nextLibrary, '.designhub', 'tasks.json'), 'utf8')) as Array<{ id: string; state: string }>;
    expect(afterQuit.find((task) => task.id === quittingId)?.state).toBe('cancelled');
  } finally {
    if (!closed) await app.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
