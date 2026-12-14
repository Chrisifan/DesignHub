import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { _electron, expect, test } from 'playwright/test';

test('steers planning and in-flight generation through one conversation and restores the result', async () => {
  test.setTimeout(60000);
  const root = await mkdtemp(join(tmpdir(), 'designhub-native-run-'));
  const library = join(root, 'library'); const output = join(root, 'output');
  await mkdir(library); await mkdir(output);
  const png = await sharp(Buffer.from('<svg width="400" height="200"><rect width="400" height="200" fill="#3482ab"/><text x="20" y="110" font-family="Arial" font-size="44" fill="white">BLUE POSTER</text></svg>')).png().toBuffer();
  let planning = 0; let images = 0;
  let releasePlan: (() => void) | undefined;
  const planningRequests: string[] = [];
  let releaseImage: (() => void) | undefined;
  let releaseReplyNext: (() => void) | undefined;
  let releaseReplyEnd: (() => void) | undefined;
  const replyStart = '海报已经生成，';
  const replyText = `${replyStart}标题和蓝色构图已经保留，画面使用清晰的层次，导出文件也已保存。`;
  const steps = [
    { id: 'draw', tool: 'generate-image', params: { prompt: 'Blue product poster', width: 400, height: 200 } },
    { id: 'resize', tool: 'resize', params: { sourceStepId: 'draw', toolParams: { width: 800, height: 400 } }, dependsOn: ['draw'] },
    { id: 'inspect', tool: 'inspect-image', params: { sourceStepId: 'resize', width: 800, height: 400, brief: 'Blue product poster', text: ['BLUE POSTER'] }, dependsOn: ['resize'] },
    { id: 'export', tool: 'export-image', params: { sourceStepId: 'resize', format: 'png' }, dependsOn: ['inspect'] },
  ];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += String(chunk); });
    request.on('end', () => {
      if (request.url?.includes('/images/')) { response.writeHead(200, { 'Content-Type': 'application/json' }); images++; const finishImage = () => response.end(JSON.stringify({ data: [{ b64_json: png.toString('base64') }] })); releaseImage = finishImage; return; }
      const input = JSON.parse(body);
      if (input.tools) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        planningRequests.push(JSON.stringify(input));
        const sequence = planning++;
        const proposed = sequence === 0 ? [{ id: 'obsolete-intro', tool: 'discuss', params: { purpose: 'progress', message: '先梳理画面主体与标题层级。' } }, { id: 'obsolete-red', tool: 'generate-image', params: { prompt: 'Red poster' } }] : sequence === 1 ? [steps[0], { id: 'stale-size', tool: 'resize', params: { sourceStepId: 'draw', toolParams: { width: 600, height: 300 } }, dependsOn: ['draw'] }] : sequence === 2 ? steps.slice(1) : sequence === 3 ? [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply', message: replyText } }] : [{ id: `followup-${sequence}`, tool: 'discuss', params: { purpose: 'reply', message: `已记录后续要求 ${sequence}。` } }];
        const finishPlan = () => { if (!response.destroyed) response.end(`data: ${JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: `plan-${sequence}`, type: 'function', function: { name: 'propose_steps', arguments: JSON.stringify({ steps: proposed }) } }] }, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`); };
        if (sequence === 0 || sequence === 3) {
          const args = JSON.stringify({ steps: proposed });
          const text = sequence === 0 ? '先梳理画面主体与标题层级。' : replyText;
          const firstEnd = args.indexOf(text) + (sequence === 0 ? text.length : replyStart.length);
          const sendDelta = (fragment: string, first = false) => { if (!response.destroyed) response.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, ...(first ? { id: `plan-${sequence}`, type: 'function' } : {}), function: { ...(first ? { name: 'propose_steps' } : {}), arguments: fragment } }] } }] })}\n\n`); };
          const finish = () => { if (!response.destroyed) response.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`); };
          sendDelta(args.slice(0, firstEnd), true);
          const finishInitial = () => { sendDelta(args.slice(firstEnd)); finish(); };
          if (sequence === 0) releasePlan = finishInitial;
          else {
            const textEnd = args.indexOf(text) + text.length;
            const nextReply = () => {
              let cursor = firstEnd;
              const advance = () => {
                const end = Math.min(cursor + 4, textEnd);
                sendDelta(args.slice(cursor, end)); cursor = end;
                if (cursor < textEnd && !response.destroyed) setTimeout(advance, 40);
              };
              advance();
            };
            const finishReply = () => { sendDelta(args.slice(textEnd)); finish(); };
            releaseReplyNext = nextReply;
            releaseReplyEnd = finishReply;
          }
          return;
        }
        finishPlan();
      } else { response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ verdict: 'passed', summary: 'Blue composition matches', issues: [] }) } }] })); }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  const app = await _electron.launch({ ...(process.env.DESIGNHUB_PACKAGED_APP_PATH ? { executablePath: process.env.DESIGNHUB_PACKAGED_APP_PATH, args: [] } : { args: ['.'] }), env: { ...process.env, DESIGNHUB_TEST_USER_DATA: join(root, 'profile'), DESIGNHUB_PROVIDER_BASE_URL: `http://127.0.0.1:${port}/v1`, DESIGNHUB_PROVIDER_API_KEY: 'local-test-only' } });
  try {
    await app.evaluate(({ dialog }, paths) => { let count = 0; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [count++ ? paths.output : paths.library] }); }, { output, library });
    const page = await app.firstWindow();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.waitForFunction(() => Boolean(window.designhub?.sendAgentMessage));
    const scope = await page.evaluate(async () => {
      const api = window.designhub!;
      const library = await api.chooseProjectLibrary!();
      if (!library) throw new Error('LIBRARY_REQUIRED');
      await api.saveProfile!({ displayName: 'Agent test', onboarding: { profileCompleted: true, modelStepCompleted: true } });
      const project = await api.createProjectContainer!({ libraryId: library.libraryId, operationId: crypto.randomUUID(), name: 'Native Design Agent' });
      if (!project) throw new Error('PROJECT_REQUIRED');
      await api.saveAgentSettings!({ enabled: false, toolMode: 'native', providerId: 'openai-compatible', search: { enabled: false, baseUrl: 'https://api.tavily.com' } });
      return { libraryId: library.libraryId, projectId: project.projectId };
    });
    await page.reload();
    await page.getByRole('button', { name: '打开项目 Native Design Agent' }).click();
    const composer = page.getByRole('textbox', { name: '设计需求' });
    await expect(page.getByText('设计 Agent', { exact: true })).toHaveCount(0);
    await composer.fill('Create red product poster');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => planning).toBe(1);
    await expect(page.getByText('先梳理画面主体与标题层级。', { exact: true })).toBeVisible();
    await expect(page.getByText('思考中', { exact: true })).toBeVisible();
    await expect(page.getByText('验收结果 · 未验证')).toHaveCount(0);
    await page.screenshot({ path: '/tmp/designhub-conversation-native-thinking.png' });
    expect(images).toBe(0);
    await composer.fill('Change direction: use blue instead of red');
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect.poll(() => images).toBe(1);
    await expect(page.getByText('生成图片', { exact: true })).toBeVisible();
    await expect(page.getByText('生成图片', { exact: true })).toHaveCSS('animation-name', 'agent-progress-sweep');
    await expect(page.getByText('生成图片', { exact: true })).toHaveCSS('animation-duration', '4.8s');
    await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '1');
    await page.screenshot({ path: '/tmp/designhub-feedback-canvas-placeholder.png' });
    expect(planningRequests[1]).toContain('Change direction: use blue instead of red');
    releasePlan!();
    await composer.fill('Resize to 800x400, inspect BLUE POSTER and export PNG');
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await expect(page.getByText('已收到补充要求，当前操作完成后采用新方向。')).toBeVisible();
    await expect(page.getByText('生成图片', { exact: true })).toBeVisible();
    await page.screenshot({ path: '/tmp/designhub-conversation-native-tool.png' });
    expect(images).toBe(1);
    releaseImage!();
    const run = (await page.evaluate((scope) => window.designhub!.listAgentRuns!(scope), scope))![0]!;
    await page.getByRole('button', { name: '选择导出目录', exact: true }).click({ timeout: 20000 });
    const partialReply = page.getByText(replyStart, { exact: true });
    await expect(partialReply).toBeVisible();
    expect(await partialReply.evaluate((element) => Boolean(element.closest('.agent-turn-process')))).toBe(false);
    await expect(page.locator('.conversation-run__process').last()).not.toHaveAttribute('open');
    await page.screenshot({ path: '/tmp/designhub-conversation-stream-reply-first.png' });
    await page.evaluate(() => {
      const samples: Array<{ text: string; at: number }> = [];
      const response = document.querySelector('.project-chat-turn:last-child .conversation-run-response')!;
      const collect = () => {
        const text = response.querySelector('.conversation-run__run > .workbench-analysis-panel__markdown')?.textContent ?? '';
        if (text && text !== samples.at(-1)?.text) samples.push({ text, at: performance.now() });
        response.setAttribute('data-stream-samples', JSON.stringify(samples));
      };
      const observer = new MutationObserver(collect);
      observer.observe(response, { childList: true, subtree: true, characterData: true });
      collect();
    });
    releaseReplyNext!();
    await expect(page.getByText(replyText, { exact: true })).toBeVisible();
    const beforeFinish = (await page.evaluate((scope) => window.designhub!.listAgentRuns!(scope), scope))![0]!;
    expect(beforeFinish.state).toBe('running');
    expect(beforeFinish.steps.some((step) => step.id === 'answer')).toBe(false);
    const samples: Array<{ text: string; at: number }> = JSON.parse((await page.locator('.project-chat-turn').last().locator('.conversation-run-response').getAttribute('data-stream-samples'))!);
    expect(samples.length).toBeGreaterThanOrEqual(5);
    const intervals = samples.slice(1).map((sample, index) => sample.at - samples[index]!.at).sort((a, b) => a - b);
    expect(intervals[Math.floor(intervals.length / 2)]).toBeLessThan(180);
    await writeFile(`/tmp/designhub-oneloop-stream-timing${process.env.DESIGNHUB_PACKAGED_APP_PATH ? '-packaged' : ''}.json`, JSON.stringify({ samples, medianIntervalMs: intervals[Math.floor(intervals.length / 2)] }, null, 2));
    await page.locator('.conversation-run__process').last().locator('summary').click();
    await expect(page.locator('.conversation-run__process').last()).toHaveAttribute('open');
    releaseReplyEnd!();
    await expect.poll(async () => page.evaluate(async ({ scope, id }) => (await window.designhub!.listAgentRuns!(scope))?.find((run) => run.id === id)?.state, { scope, id: run.id }), { timeout: 20000 }).toBe('completed');
    const completed = await page.evaluate(async ({ scope, id }) => (await window.designhub!.listAgentRuns!(scope))!.find((run) => run.id === id)!, { scope, id: run!.id });
    expect(completed.budget.used.imageCalls).toBe(1);
    expect(completed.budget.used.toolExecutions).toBe(6);
    await expect(page.getByTestId('project-canvas-stage')).toHaveAttribute('data-pending-design-count', '0');
    await expect(page.getByText(replyText, { exact: true })).toHaveCount(1);
    expect(planning).toBe(4);
    expect(completed.steps.some((step) => ['stale-size', 'obsolete-red'].includes(step.id))).toBe(false);
    expect(completed.messages?.map((message) => message.text)).toEqual(['Create red product poster', 'Change direction: use blue instead of red', 'Resize to 800x400, inspect BLUE POSTER and export PNG']);
    expect(completed.steps.filter((step) => step.taskIds?.length)).toHaveLength(2);
    expect(images).toBe(1);
    const files = await readdir(output);
    expect(files).toHaveLength(1);
    expect(await sharp(await readFile(join(output, files[0]!))).metadata()).toMatchObject({ width: 800, height: 400, format: 'png' });
    // Continuous user conversation must not exhaust a lifetime 12-tool allowance.
    for (let index = 0; index < 13; index++) {
      await composer.fill(`Keep the layout, add note ${index}`);
      await page.getByRole('button', { name: '发送', exact: true }).click();
      await expect(page.getByText(`已记录后续要求 ${index + 4}。`, { exact: true })).toBeVisible();
    }
    await expect.poll(async () => (await page.evaluate((scope) => window.designhub!.listAgentRuns!(scope), scope))?.[0]?.state).toBe('completed');
    const continued = (await page.evaluate((scope) => window.designhub!.listAgentRuns!(scope), scope))![0]!;
    expect(continued.budget.used.toolExecutions).toBe(19);
    expect(continued.state).toBe('completed');
    expect(continued.approvals.some((approval) => approval.state === 'pending')).toBe(false);
    expect(images).toBe(1);
    await page.reload();
    const restored = await page.evaluate(async ({ scope, id }) => (await window.designhub!.listAgentRuns!(scope))!.find((run) => run.id === id), { scope, id: run!.id });
    expect(restored).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(images).toBe(1);
    await page.getByRole('button', { name: '打开项目 Native Design Agent' }).click();
    await expect(page.getByText('Change direction: use blue instead of red', { exact: true })).toBeVisible();
    await expect(page.getByText('Resize to 800x400, inspect BLUE POSTER and export PNG', { exact: true })).toBeVisible();
    const log = page.getByRole('log', { name: '对话记录' });
    for (const label of ['接受此结果', '部分完成', '检查结果', '继续', '任务详情', '预算与消耗', '记住的要求']) await expect(log.getByText(label, { exact: true })).toHaveCount(0);
    await expect(page.getByText('设计 Agent', { exact: true })).toHaveCount(0);
    expect(pageErrors).toEqual([]);
    await page.getByRole('textbox', { name: '设计需求' }).fill('Keep the current title');
    await expect(page.getByRole('button', { name: '发送', exact: true })).toBeEnabled();
    await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))); });
    await page.screenshot({ path: '/tmp/designhub-conversation-native-light.png', fullPage: true });
    await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'dark'); });
    await page.screenshot({ path: '/tmp/designhub-conversation-native-dark.png', fullPage: true });
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.screenshot({ path: '/tmp/designhub-conversation-native-1024.png', fullPage: true });
    await page.getByRole('button', { name: '打开用户菜单', exact: true }).click();
    await page.getByRole('menuitem', { name: '设置', exact: true }).click();
    await page.getByText('对话与搜索设置', { exact: true }).click();
    const settings = page.getByRole('region', { name: '对话与搜索', exact: true });
    await expect(settings).toBeVisible();
    await settings.scrollIntoViewIfNeeded();
    await expect(settings.getByRole('button', { name: '保存设置', exact: true })).toBeEnabled();
    await page.screenshot({ path: '/tmp/designhub-conversation-settings.png', fullPage: true });
  } finally { releasePlan?.(); releaseImage?.(); releaseReplyNext?.(); releaseReplyEnd?.(); server.closeAllConnections(); await app.close(); await new Promise<void>((resolve) => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});
