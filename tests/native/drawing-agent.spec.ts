import { createServer } from 'node:http';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { _electron, expect, test } from 'playwright/test';

test('real drawing IPC plans, draws, checks images and restores its canvas-linked history after reload', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-native-agent-'));
  const libraryPath = join(root, 'library');
  await mkdir(libraryPath);
  const requests: string[] = [];
  const planningRequests: Array<{ textOnly: boolean; editing: boolean; fresh: boolean }> = [];
  const imageRequests: Array<{ path: string; body: string }> = [];
  let latestAssetIds: string[] = [];
  let latestTaskId = '';
  let imageIndex = 0;
  let finishFirstPlan: (() => void) | undefined;
  let firstPlan = true;
  const server = createServer((request, response) => {
    requests.push(request.url ?? '');
    let body = '';
    request.on('data', (chunk) => { body += chunk.toString(); });
    request.on('end', () => {
      if (request.url?.includes('/images/')) {
        imageRequests.push({ path: request.url, body });
        const index = imageIndex++;
        void sharp({ create: { width: 1080, height: 1440, channels: 3, background: ['#a8c5b0', '#a9c6b1', '#aac7b2', '#abc8b3', '#acc9b4'][index % 5]! } }).png().toBuffer().then((bytes) => {
          response.writeHead(200, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ data: [{ b64_json: bytes.toString('base64') }] }));
        });
      } else if (request.url?.includes('/chat/completions')) {
        const payload = JSON.parse(body);
        const messages = payload.messages as Array<{ content: unknown }>;
        const isPlan = typeof messages[0]?.content === 'string' && messages[0].content.includes('drawing agent planner');
        const source = JSON.stringify(messages);
        const userContent = messages.at(-1)?.content;
        const userText = typeof userContent === 'string' ? userContent : Array.isArray(userContent) ? String(userContent[0]?.text) : '';
        const current = /Current message: ([^\n]+)/u.exec(userText)?.[1] ?? '';
        const editing = current.includes('第二张背景再暖一点');
        const fresh = current.includes('另外画一张宇宙飞船');
        const isVisualPlan = userText.startsWith('Visual planning pass');
        if (isPlan) planningRequests.push({ textOnly: !source.includes('image_url'), editing, fresh });
        const count = editing || fresh ? 1 : 3;
        const brief = editing ? '只修改第二张背景为暖色，保留咖啡杯主体' : fresh ? '独立宇宙飞船插画' : '清爽夏日咖啡海报';
        const target = latestAssetIds[1];
        const text = JSON.stringify(isPlan ? { action: editing ? 'edit' : 'generate', contextMode: editing ? 'continue' : 'new', ...(editing ? { relatedTaskId: latestTaskId } : {}), outputCount: count, outputs: Array.from({ length: count }, (_, index) => ({ brief: `${brief}，独立输出 ${index + 1}` })), brief, summary: editing ? '定位上一轮第二张，仅修改背景' : fresh ? '新建一张飞船图，不沿用咖啡海报' : '新建三张独立咖啡海报', checks: [editing ? '背景暖色且主体保留' : fresh ? '飞船主体' : '咖啡主题'], visualContext: { version: 1, items: editing ? [{ assetId: target, roles: ['edit-target'], confidence: 1 }] : [], clarificationRequired: false, ...(editing ? { sizeReferenceAssetId: target } : {}) }, releasedAssetIds: [] } : { verdict: 'passed', summary: '符合本张要求', resultDescription: userText.includes('"roles":["edit-target"]') ? '背景调整为暖色，保留原有主体布局。' : '画面采用浅绿色背景，留白简洁。', issues: [] });
        if (isVisualPlan && !editing) throw new Error('UNEXPECTED_VISUAL_PLAN');
        if (isPlan && payload.stream) {
          const parsed = JSON.parse(text);
          const { summary, ...fields } = parsed;
          const streamedText = JSON.stringify({ summary, ...fields });
          response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
          const frame = (content: string) => response.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
          const summaryEnd = streamedText.indexOf(',"action"');
          let finished = false;
          const finish = () => { if (finished) return; finished = true; frame(streamedText.slice(summaryEnd)); response.end('data: [DONE]\n\n'); };
          frame(streamedText.slice(0, summaryEnd));
          if (firstPlan) { firstPlan = false; finishFirstPlan = finish; }
          else finish();
        } else {
          response.writeHead(200, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }));
        }
      } else { response.writeHead(404); response.end(); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile'), DESIGNHUB_PROVIDER_BASE_URL: `http://127.0.0.1:${address.port}/v1`, DESIGNHUB_PROVIDER_API_KEY: 'local-test-only' } });
  try {
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, libraryPath);
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(window.designhub?.chooseProjectLibrary));
    const binding = await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!();
      if (!library) throw new Error('NO_LIBRARY');
      await api.saveProfile!({ displayName: '作图验证', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: 'Agent 原生验证' });
      if (!project) throw new Error('NO_PROJECT');
      return { libraryId: library.libraryId, projectId: project.projectId };
    });
    await page.reload();
    await page.getByRole('button', { name: '打开项目 Agent 原生验证' }).click();
    requests.splice(0);
    await page.evaluate(async (input) => {
      await window.designhub!.submitConversation!({ ...input, execution: 'drawing-agent', connectionId: 'openai-compatible', message: '生成三张清爽的夏日咖啡海报', defaultImageCount: 1 });
    }, binding);
    const log = page.getByRole('log', { name: '对话记录' });
    const output = log.getByRole('button', { name: /在画布中查看/ });
    await expect(log.getByText('新建三张独立咖啡海报', { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(output).toHaveCount(0);
    await expect(log.locator('.agent-process-spinner').first()).toBeVisible();
    await page.screenshot({ path: '/tmp/designhub-native-streaming.png', animations: 'allow' });
    expect(finishFirstPlan).toBeDefined();
    finishFirstPlan!();
    await expect(output).toHaveCount(3, { timeout: 20000 });
    await output.nth(1).click();
    await expect(output.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await log.getByText('处理过程', { exact: true }).click();
    await expect(log.getByText('保存图片并加入画布').first()).toBeVisible();
    const task = await page.evaluate(async (input) => (await window.designhub!.listTasks!(input.libraryId))!.find((entry) => entry.agentTurn)!, binding);
    expect(task.state).toBe('completed');
    expect(task.result?.text).toContain('已生成 3 张图片');
    expect(task.result?.text).toContain('图片 2：画面采用浅绿色背景，留白简洁。');
    await expect(log.getByText('图片 2：画面采用浅绿色背景，留白简洁。', { exact: true })).toBeVisible();
    await expect(log.locator('.agent-output-review')).toHaveCount(3);
    await expect(log.locator('.agent-output-review[open]')).toHaveCount(0);
    latestAssetIds = task.result!.assetIds!;
    latestTaskId = task.id;
    await page.evaluate(async ({ input, parent }) => {
      await window.designhub!.submitConversation!({ ...input, execution: 'drawing-agent', connectionId: 'openai-compatible', message: '把第二张背景再暖一点', conversationParentTaskId: parent });
    }, { input: binding, parent: task.id });
    await expect(output).toHaveCount(4, { timeout: 20000 });
    expect(task).toMatchObject({ count: 3, agentPlan: { action: 'generate', outputCount: 3 }, generationSlots: [{ review: { verdict: 'passed' } }, {}, {}] });
    const edited = await page.evaluate(async (input) => (await window.designhub!.listTasks!(input.libraryId))!.filter((entry) => entry.agentTurn).at(-1)!, binding);
    expect(edited).toMatchObject({ contextAssetIds: [latestAssetIds[1]], agentPlan: { action: 'edit', contextMode: 'continue' } });
    expect(edited.explicitAssetIds).toEqual([]);
    await expect(log.locator(`[data-turn-id="${edited.id}"] .project-chat-user img`)).toHaveCount(0);
    expect(edited.result?.text).toContain('已完成 1 张图片的修改');
    expect(edited.result?.text).toContain('背景调整为暖色，保留原有主体布局。');
    await page.evaluate(async ({ input, parent }) => {
      await window.designhub!.submitConversation!({ ...input, execution: 'drawing-agent', connectionId: 'openai-compatible', message: '另外画一张宇宙飞船，不使用之前的图', defaultImageCount: 3, conversationParentTaskId: parent });
    }, { input: binding, parent: edited.id });
    await expect(output).toHaveCount(5, { timeout: 20000 });
    expect(requests.filter((path) => path.includes('/images/generations'))).toHaveLength(4);
    expect(requests.filter((path) => path.includes('/images/edits'))).toHaveLength(1);
    expect(planningRequests).toEqual([{ textOnly: true, editing: false, fresh: false }, { textOnly: true, editing: true, fresh: false }, { textOnly: false, editing: true, fresh: false }, { textOnly: true, editing: false, fresh: true }]);
    expect(imageRequests.at(-1)!.body).not.toContain('咖啡');
    for (const assetId of latestAssetIds) expect(await page.evaluate(async ({ input, assetId }) => Boolean(await window.designhub!.readAsset!({ ...input, assetId })), { input: binding, assetId })).toBe(true);
    await page.reload();
    await page.getByRole('button', { name: '打开项目 Agent 原生验证' }).click();
    await expect(log.getByText('生成三张清爽的夏日咖啡海报')).toBeVisible();
    await expect(output).toHaveCount(5);
    await expect(log.getByText('图片 2：画面采用浅绿色背景，留白简洁。', { exact: true })).toBeVisible();
    await expect(log.getByText('背景调整为暖色，保留原有主体布局。', { exact: true })).toBeVisible();
    const restoredTasks = await page.evaluate(async (input) => window.designhub!.listTasks!(input.libraryId), binding);
    expect(restoredTasks!.find((entry) => entry.id === task.id)?.result?.text).toBe(task.result?.text);
    expect(restoredTasks!.find((entry) => entry.id === edited.id)?.explicitAssetIds).toEqual([]);
    await expect(log.locator(`[data-turn-id="${edited.id}"] .project-chat-user img`)).toHaveCount(0);
    await page.screenshot({ path: '/tmp/designhub-agent-native.png', animations: 'disabled' });
  } finally {
    finishFirstPlan?.();
    await app.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(root, { recursive: true, force: true });
  }
});
