// @vitest-environment node
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from '../storage/project-library-store';
import { createAgentCheckpointStore } from '../storage/agent-checkpoints';
import { loadTaskState, saveTaskState } from '../storage/task-store';
import { transformImageBytes } from '../../features/image-tools/local-codec';
import { createAgentRunStore } from '../storage/agent-runs';
import { designAgentChannels } from '../ipc/design-agent-channels';
import { registerDesignAgentHandlers } from '../ipc/register-design-agent';
import { createProjectStore } from '../storage/project-store';
import { createAssetStore } from '../storage/asset-store';
import { createAgentRunRuntime } from '../../features/agent/run-runtime';
import { createAgentTaskService } from '../../features/agent/task-service';
import { createTaskRuntime } from '../../features/tasks/runtime';
import { createAgentExportService } from './agent-export';
import { createDesignAgentService } from './design-agent-service';
import { normalizeProviderImageResults } from './task-service-factory';
import type { ChatStreamEvent, OpenAICompatibleAdapter } from '../../features/providers/adapter';
import type { AgentRun, AgentRunMessage } from '../../features/agent/run-model';
import type { EvidenceSource } from '../../features/agent/evidence';
import type { ProviderConnectionId } from '../../features/providers/config';
import type { AgentDiagnostic } from '../../features/agent/diagnostics';
import { resolveAgentContext, type ResolvedAgentContext } from '../../features/agent/context-policy';
import { defaultAgentSettings } from '../../platform/agent-contracts';
import { estimatePlannerTokens } from '../../features/agent/context-budget';

vi.mock('node:dns/promises', () => ({ lookup: async () => [{ address: '1.1.1.1', family: 4 }] }));

const singleTool = (name: string, params: Record<string, unknown>) => ({ text: '', cost: null, toolCalls: [{ id: 'call', type: 'function' as const, function: { name, arguments: JSON.stringify(params) } }] });

const gatedStream = (first: ChatStreamEvent, gate: Promise<void>, last?: ChatStreamEvent): AsyncIterable<ChatStreamEvent> => ({
  [Symbol.asyncIterator]: () => {
    let index = 0;
    return { next: async () => {
      if (index++ === 0) return { done: false, value: first };
      await gate;
      if (index === 2 && last) return { done: false, value: last };
      return { done: true, value: undefined };
    } };
  },
});

const fixture = async (settings: { realExports?: boolean; durableTasks?: boolean; realResize?: boolean; normalizeImageResult?: Parameters<typeof createAgentTaskService>[0]['normalizeImageResult']; planningContext?: ResolvedAgentContext; failImportOnce?: boolean; generatedPersistenceFailures?: number; downloadGeneratedImage?: () => Promise<void>; enabled?: boolean; toolMode?: 'native' | 'structured'; providerId?: ProviderConnectionId; searchEnabled?: boolean; searchCredential?: string; nativeSearch?: (input: { connectionId: ProviderConnectionId; query: string; signal?: AbortSignal }) => Promise<EvidenceSource[]>; context?: { maxInputTokens: number; modelContextTokens: number; reservedOutputTokens: number }; recognize?: (bytes: Uint8Array) => Promise<{ text: string; confidence: number }> } = {}) => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-orchestration-'));
  const workspace = await initializeProjectLibrary(root);
  const libraryId = workspace.library.libraryId;
  const projects = createProjectStore(workspace);
  const { projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'Agent' });
  const assets = createAssetStore(workspace);
  const image = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 1, g: 2, b: 3, alpha: 0.5 } } }).png().toBuffer();
  const corrected = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#abcdef' } }).jpeg().toBuffer();
  const imported = await assets.importAssets({ libraryId, projectId, items: [{ name: 'product.png', mimeType: 'image/png', data: image }] });
  const sourceAssetId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
  const imageCalls: string[] = [];
  let failedImport = false;
  let generatedPersistenceFailures = 0;
  const adapter: OpenAICompatibleAdapter = {
    capabilities: ['conversation', 'vision-analysis', 'image-generation', 'image-editing'],
    chat: async () => ({ text: 'Ready.', cost: null }),
    streamChat: (request, signal) => ({ [Symbol.asyncIterator]: () => {
      let done = false;
      return { next: async () => {
        if (done) return { done: true as const, value: undefined };
        done = true;
        const response = await adapter.chat(request, signal);
        return { done: false as const, value: { text: response.text, toolCalls: response.toolCalls } };
      } };
    } }),
    analyzeVision: async () => ({ text: '{"verdict":"passed","summary":"Visible requirements match","issues":[]}', cost: null }),
    generateImage: async () => { imageCalls.push('generate'); return { images: [{ base64: image.toString('base64'), mimeType: 'image/png' }], cost: null }; },
    editImage: async (input) => { imageCalls.push(input.tool ?? 'edit'); return { images: input.tool ? [{ base64: image.toString('base64'), mimeType: 'image/png' }] : [{ base64: corrected.toString('base64'), mimeType: 'image/jpeg' }], cost: null }; },
  };
  const taskCheckpoints = createAgentCheckpointStore(workspace);
  const buildTasks = async () => createAgentTaskService({
    runtime: createTaskRuntime(settings.durableTasks ? {
      initialTasks: await loadTaskState(workspace, libraryId),
      persist: async tasks => { await saveTaskState(workspace, libraryId, tasks); },
    } : {}),
    ...(settings.durableTasks ? { saveCheckpoint: taskCheckpoints.save, loadCheckpoint: taskCheckpoints.load } : {}),
    resolveAdapter: async () => adapter, loadSourceImage: async ({ assetId }) => { const bytes = await assets.readAsset({ libraryId, projectId, assetId }); return bytes ? new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' }) : null; }, loadMaskImage: async ({ assetId }) => { const bytes = await assets.readAsset({ libraryId, projectId, assetId }); return bytes ? new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' }) : null; }, normalizeImageResult: settings.normalizeImageResult ?? (async (_input, images) => { await settings.downloadGeneratedImage?.(); return [...images]; }), executeLocalImageTool: async (input) => {
    const resized = settings.realResize ? await transformImageBytes(new Uint8Array(await input.image.arrayBuffer()), 'resize', input.toolParams ?? {}) : image;
    return { images: [{ base64: Buffer.from(resized).toString('base64'), mimeType: 'image/png' }], cost: null };
  }, persistGeneratedImages: async ({ images }) => {
    if (generatedPersistenceFailures < (settings.generatedPersistenceFailures ?? 0)) { generatedPersistenceFailures++; throw new Error('GENERATED_IMAGE_DOWNLOAD_TIMEOUT'); }
    if (settings.failImportOnce && !failedImport) { failedImport = true; throw new Error('LOCAL_STORAGE_WRITE_FAILED'); }
    const results = await assets.importAssets({ libraryId, projectId, items: images.map((output) => ({ name: output.mimeType === 'image/jpeg' ? 'result.jpg' : 'result.png', mimeType: output.mimeType ?? 'image/png', data: Buffer.from(output.base64!, 'base64') })) });
    return results.flatMap((result) => result.status === 'success' ? [result.asset.id] : []);
  }, persistProjectDesigns: async ({ designs }) => { await projects.addProjectDesigns({ libraryId, projectId, designs }); } });
  let taskService = await buildTasks();
  const restartTasks = async () => { await taskService.shutdown(); taskService = await buildTasks(); };
  const exported: string[] = [];
  const diagnostics: AgentDiagnostic[] = [];
  const outputDirectory = join(root, 'exports');
  const exportCheckpoints = createAgentCheckpointStore(workspace);
  const localExport = settings.realExports ? createAgentExportService({
    getDirectory: () => realpath(outputDirectory),
    loadImage: (projectId, assetId) => assets.readAsset({ libraryId, projectId, assetId }),
    saveReceipt: exportCheckpoints.save, loadReceipt: exportCheckpoints.load,
  }) : undefined;
  if (localExport) await mkdir(outputDirectory);
  const reopen = (handle = workspace) => createDesignAgentService({ workspace: handle, taskService, resolveAdapter: async () => adapter, resolvePlanningContext: settings.planningContext ? async () => ({ adapter, context: settings.planningContext! }) : undefined, loadSettings: async () => ({ context: settings.context, enabled: settings.enabled ?? true, toolMode: settings.toolMode ?? 'native', providerId: settings.providerId ?? 'openai-compatible', search: { enabled: settings.searchEnabled ?? false, baseUrl: 'https://api.tavily.com' } }), getCredential: async () => settings.searchCredential ?? null, nativeSearch: settings.nativeSearch, recognize: settings.recognize, onDiagnostic: event => { diagnostics.push(event); }, exportImage: async ({ run, step, assetId, format, signal }) => {
    exported.push(assetId);
    return localExport ? localExport.export({ projectId, runId: run.id, stepId: step.id, assetId, format, signal })
      : { id: `export-${exported.length}`, path: '/chosen/output.png' };
  }, verifyExport: localExport && (({ run, step, assetId, format, id, path }) =>
    localExport.verify({ projectId, runId: run.id, stepId: step.id, assetId, format, id, path })) });
  const service = await reopen();
  const latestOutputStepId = () => {
    const current = service.runtime.list(projectId)[0]!;
    const output = [...current.artifacts].reverse().find((artifact) => artifact.kind === 'image' && artifact.sourceTaskId
      && current.steps.some((step) => step.id === artifact.sourceStepId && step.state === 'completed' && step.messageId === current.messages?.at(-1)?.id));
    if (!output?.sourceStepId) throw new Error('Expected a staged image before the next planner turn');
    return output.sourceStepId;
  };
  const inspectLatestOutput = (criteria: Record<string, unknown> = {}) => async () =>
    singleTool('inspect-image', { sourceStepId: latestOutputStepId(), purpose: 'output', ...criteria });
  return { service, assets, restartTasks, latestOutputStepId, inspectLatestOutput, reopen, workspace, libraryId, projectId, sourceAssetId, projects, imageCalls, exported, diagnostics, taskService, adapter, root, close: async () => { await service.runtime.shutdown(); await taskService.shutdown(); workspace.close(); await rm(root, { recursive: true, force: true }); } };
};


it('uses each poster’s own copy for generation, inspection and correction', async () => {
  const copies = ['春日限定', '秋日新声', '秋日新品'];
  const recognize = vi.fn(async () => ({ text: copies.shift() ?? '', confidence: 99 }));
  const f = await fixture({ recognize });
  try {
    const image = async (background: string) => ({ images: [{ base64: (await sharp({ create: { width: 20, height: 20, channels: 3, background } }).png().toBuffer()).toString('base64'), mimeType: 'image/png' }], cost: null });
    const generate = vi.fn(f.adapter.generateImage!).mockImplementationOnce(() => image('blue')).mockImplementationOnce(() => image('red'));
    const edit = vi.fn(f.adapter.editImage!);
    const vision = vi.fn(f.adapter.analyzeVision);
    f.adapter.generateImage = generate;
    f.adapter.editImage = edit;
    f.adapter.analyzeVision = vision;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: '画两张有不同标题的海报' }))
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: '画第二张海报' }))
      .mockResolvedValue({ text: '两张海报已完成。', cost: null });
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '做两张海报，第一张标题「春日限定」，第二张标题「秋日新品」' });
    await f.service.runtime.flush();
    const run = f.service.runtime.get(started.id)!;
    const [first, second] = run.steps.filter(step => step.tool === 'generate-image');
    expect(run.state).toBe('completed');
    expect(generate).toHaveBeenCalledTimes(2);
    expect(generate.mock.calls[0]![0].prompt).toContain('春日限定');
    expect(generate.mock.calls[0]![0].prompt).not.toContain('秋日新品');
    expect(generate.mock.calls[1]![0].prompt).toContain('秋日新品');
    expect(vision.mock.calls[0]![0].prompt).not.toContain('秋日新品');
    expect(vision.mock.calls[1]![0].prompt).not.toContain('春日限定');
    expect(recognize).toHaveBeenCalledTimes(3);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0]![0].prompt).not.toContain('春日限定');
    expect(run.steps.find(step => step.tool === 'edit-image')).toMatchObject({ deliverySlotId: second!.deliverySlotId, params: { sourceAssetId: run.artifacts.find(artifact => artifact.sourceStepId === second!.id)?.assetId } });
    expect(run.plan?.items[0]?.artifactId).toBe(run.artifacts.find(artifact => artifact.sourceStepId === first!.id)?.id);
  } finally { await f.close(); }
});

it('asks for the text mapping before submitting an ambiguous image request', async () => {
  const f = await fixture();
  try {
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '做三张海报，标题分别写「春日限定」和「秋日新品」' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_DELIVERY_TEXT_AMBIGUOUS' });
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('delivers one four-panel file and preserves it when visual verification is unavailable', async () => {
  const f = await fixture();
  try {
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async () => { throw new Error('VISION_UNAVAILABLE'); });
    f.adapter.analyzeVision = vision;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Create a four-panel collage' }))
      .mockResolvedValue({ text: '拼图已保存，格数还无法确认。', cost: null });
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '做一张四宫格海报' });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(vision).toHaveBeenCalledOnce();
    expect(vision.mock.calls[0]![0].prompt).toContain('四宫格海报');
    const run = f.service.runtime.get(started.id)!;
    expect(run).toMatchObject({ state: 'completed', delivery: { expectedImageCount: 1 }, acceptance: { status: 'unverified' } });
    expect(run.artifacts.filter(artifact => artifact.sourceTaskId)).toHaveLength(1);
    expect(run.steps.find(step => step.tool === 'inspect-image')?.acceptance?.status).toBe('unverified');
  } finally { await f.close(); }
});

it('resumes a disconnected three-format delivery, recovers OCR and edits only the requested portrait', async () => {
  let disconnected = false;
  let downloads = 0;
  let ocrAttempts = 0;
  const f = await fixture({
    realExports: true, durableTasks: true,
    downloadGeneratedImage: async () => {
      downloads++;
      if (disconnected) throw new Error('GENERATED_IMAGE_URL_FETCH_FAILED');
    },
    recognize: async () => {
      if (++ocrAttempts === 2) throw new Error('OCR_WORKER_TEMPORARILY_UNAVAILABLE');
      return { text: '春日新生', confidence: 99 };
    },
  });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const second = await sharp({ create: { width: 30, height: 30, channels: 3, background: 'green' } }).png().toBuffer();
    const reference = (await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'product-2.png', mimeType: 'image/png', data: second }] }))[0]!;
    if (reference.status !== 'success') throw new Error('Fixture reference import failed');
    const makeImage = async (size: string | undefined, background: string) => {
      const [width, height] = size?.split('x').map(Number) ?? [];
      const bytes = await sharp({ create: { width: width!, height: height!, channels: 3, background } }).png().toBuffer();
      return { images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }], cost: null };
    };
    const draw = vi.fn<OpenAICompatibleAdapter['generateImage']>(input => {
      if (input.prompt.includes('Portrait')) disconnected = true;
      return makeImage(input.size, 'green');
    });
    const edit = vi.fn<OpenAICompatibleAdapter['editImage']>(input => makeImage(input.size, 'orange'));
    f.adapter.generateImage = draw;
    f.adapter.editImage = edit;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Wide launch poster' }))
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Portrait launch poster' }))
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Social launch poster' }))
      .mockResolvedValue({ text: 'Finished.', cost: null });
    const started = await f.service.runtime.submit({
      libraryId: f.libraryId, projectId: f.projectId, contextAssetIds: [f.sourceAssetId, reference.asset.id],
      goal: '参考两张产品图，设计一个统一风格的新品发布系列，分别制作横版 16:9、竖版 9:16 和小红书 3:4 海报。保留产品外观，标题必须是「春日新生」，最后分别导出 PNG。',
    });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)).toMatchObject({
      state: 'paused', pauseReason: 'GENERATED_IMAGE_URL_FETCH_FAILED', plan: { completed: 1 },
    });
    expect(f.exported).toHaveLength(1);
    expect(draw).toHaveBeenCalledTimes(2);
    expect(downloads).toBe(3);
    await f.service.runtime.shutdown();
    await f.restartTasks();
    disconnected = false;
    reopened = await f.reopen();
    await reopened.runtime.sendMessage(started.id, '继续');
    await reopened.runtime.flush();
    const completed = reopened.runtime.get(started.id)!;
    expect(completed, JSON.stringify({reason: completed.pauseReason, steps: completed.steps.map(s => [s.tool,s.state,s.errorCode]), delivery: completed.delivery})).toMatchObject({ state: 'completed', plan: { completed: 3 } });
    const files = completed.artifacts.filter(artifact => artifact.kind === 'export');
    expect(new Set(files.map(file => file.title)).size).toBe(3);
    const metadata = await Promise.all(files.map(async file => sharp(await readFile(file.title)).metadata()));
    expect(metadata.map(({ width, height, format }) => format + ' ' + width! / height!)).toEqual(['png ' + 16 / 9, 'png ' + 9 / 16, 'png ' + 3 / 4]);
    expect(draw).toHaveBeenCalledTimes(3);
    expect(ocrAttempts).toBe(4);
    expect(f.diagnostics).toContainEqual(expect.objectContaining({ reason: 'OCR_RETRY' }));
    const before = completed.plan!.items.map(item => item.artifactId);
    const portrait = completed.artifacts.find(artifact => artifact.id === before[1])!;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: portrait.assetId, prompt: 'Change portrait background to orange' }))
      .mockResolvedValue({ text: 'Portrait updated.', cost: null });
    await reopened.runtime.sendMessage(started.id, '只修改 9:16 竖版背景为橙色');
    await reopened.runtime.flush();
    const revised = reopened.runtime.get(started.id)!;
    expect(revised.state).toBe('completed');
    const after = revised.plan!.items.map(item => item.artifactId);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
    expect(after[2]).toBe(before[2]);
    expect(draw).toHaveBeenCalledTimes(3);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(f.exported).toHaveLength(3);
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it.each([
  '把手机替换成图二款式，黑色丝巾替换为白色滑雪手套。',
  '把手机替换成图二款式，黑色丝巾替换为白色滑雪手套。完成后检查图片。',
])('checks a multi-reference product replacement before accepting the final reply (%s)', async (goal) => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: 'blue' } }).png().toBuffer();
    const [imported] = await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'phone.png', mimeType: 'image/png', data: bytes }] });
    if (imported?.status !== 'success') throw new Error('Fixture reference import failed');
    const vision = vi.fn(f.adapter.analyzeVision);
    f.adapter.analyzeVision = vision;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [imported.asset.id], prompt: 'Use the phone in the second image with white gloves' }))
      .mockResolvedValue({ text: '已修改并保存。', cost: null });
    const started = await f.service.runtime.submit({
      libraryId: f.libraryId, projectId: f.projectId, contextAssetIds: [f.sourceAssetId, imported.asset.id],
      goal,
    });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(started.id)!;
    expect(result.state).toBe('completed');
    expect(result.acceptance.status).toBe('passed');
    expect(result.steps.map(step => step.tool)).toEqual(['edit-image', 'inspect-image', 'discuss']);
    expect(vision).toHaveBeenCalledOnce();
    expect(vision.mock.calls[0]![0].images).toHaveLength(3);
    expect(f.imageCalls).toEqual(['edit']);
  } finally { await f.close(); }
});


it('applies the selected canvas rectangle as a scoped pixel mask', async () => {
  const f = await fixture();
  try {
    const design = { id: 'source-design', assetId: f.sourceAssetId, width: 20, height: 20,
      title: 'Source', sourceTaskId: 'original', createdAt: new Date().toISOString() };
    await f.projects.addProjectDesigns({ libraryId: f.libraryId, projectId: f.projectId, designs: [design] });
    const edit = vi.fn(f.adapter.editImage);
    f.adapter.editImage = edit;
    const run = await f.service.runtime.submit({
      libraryId: f.libraryId, projectId: f.projectId, goal: '只修改框选区域，改成蓝色',
      canvas: { selectedDesignIds: [design.id], selection: { designId: design.id, regions: [{x: 2, y: 3, width: 4, height: 5}] } },
      steps: [{ id: 'region-edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recolor the selected region' } }],
    });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledOnce();
    const mask = edit.mock.calls[0]![0].mask!;
    const alpha = await sharp(Buffer.from(await mask.arrayBuffer())).extractChannel('alpha').raw().toBuffer();
    expect(alpha[0]).toBe(255);
    expect(alpha[3 * 20 + 2]).toBe(0);
    expect(alpha.filter(value => value === 0)).toHaveLength(20);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('binds a previous-version edit to the selected design\'s recorded parent', async () => {
  const f = await fixture();
  try {
    const first = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Edit image', steps: [
      { id: 'derive', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Warm colors' } },
    ] });
    await f.service.runtime.flush();
    const derived = f.service.runtime.get(first.id)!.artifacts[0]!;
    expect(derived.assetId).not.toBe(f.sourceAssetId);
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', {
      sourceAssetId: f.sourceAssetId, prompt: 'Previous version with a colder palette',
    }));
    await f.service.runtime.sendMessage(first.id, '把上一版换成冷色', undefined, undefined, 'revision', { selectedDesignIds: [derived.designId!] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(first.id)?.state).toBe('completed');
    expect(f.taskService.listTasks().at(-1)?.sourceAssetId).toBe(f.sourceAssetId);
    expect(f.imageCalls).toEqual(['edit', 'edit']);
  } finally { await f.close(); }
});

it('uses local resize for a same-aspect metadata-only correction even at the image call limit', async () => {
  const f = await fixture({ realResize: true });
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Square poster' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成 40×40 的海报', budget: { imageCalls: 1 } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('completed');
    expect(result.steps.find(step => step.correctionOf)).toMatchObject({ tool: 'resize', state: 'completed' });
    expect(result.budget.used.imageCalls).toBe(1);
    expect(f.imageCalls).toEqual(['generate']);
    const output = [...result.artifacts].reverse().find(artifact => artifact.sourceTaskId)!;
    const bytes = await f.assets.readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: output.assetId! });
    expect(await sharp(Buffer.from(bytes!)).metadata()).toMatchObject({ width: 40, height: 40 });
  } finally { await f.close(); }
});

it('uses the same planning session for recognized capacity, the API model identity and output reservation', async () => {
  const f = await fixture({ planningContext: resolveAgentContext(defaultAgentSettings, { modelId: 'gpt-6.1-sol' }) });
  try {
    const chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => singleTool('discuss', { purpose: 'reply', message: 'Requirements understood.' })); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss the product layout' }); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.contextUsage).toMatchObject({ contextWindow: 1050000, model: 'gpt-6.1-sol' });
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 4096 }), expect.any(AbortSignal));
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('keeps the complete native tool catalog below seven thousand estimated tokens', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => singleTool('discuss', { purpose: 'reply', message: 'Ready.' })); f.adapter.chat = chat;
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss layout' }); await f.service.runtime.flush();
    expect(chat).toHaveBeenCalled();
    const definitions = chat.mock.calls[0]![0].tools;
    expect(definitions).toHaveLength(19);
    for (const definition of definitions!.filter(tool => tool.function.name !== 'plan-delivery')) {
      expect(definition.function.parameters).toHaveProperty('properties._meta.properties.recoveryOf.type', 'string');
      expect(definition.function.parameters).not.toHaveProperty('properties._meta.properties.delivery');
    }
    expect(estimatePlannerTokens(JSON.stringify(definitions))).toBeLessThan(7000);
  } finally { await f.close(); }
});

it('discards unsolicited export and its success reply while finishing the canvas result', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Make a portrait poster' }))
      .mockImplementationOnce(f.inspectLatestOutput())
      .mockImplementationOnce(async () => ({ ...singleTool('export-image', { sourceStepId: f.latestOutputStepId(), format: 'png' }), text: 'PNG已导出' }));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '保留人物和背景，将图片改成一张海报' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(f.exported).toEqual([]);
    expect(result.state).toBe('completed');
    expect(chat).toHaveBeenCalledTimes(3);
    expect(result.steps.map((step) => step.tool)).toEqual(['edit-image', 'inspect-image', 'discuss']);
    expect(result.steps[1]?.acceptance?.status).toBe('passed');
    expect(result.steps.at(-1)?.summary).toContain('画布');
    expect(result.steps.at(-1)?.summary).not.toContain('PNG已导出');
    expect(result.artifacts.some((artifact) => artifact.designId)).toBe(true);
  } finally { await f.close(); }
});

it('applies the model-generated semantic name to an automatically named first project request', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: '未命名项目' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', {
      prompt: '春季新品发布海报，轻盈的春日氛围', _meta: { projectName: '春季新品发布海报' },
    }));
    const run = await f.service.runtime.submit({
      libraryId: f.libraryId,
      projectId: f.projectId,
      goal: '设计一张春季新品发布海报，突出轻盈的春日氛围',
      preferences: { automaticProjectName: '未命名项目' },
    });
    await f.service.runtime.flush();
    await expect(f.projects.getProjectMetadata(f.projectId)).resolves.toMatchObject({ name: '春季新品发布海报' });
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    expect(f.service.runtime.get(run.id)?.generatedProjectName).toBe('春季新品发布海报');
  } finally { await f.close(); }
});

it('automatically names a saved blank project on its first canvas message', async () => {
  const f = await fixture();
  try {
    const { projectId } = await f.projects.createProjectContainer({ libraryId: f.libraryId, operationId: 'blank', name: '未命名项目 (2)', automaticNamePending: true });
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const sender = { mainFrame: { url: 'http://localhost:5173/' }, getURL: () => 'http://localhost:5173/' };
    const getProjectMetadata = () => f.projects.getProjectMetadata(projectId);
    registerDesignAgentHandlers({
      ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => handlers.set(channel, listener) },
      getWindow: () => ({ webContents: sender }), getTrustedUrl: () => sender.mainFrame.url, getLibrary: () => f.workspace,
      getProjectMetadata,
      resolveService: async () => f.service, loadSettings: async () => defaultAgentSettings, saveSettings: vi.fn(), chooseExport: vi.fn(),
    } as never);
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('discuss', {
      purpose: 'reply', message: '可以用两栏版式来安排这些信息。', _meta: { projectName: '春季海报版式' },
    }));
    const run = await handlers.get(designAgentChannels.message)!({ sender, senderFrame: sender.mainFrame }, {
      libraryId: f.libraryId, projectId, message: '讨论一下春季海报的版式，先不用生成图片。', preferences: { imageCount: 2, generationRatio: '3:4' },
    }) as AgentRun;
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({
      state: 'completed', generatedProjectName: '春季海报版式',
      preferences: { imageCount: 2, generationRatio: '3:4', automaticProjectName: '未命名项目 (2)' },
    });
    await expect(getProjectMetadata()).resolves.toMatchObject({ name: '春季海报版式', automaticNamePending: false });
  } finally { await f.close(); }
});

it('keeps the default name when the model returns an invalid project summary', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: 'Untitled project' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', {
      prompt: 'Make a poster', _meta: { projectName: 'A title\nwith a line break' },
    }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make a poster', preferences: { automaticProjectName: 'Untitled project' } });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed' });
    await expect(f.projects.getProjectMetadata(f.projectId)).resolves.toMatchObject({ name: 'Untitled project' });
  } finally { await f.close(); }
});

it('does not replace a project name changed by the user before the model summary arrives', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: '用户手动命名' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', {
      prompt: '设计春季新品海报', _meta: { projectName: '春季新品发布海报' },
    }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '设计春季新品海报', preferences: { automaticProjectName: '未命名项目' } });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    await expect(f.projects.getProjectMetadata(f.projectId)).resolves.toMatchObject({ name: '用户手动命名' });
  } finally { await f.close(); }
});

it('honors manual confirmation of the placeholder name even with a queued automatic naming request', async () => {
  const f = await fixture();
  try {
    const name = '未命名项目';
    const { projectId } = await f.projects.createProjectContainer({ libraryId: f.libraryId, operationId: 'blank', name, automaticNamePending: true });
    const scope = { libraryId: f.libraryId, projectId };
    await f.projects.updateProjectMetadata({ ...scope, patch: { name } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('discuss', {
      purpose: 'reply', message: '可以用两栏版式来安排这些信息。', _meta: { projectName: '春季海报版式' },
    }));
    const run = await f.service.runtime.submit({ ...scope, goal: '讨论一下春季海报的版式，先不用生成图片。', preferences: { automaticProjectName: name } });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    await expect(f.projects.getProjectMetadata(projectId)).resolves.toMatchObject({ name });
  } finally { await f.close(); }
});

it.each(['改成竖版海报', '不要导出，只修改图片', 'How do I export an image?', '海报上写“导出图片”'])('guards direct or restored export steps without a user export request: %s', async (goal) => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' }, dependsOn: ['check'] },
    ] });
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'export')?.errorCode).toBe('AGENT_EXPORT_NOT_REQUESTED');
    expect(f.service.runtime.get(run.id)?.state).not.toBe('waiting-input');
  } finally { await f.close(); }
});

it.each(['导出为 PNG', '请保存到本地', 'Export this image as PNG'])('allows an explicit export request: %s', async (goal) => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' }, dependsOn: ['check'] },
    ] });
    await f.service.runtime.flush();
    expect(f.exported).toHaveLength(1);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('does not reuse an earlier export request as authorization for a new edit', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '导出图片', steps: [] });
    await f.service.runtime.flush();
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: '背景改成蓝色' }))
      .mockImplementationOnce(async () => singleTool('export-image', { sourceStepId: f.latestOutputStepId(), format: 'png' }));
    await f.service.runtime.sendMessage(run.id, '背景改成蓝色');
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('completed');
    expect(result.steps.map((step) => step.tool)).toEqual(['edit-image', 'discuss']);
    expect(result.steps.at(-1)?.summary).not.toContain('已导出');
  } finally { await f.close(); }
});

it('rechecks export intent when resuming an older request waiting for an export folder', async () => {
  const f = await fixture();
  let restored: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '改成海报', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
    ] });
    await f.service.runtime.flush();
    const saved = f.service.runtime.get(run.id)!;
    await f.service.runtime.shutdown();
    await createAgentRunStore(f.workspace).save({ ...saved, state: 'waiting-input', pauseReason: 'AGENT_EXPORT_DIRECTORY_REQUIRED', steps: [...saved.steps,
      { id: 'old-export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' }, dependsOn: ['check'], messageId: saved.messages![0]!.id, state: 'waiting-input', attempt: 1 },
    ] });
    restored = await f.reopen();
    await restored.runtime.resume(run.id); await restored.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(restored.runtime.get(run.id)?.steps.at(-1)?.errorCode).toBe('AGENT_EXPORT_NOT_REQUESTED');
    expect(restored.runtime.get(run.id)?.pauseReason).not.toBe('AGENT_EXPORT_DIRECTORY_REQUIRED');
  } finally { await restored?.runtime.shutdown(); await f.close(); }
});

it.each([
  ['改成竖版3比4', 'original'],
  ['比例调整为 3:4', '16:9'],
  ['Adjust to 3：4 portrait', '1:1'],
  ['Make a poster', '3:4'],
])('submits the resolved output size for edits and generation: %s / %s', async (goal, generationRatio) => {
  const f = await fixture();
  try {
    const edit = vi.fn(f.adapter.editImage); f.adapter.editImage = edit;
    const generate = vi.fn(f.adapter.generateImage); f.adapter.generateImage = generate;
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal, preferences: { generationRatio }, steps: [
      { id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recompose', width: 1920, height: 1080 } },
      { id: 'generate', tool: 'generate-image', params: { prompt: 'Poster' } },
    ] });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ size: '1080x1440' }), expect.any(AbortSignal));
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ size: '1080x1440' }), expect.any(AbortSignal));
  } finally { await f.close(); }
});

it.each([true, false])('observes a reference without judging it as the final output or consuming a correction (explicit purpose: %s)', async (explicitPurpose) => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, ...(explicitPurpose ? { purpose: 'reference' } : {}), brief: 'Identify the original title and decorations' }))
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Recompose into portrait' }));
    f.adapter.chat = chat;
    const edit = f.adapter.editImage;
    f.adapter.editImage = async (input, signal) => {
      const result = await edit(input, signal);
      const bytes = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#abcdef' } }).png().toBuffer();
      return { ...result, images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }] };
    };
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async () => ({ text: '{"verdict":"needs-review","summary":"The reference is square and contains a title","issues":["Not portrait"]}', cost: null }));
    f.adapter.analyzeVision = vision;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '改成竖版3比4', preferences: { generationRatio: 'original' } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('completed');
    expect(result.steps.find((step) => step.tool === 'inspect-image')).toMatchObject({ state: 'completed', acceptance: { status: 'passed' }, summary: expect.stringContaining('square') });
    expect(result.steps.some((step) => step.correctionOf)).toBe(false);
    expect(result.steps.find((step) => step.tool === 'edit-image')?.state).toBe('completed');
    expect(result.budget.used.correctionsPerImage).toBe(0);
    expect(f.taskService.listTasks()[0]?.size).toBe('1080x1440');
    expect(vision.mock.calls[0]?.[0].prompt).not.toContain('Goal:');
  } finally { await f.close(); }
});

it('does not authorize export from a reference observation', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'View reference and export', steps: [
      { id: 'reference', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'reference' } },
      { id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' }, dependsOn: ['reference'] },
    ] });
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps[1]?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
  } finally { await f.close(); }
});

it('checks the requested ratio from metadata and carries its dimensions into automatic correction', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Recompose' }))
      .mockImplementationOnce(f.inspectLatestOutput())
      .mockResolvedValueOnce({ text: 'The output still has the wrong aspect ratio.', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '比例调整为 3:4', preferences: { generationRatio: 'original' } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    const inspection = result.steps.find((step) => step.tool === 'inspect-image')!;
    expect(inspection.params.sourceStepId).toBe(result.steps[0]!.id);
    expect(inspection.acceptance?.checks).toContainEqual(expect.objectContaining({ id: 'aspect-ratio', status: 'failed', method: 'metadata' }));
    expect(result.steps.find((step) => step.correctionOf === inspection.id)?.params).toMatchObject({ width: 1080, height: 1440 });
    expect(f.taskService.listTasks().map((task) => task.size)).toEqual(['1080x1440', '1080x1440']);
    expect(result.state).toBe('partial');
  } finally { await f.close(); }
});

it('starts a fresh edit and correction allowance on the same failed image in a new user request', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null });
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output', width: 20, height: 20 }))
      .mockResolvedValueOnce({ text: 'The title still needs review.', cost: null });
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix title' });
    await f.service.runtime.flush();
    const old = f.service.runtime.get(run.id)!;
    const output = old.artifacts.find((artifact) => artifact.sourceTaskId)!;
    expect(old.state).toBe('partial');
    expect(old.budget.used.correctionsPerImage).toBe(1);
    chat.mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: output.assetId, prompt: 'Make portrait' }))
      .mockImplementationOnce(f.inspectLatestOutput());
    await f.service.runtime.sendMessage(run.id, '比例调整为 3:4', undefined, { generationRatio: 'original' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    const [edit, inspection, correction] = result.steps.slice(old.steps.length);
    expect(edit).toMatchObject({ state: 'completed', tool: 'edit-image', params: { sourceAssetId: output.assetId } });
    expect(inspection).toMatchObject({ tool: 'inspect-image', params: { sourceStepId: edit!.id }, acceptance: { status: 'failed' } });
    expect(correction).toMatchObject({ state: 'completed', tool: 'edit-image', correctionOf: inspection!.id });
    expect(result.state).toBe('partial');
    expect(result.approvals.filter((approval) => approval.state === 'pending')).toEqual([]);
    expect(f.taskService.listTasks().slice(-2).map((task) => task.size)).toEqual(['1080x1440', '1080x1440']);
    expect(result.budget.used.correctionsPerImage).toBe(2);
    expect(result.budget.requestStart?.correctionsPerImage).toBe(1);
  } finally { await f.close(); }
});

it('finishes a new successful request independently of old failures and keeps the original size fallback', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output', width: 20, height: 20 }))
      .mockResolvedValueOnce({ text: 'The title still needs review.', cost: null });
    f.adapter.chat = chat;
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix title' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('partial');
    chat.mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'New design' }))
      .mockImplementationOnce(f.inspectLatestOutput());
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"passed","summary":"New requirements match","issues":[]}', cost: null });
    await f.service.runtime.sendMessage(run.id, '做一个新的设计，保持原图尺寸', undefined, { generationRatio: 'original' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(result.steps[0]).toMatchObject({ tool: 'inspect-image', acceptance: { status: 'failed' } });
    expect(result.steps.at(-2)).toMatchObject({ tool: 'inspect-image', acceptance: { status: 'passed' } });
    expect(f.taskService.listTasks().at(-1)?.size).toBe('20x20');
    const context = chat.mock.calls.map(([request]) => request.messages[1]?.content).find((content): content is string => typeof content === 'string' && content.includes('做一个新的设计'))!;
    expect(context).toContain('"requestUsed":{"toolExecutions":0,"imageCalls":0,"reasoningCalls":1,"searches":0,"extracts":0,"correctionsPerImage":0}');
  } finally { await f.close(); }
});

it('does not export an older accepted image that conflicts with the new request ratio', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check this image' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]?.acceptance?.status).toBe('passed');
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('export-image', { sourceAssetId: f.sourceAssetId, format: 'png' }));
    await f.service.runtime.sendMessage(run.id, '改成3:4并导出');
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.tool === 'export-image')?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
  } finally { await f.close(); }
});

it('uses the source dimensions when the user explicitly asks for original size over fixed composer defaults', async () => {
  const f = await fixture();
  try {
    const edit = vi.fn(f.adapter.editImage); f.adapter.editImage = edit;
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '保持原图尺寸', preferences: { generationRatio: '3:4' }, steps: [
      { id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Change lighting', width: 1080, height: 1440 } },
    ] });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ size: '20x20' }), expect.any(AbortSignal));
  } finally { await f.close(); }
});

it('replans an empty response to a new ratio request instead of returning an old partial outcome', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check source', steps: [
      { id: 'old-check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, width: 30, height: 40 } },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.acceptance.status).toBe('partial');
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce({ text: '', cost: null })
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Make portrait' }));
    f.adapter.chat = chat;
    const edit = f.adapter.editImage;
    f.adapter.editImage = async (input, signal) => {
      const result = await edit(input, signal);
      const bytes = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#abcdef' } }).png().toBuffer();
      return { ...result, images: [{ base64: bytes.toString('base64'), mimeType: 'image/png' }] };
    };
    await f.service.runtime.sendMessage(run.id, '比例调整为 3:4');
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('completed');
    expect(result.steps.find((step) => step.tool === 'edit-image')?.state).toBe('completed');
    expect(f.taskService.listTasks().at(-1)?.size).toBe('1080x1440');
    expect(chat.mock.calls[1]![0].messages[0]!.content).toContain('Protocol correction');
    expect(chat.mock.calls[1]![0].messages[1]!.content).toContain('比例调整为 3:4');
    expect(result.budget.used.reasoningCalls - result.budget.requestStart!.reasoningCalls).toBe(3);
  } finally { await f.close(); }
});

it('streams public planning commentary before receiving a complete tool call', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  f.adapter.streamChat = vi.fn(f.adapter.streamChat).mockImplementationOnce(() => gatedStream(
    { text: 'I will preserve the title and simplify the palette.' }, gate,
    singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Preserve the title and simplify the palette.' }),
  ));
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Simplify the poster' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress).toMatchObject({ kind: 'thinking', text: expect.stringContaining('preserve the title') }));
    expect(f.service.runtime.get(run.id)?.state).toBe('running');
    expect(f.imageCalls).toEqual([]);
    release();
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { release?.(); await f.close(); }
});

it('routes ordinary post-tool conclusion text into the answer channel instead of thinking', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('read-project', {}));
  const stream = vi.fn(f.adapter.streamChat)
    .mockImplementationOnce(f.adapter.streamChat)
    .mockImplementationOnce(() => gatedStream({ text: 'The poster is ready.' }, gate));
  f.adapter.streamChat = stream;
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Show the result' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress).toMatchObject({ kind: 'reply', text: 'The poster is ready.' }));
    release(); await f.service.runtime.flush();
    expect(stream).toHaveBeenCalledTimes(2);
    expect(f.service.runtime.get(run.id)).toMatchObject({
      state: 'completed',
      steps: [{ tool: 'read-project', state: 'completed' }, { tool: 'discuss', state: 'completed', summary: 'The poster is ready.' }],
    });
  } finally { release?.(); await f.close(); }
});

it.each(['native', 'structured'] as const)('streams discuss arguments in %s mode before validation and never executes an unfinished call', async (mode) => {
  const f = await fixture({ toolMode: mode });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const prefix = '{"purpose":"reply","message":"海报已';
  const reply = singleTool('discuss', { purpose: 'reply', message: '海报已生成，可以查看。' });
  const first = mode === 'native'
    ? { text: '', toolCallDeltas: [{ index: 0, name: 'discuss', arguments: prefix }] }
    : { text: '', structuredDelta: '{"tool":"discuss","params":' + prefix };
  f.adapter.streamChat = () => gatedStream(first, gate, reply);
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Show the result' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress).toMatchObject({ text: '海报已', kind: 'reply' }));
    expect(f.service.runtime.get(run.id)?.steps).toEqual([]);
    expect(f.service.runtime.get(run.id)?.budget.used.toolExecutions).toBe(0);
    release();
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({
      state: 'completed', budget: { used: { toolExecutions: 1 } },
      steps: [{ tool: 'discuss', state: 'completed', summary: '海报已生成，可以查看。' }],
    });
  } finally { release?.(); await f.close(); }
});

it('runs product background removal, two sizes, upscale, inspection and checked export through existing tasks', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make two product sizes and export', steps: [
      { id: 'cut', tool: 'remove-background', params: { sourceAssetId: f.sourceAssetId, toolParams: {} } },
      { id: 'portrait', tool: 'resize', params: { sourceStepId: 'cut', toolParams: { width: 20, height: 20 } }, dependsOn: ['cut'] },
      { id: 'landscape', tool: 'resize', params: { sourceStepId: 'cut', toolParams: { width: 24, height: 20 } }, dependsOn: ['cut'] },
      { id: 'large', tool: 'upscale', params: { sourceStepId: 'portrait', toolParams: { scale: 2 } }, dependsOn: ['portrait'] },
      { id: 'check-landscape', tool: 'inspect-image', params: { sourceStepId: 'landscape', width: 20, height: 20 }, dependsOn: ['landscape'] },
      { id: 'check', tool: 'inspect-image', params: { sourceStepId: 'large', width: 20, height: 20, brief: 'Product poster' }, dependsOn: ['large'] },
      { id: 'export', tool: 'export-image', params: { sourceStepId: 'large', format: 'png' }, dependsOn: ['check'] },
      { id: 'export-landscape', tool: 'export-image', params: { sourceStepId: 'landscape', format: 'png' }, dependsOn: ['check-landscape'] },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { imageCalls: 2, toolExecutions: 8 } } });
    expect(f.imageCalls).toEqual(['remove-background', 'upscale']);
    expect(f.exported).toHaveLength(2);
    expect(f.service.runtime.get(run.id)?.artifacts.find((artifact) => artifact.kind === 'export')?.title).toBe('/chosen/output.png');
    expect((await f.projects.getProjectMetadata(f.projectId))?.designs).toHaveLength(4);
    expect(f.service.runtime.get(run.id)?.steps.filter((step) => step.taskIds?.length)).toHaveLength(4);
  } finally { await f.close(); }
});

it('uses the new request allowance for automatic correction after earlier image usage', async () => {
  const f = await fixture();
  let inspections = 0;
  f.adapter.analyzeVision = async () => ({ text: JSON.stringify(++inspections === 1 ? { verdict: 'needs-review', summary: 'The title needs adjustment', issues: ['Fix the title'] } : { verdict: 'passed', summary: 'Title matches', issues: [] }), cost: null });
  f.adapter.chat = vi.fn(f.adapter.chat)
    .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Another poster', width: 20, height: 20 }))
    .mockImplementationOnce(f.inspectLatestOutput({ width: 20, height: 20, brief: 'Poster with a clear title' }))
    .mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'The revised poster is ready.' }));
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'First poster', budget: { imageCalls: 2 }, steps: [{ id: 'first-image', tool: 'generate-image', params: { prompt: 'First poster', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    await f.service.runtime.sendMessage(run.id, 'Another poster with a clear title'); await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    const [, generated, inspection, correction, recheck] = result.steps;
    expect(inspection).toMatchObject({ tool: 'inspect-image', params: { sourceStepId: generated!.id }, acceptance: { status: 'failed' } });
    expect(correction).toMatchObject({ tool: 'edit-image', state: 'completed', correctionOf: inspection!.id });
    expect(recheck).toMatchObject({ tool: 'inspect-image', params: { sourceStepId: correction!.id }, acceptance: { status: 'passed' } });
    expect(result).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(result.budget.used.imageCalls).toBe(3);
    expect(result.budget.requestStart?.imageCalls).toBe(1);
    expect(result.approvals.filter((approval) => approval.state === 'pending')).toEqual([]);
    expect(inspections).toBe(2);
  } finally { await f.close(); }
});

it('blocks uninspected export and rejects another projects asset before any model request', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Export', steps: [{ id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' } }] });
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps[0]?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
    const other = await f.projects.createProjectContainer({ libraryId: f.libraryId, operationId: 'other', name: 'Other' });
    const invalid = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: other.projectId, goal: 'Edit', steps: [{ id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'change it' } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(invalid.id)?.steps[0]?.errorCode).toBe('AGENT_ASSET_NOT_IN_PROJECT');
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('keeps explicit requirements active and requires a real source for inferred candidates', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '标题写夏日限定', steps: [
      { id: 'remember', tool: 'remember-requirement', params: { key: 'title', text: '夏日限定', quote: '标题写夏日限定' } },
      { id: 'infer', tool: 'remember-requirement', params: { key: 'color', text: 'blue', quote: 'prefer blue', kind: 'preference' } },
      { id: 'unrelated', tool: 'remember-requirement', params: { key: 'font', text: 'Comic Sans', quote: '标题写夏日限定' } },
    ] });
    await f.service.runtime.flush();
    const memory = await f.service.listMemory({ libraryId: f.libraryId, projectId: f.projectId });
    expect(memory.map((entry) => entry.status)).toEqual(['active', 'candidate']);
    expect(f.service.runtime.get(run.id)?.steps.find(step => step.id === 'infer')?.errorCode).toBe('PROJECT_MEMORY_SOURCE_REQUIRED');
    await f.service.updateMemory({ libraryId: f.libraryId, projectId: f.projectId, action: 'delete', id: memory[0]!.id });
    expect(await f.service.listMemory({ libraryId: f.libraryId, projectId: f.projectId })).toHaveLength(1);
    expect(f.service.runtime.get(run.id)?.state).toBe('partial');
  } finally { await f.close(); }
});

it('loads and closes a read-only library with an interrupted run without writing it', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Read project', steps: [] });
    await f.service.runtime.flush();
    const store = createAgentRunStore(f.workspace);
    const stored = f.service.runtime.get(run.id)!;
    await store.save({ ...stored, state: 'running' });
    const readOnly = await openProjectLibrary(f.root);
    try {
      expect(readOnly.library.openMode).toBe('read-only');
      const reopened = await f.reopen(readOnly);
      expect(reopened.runtime.list(f.projectId)).toHaveLength(1);
      await reopened.runtime.flush(); await reopened.runtime.shutdown();
      expect((await store.load())[0]?.state).toBe('running');
    } finally { readOnly.close(); }
  } finally { await f.close(); }
});

it('recovers saved completed child output without repeating its image charge', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [{ id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    const stored = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toHaveLength(1);
    await createAgentRunStore(f.workspace).save({ ...stored, state: 'paused', steps: stored.steps.map((step) => ({ ...step, state: 'pending', artifactIds: [] })), artifacts: [] });
  const reopened = await createDesignAgentService({ workspace: f.workspace, taskService: f.taskService, resolveAdapter: async () => f.adapter, loadSettings: async () => ({ enabled: true, toolMode: 'native', providerId: 'openai-compatible', search: { enabled: false, baseUrl: 'https://api.tavily.com' } }), getCredential: async () => null });
    await reopened.runtime.resume(run.id); await reopened.runtime.flush();
    expect(f.imageCalls).toHaveLength(1);
    expect(reopened.runtime.get(run.id)?.budget.used.imageCalls).toBe(1);
    await reopened.runtime.shutdown();
  } finally { await f.close(); }
});

it('completes image saving independently of unverified quality', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [{ id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', acceptance: { status: 'unverified' }, steps: [{ state: 'completed', acceptance: { status: 'unverified' } }] });
  } finally { await f.close(); }
});

it('requires a separate inspection of a terminal output with the same bytes as its source', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Resize the inspected source and export', steps: [
      { id: 'check-original', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } },
      { id: 'resize', tool: 'resize', params: { sourceAssetId: f.sourceAssetId, toolParams: { width: 20, height: 20 } }, dependsOn: ['check-original'] },
      { id: 'export', tool: 'export-image', params: { sourceStepId: 'resize', format: 'png' }, dependsOn: ['check-original'] },
    ] });
    await f.service.runtime.flush();
    const finished = f.service.runtime.get(run.id)!;
    expect(finished.artifacts.find((artifact) => artifact.sourceStepId === 'resize')?.assetId).toBe(f.sourceAssetId);
    expect(finished.steps.find(step => step.id === 'resize')?.acceptance?.status).toBe('unverified');
    expect(finished.steps[2]?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
    expect(f.exported).toEqual([]);
  } finally { await f.close(); }
});

it('replans after a long historical response without dropping the current goal', async () => {
  const f = await fixture();
  try {
    const history = '历史'.repeat(4800);
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: history }));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Describe the original poster' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]?.summary).toBe(history);
    await f.service.runtime.sendMessage(run.id, 'Preserve this current goal');
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1]?.[0].messages[1]?.content).toContain('Preserve this current goal');
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('reserves an extraction allowance for each unique page', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Read sources', budget: { extracts: 1 }, steps: [{ id: 'read', tool: 'read-web', params: { urls: ['https://example.com/one', 'https://example.com/one', 'https://example.com/two'] } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', budget: { used: { extracts: 0 } }, approvals: [{ kind: 'budget', stepId: 'read', requestedLimits: { extracts: 2 } }] });
  } finally { await f.close(); }
});

it('uses the selected native provider search and saves its citations as evidence', async () => {
  const source: EvidenceSource = { id: 'native-source', title: 'Official release notes', url: 'https://example.com/release', excerpt: 'Release notes from the provider search tool.', retrievedAt: new Date().toISOString(), trust: 'external-untrusted' };
  const nativeSearch = vi.fn(async () => [source]);
  const f = await fixture({ providerId: 'anthropic', searchEnabled: true, nativeSearch });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Find the latest release', steps: [{ id: 'search', tool: 'search-web', params: { query: 'latest release' } }] });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(nativeSearch).toHaveBeenCalledWith(expect.objectContaining({ connectionId: 'anthropic', query: 'latest release' }));
    expect(result.artifacts).toContainEqual(expect.objectContaining({ kind: 'evidence', evidenceId: 'native-source', title: 'Official release notes' }));
    await expect(f.service.listEvidence(run.id)).resolves.toContainEqual(source);
  } finally { await f.close(); }
});

it('reserves watermark review reasoning before starting the paid image task', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Remove the mark', budget: { reasoningCalls: 0 }, steps: [{ id: 'remove', tool: 'remove-watermark', params: { sourceAssetId: f.sourceAssetId, toolParams: { rightsConfirmed: 'confirmed' }, maskAssetId: f.sourceAssetId } }] });
    await f.service.runtime.flush();
    const rights = f.service.runtime.get(run.id)!.approvals.find((entry) => entry.kind === 'tool')!;
    await f.service.runtime.approve(run.id, rights.id); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', budget: { used: { imageCalls: 0, reasoningCalls: 0 } }, approvals: [expect.objectContaining({ kind: 'tool' }), expect.objectContaining({ kind: 'budget', stepId: 'remove', requestedLimits: { reasoningCalls: 1 } })] });
    expect(f.taskService.listTasks()).toEqual([]);
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('runs a planned correction and checks the edited image with the original criteria', async () => {
  let reads = 0;
  const f = await fixture({ recognize: async () => ({ text: ++reads === 1 ? '夏日限量' : '夏日限定', confidence: 99 }) });
  try {
    const vision = vi.fn(f.adapter.analyzeVision); f.adapter.analyzeVision = vision;
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output', width: 20, height: 20, text: ['夏日限定'] }))
      .mockImplementationOnce(async () => {
        const inspection = f.service.runtime.list(f.projectId)[0]!.steps[0]!;
        return singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Correct the title', _meta: { correctionOf: inspection.id, dependsOn: [inspection.id] } });
      })
      .mockImplementationOnce(async () => singleTool('export-image', { sourceStepId: f.latestOutputStepId(), format: 'png' }))
      .mockResolvedValueOnce({ text: 'The revised poster was exported.', cost: null });
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check the title, revise it if needed, then export the image' });
    await f.service.runtime.flush();
    const finished = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toEqual(['edit']);
    expect(finished.corrections).toEqual({ [f.sourceAssetId]: 1 });
    const [check, correction, recheck, exported] = finished.steps;
    expect(check?.acceptance?.checks).toContainEqual(expect.objectContaining({ id: 'text', status: 'failed', method: 'ocr' }));
    expect(correction).toMatchObject({ tool: 'edit-image', correctionOf: check!.id, params: { prompt: 'Correct the title' } });
    expect(recheck).toMatchObject({ tool: 'inspect-image', params: { sourceStepId: correction!.id }, acceptance: { status: 'passed' } });
    expect(recheck?.acceptance?.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'dimensions', status: 'passed' }), expect.objectContaining({ id: 'text', status: 'passed' })]));
    expect(exported).toMatchObject({ tool: 'export-image', state: 'completed', params: { sourceStepId: correction!.id } });
    expect(chat).toHaveBeenCalledTimes(4);
    expect(finished.budget.used).toMatchObject({ imageCalls: 1, correctionsPerImage: 1 });
    expect(finished).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(vision.mock.calls[1]?.[0].images.at(-1)).toMatchObject({ mimeType: 'image/jpeg' });
    const corrected = finished.artifacts.find((artifact) => artifact.sourceStepId === correction!.id)!;
    expect(f.exported).toEqual([corrected.assetId]);
  } finally { await f.close(); }
});

it('blocks an unmarked paid edit after failure and shares one allowance with corrected descendants', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"One title character still needs correction","issues":["Fix the remaining character"],"comparison":{"verdict":"improved","summary":"The other incorrect characters now match"}}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the output', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } },
      { id: 'unmarked', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Fix' } },
      { id: 'launder', tool: 'resize', params: { sourceAssetId: f.sourceAssetId, toolParams: { width: 20, height: 20 } } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Fix' }, dependsOn: ['check'] },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct' }, dependsOn: ['correct'] },
      { id: 'again', tool: 'edit-image', correctionOf: 'recheck', params: { sourceStepId: 'recheck', prompt: 'Fix again' }, dependsOn: ['recheck'] },
    ] });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', corrections: { [f.sourceAssetId]: 1 }, approvals: [{ kind: 'budget', stepId: 'again', requestedLimits: { correctionsPerImage: 2 } }] });
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'unmarked')?.errorCode).toBe('AGENT_CORRECTION_LINEAGE_INVALID');
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'launder')?.errorCode).toBe('AGENT_CORRECTION_LINEAGE_INVALID');
  } finally { await f.close(); }
});

it('retains failed exact text criteria when the same asset is inspected again', async () => {
  const f = await fixture({ recognize: async () => ({ text: '夏日限量', confidence: 99 }) });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Export', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, text: ['夏日限定'] } },
      { id: 'check-again', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId }, dependsOn: ['check'] },
      { id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' }, dependsOn: ['check-again'] },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[1]?.acceptance?.checks).toContainEqual(expect.objectContaining({ id: 'text', status: 'failed' }));
    expect(f.exported).toEqual([]);
  } finally { await f.close(); }
});

it('automatically corrects a failed inspection once in a model-planned run', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output', width: 20, height: 20 }))
      .mockResolvedValueOnce({ text: 'The title still needs review.', cost: null });
    f.adapter.chat = chat;
    const vision = vi.fn(async () => ({ text: '{"verdict":"needs-review","summary":"Incorrect product title","issues":["Text is incorrect"]}', cost: null }));
    f.adapter.analyzeVision = vision;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the product title' });
    await f.service.runtime.flush();
    const finished = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toEqual(['edit']);
    expect(vision).toHaveBeenCalledTimes(2);
    expect(chat).toHaveBeenCalledTimes(2);
    expect(finished.corrections).toEqual({ [f.sourceAssetId]: 1 });
    expect(finished.state).toBe('partial');
    expect(finished.steps.map((step) => [step.tool, step.acceptance?.status])).toEqual([['inspect-image', 'failed'], ['edit-image', 'unverified'], ['inspect-image', 'failed'], ['discuss', 'passed']]);
    expect(finished.acceptance.status).toBe('partial');
  } finally { await f.close(); }
});

it.each([0, 1])('corrects only failed image %i after a batch output inspection', async (failedIndex) => {
  const f = await fixture();
  try {
    const assets = createAssetStore(f.workspace);
    const secondBytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: secondBytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const sourceIds = [f.sourceAssetId, secondId];
    const failedBytes = await assets.readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: sourceIds[failedIndex]! });
    f.adapter.analyzeVision = async ({ images }) => {
      const result = images.at(-1)!;
      return { text: JSON.stringify('base64' in result && result.base64 === Buffer.from(failedBytes!).toString('base64')
        ? { verdict: 'needs-review', summary: 'Wrong head shape', issues: ['Fix the head shape'] }
        : { verdict: 'passed', summary: 'Correct design', issues: [] }), cost: null };
    };
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'inspect', type: 'function' as const, function: { name: 'inspect-image', arguments: JSON.stringify({ sourceAssetIds: sourceIds, purpose: 'output' }) } }] });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check both posters and fix their shapes' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    const checkId = result.steps.find((step) => step.tool === 'inspect-image')!.id;
    expect(f.taskService.listTasks().map((task) => task.sourceAssetId)).toEqual([sourceIds[failedIndex]]);
    expect(result.steps.find((step) => step.correctionOf === checkId)).toMatchObject({ state: 'completed' });
    expect(result).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(new Set(result.acceptance.checks.map((check) => check.id)).size).toBe(result.acceptance.checks.length);
    const saved = (await createAgentRunStore(f.workspace).load()).find((entry) => entry.id === run.id)!;
    expect(saved.artifacts.filter((artifact) => artifact.sourceStepId === checkId).map((artifact) => artifact.acceptance?.status)).toEqual(failedIndex === 0 ? ['failed', 'passed'] : ['passed', 'failed']);
  } finally { await f.close(); }
});

it('keeps independent correction allowances for two failed images in the same inspection', async () => {
  const f = await fixture();
  try {
    const secondBytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: secondBytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    f.adapter.analyzeVision = async ({ images }) => {
      const result = images.at(-1)!;
      return { text: JSON.stringify('mimeType' in result && result.mimeType === 'image/jpeg'
        ? { verdict: 'passed', summary: 'Correct design', issues: [] }
        : { verdict: 'needs-review', summary: 'Wrong head shape', issues: ['Fix the head shape'] }), cost: null };
    };
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'inspect', type: 'function' as const, function: { name: 'inspect-image', arguments: JSON.stringify({ sourceAssetIds: [f.sourceAssetId, secondId], purpose: 'output' }) } }] });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix both posters' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(f.taskService.listTasks().map((task) => task.sourceAssetId).sort()).toEqual([f.sourceAssetId, secondId].sort());
    expect(result).toMatchObject({ state: 'completed', acceptance: { status: 'passed' }, corrections: { [f.sourceAssetId]: 1, [secondId]: 1 } });
  } finally { await f.close(); }
});

it('continues an explicit correction from a saved inspection without a redundant dependency argument', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect this poster', steps: [{ id: 'old-check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } }] });
    await f.service.runtime.flush();
    await f.service.runtime.shutdown();
    const reopened = await f.reopen();
    try {
      f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'edit', type: 'function' as const, function: { name: 'edit-image', arguments: JSON.stringify({ sourceAssetId: f.sourceAssetId, prompt: 'Fix the head shape', _meta: { correctionOf: 'old-check' } }) } }] });
      await reopened.runtime.sendMessage(run.id, '继续修正头部');
      await reopened.runtime.flush();
      const result = reopened.runtime.get(run.id)!;
      expect(result.steps.find((step) => step.tool === 'edit-image')).toMatchObject({ state: 'completed', dependsOn: ['old-check'] });
      expect(f.taskService.listTasks().map((task) => task.sourceAssetId)).toEqual([f.sourceAssetId]);
      expect(result.pauseReason).not.toBe('AGENT_REPEATED_TOOL_FAILURE');
    } finally { await reopened.runtime.shutdown(); }
  } finally { await f.close(); }
});

it('resumes a legacy saved correction that omitted its inspection dependency', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect this poster', steps: [{ id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } }] });
    await f.service.runtime.flush();
    await f.service.runtime.shutdown();
    const saved = f.service.runtime.get(run.id)!;
    // Construct the old queued-correction record without executing its repair in the new loop first.
    saved.goal = 'Fix this poster'; saved.messages![0]!.text = 'Fix this poster';
    saved.state = 'paused';
    saved.steps.push({ id: 'legacy-edit', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Fix the head shape' }, messageId: saved.messages![0]!.id, dependsOn: [], state: 'failed', attempt: 1, paid: true, errorCode: 'AGENT_CORRECTION_LINEAGE_INVALID' });
    await createAgentRunStore(f.workspace).save(saved);
    const reopened = await f.reopen();
    try {
      await reopened.runtime.resume(run.id);
      await reopened.runtime.flush();
      expect(reopened.runtime.get(run.id)?.steps.find((step) => step.id === 'legacy-edit')).toMatchObject({ state: 'completed', dependsOn: ['check'] });
      expect(f.taskService.listTasks().map((task) => task.sourceAssetId)).toEqual([f.sourceAssetId]);
    } finally { await reopened.runtime.shutdown(); }
  } finally { await f.close(); }
});

it.each([0, 1])('uses only the recorded first-image verdict when continuing a legacy batch for image %i', async (sourceIndex) => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: bytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const sources = [f.sourceAssetId, secondId];
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect the posters', steps: [{ id: 'legacy-batch', tool: 'inspect-image', params: { sourceAssetIds: sources, purpose: 'output' } }] });
    await f.service.runtime.flush();
    await f.service.runtime.shutdown();
    const saved = f.service.runtime.get(run.id)!;
    saved.steps[0]!.acceptance = saved.artifacts[0]!.acceptance ?? saved.steps[0]!.acceptance;
    for (const artifact of saved.artifacts) delete artifact.acceptance;
    await createAgentRunStore(f.workspace).save(saved);
    const reopened = await f.reopen();
    try {
      f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'edit', type: 'function' as const, function: { name: 'edit-image', arguments: JSON.stringify({ sourceAssetId: sources[sourceIndex], prompt: 'Fix the head shape', _meta: { correctionOf: 'legacy-batch' } }) } }] });
      await reopened.runtime.sendMessage(run.id, '继续修正');
      await reopened.runtime.flush();
      expect(f.taskService.listTasks().map((task) => task.sourceAssetId)).toEqual(sourceIndex === 0 ? [f.sourceAssetId] : []);
      expect(reopened.runtime.get(run.id)?.steps.find((step) => step.tool === 'edit-image')?.state).toBe(sourceIndex === 0 ? 'completed' : 'failed');
    } finally { await reopened.runtime.shutdown(); }
  } finally { await f.close(); }
});

it('rejects a correction of an inspection superseded in another message', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect', steps: [{ id: 'old-check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } }] });
    await f.service.runtime.flush();
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'inspect', type: 'function' as const, function: { name: 'inspect-image', arguments: JSON.stringify({ sourceAssetId: f.sourceAssetId, purpose: 'output' }) } }] });
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"passed","summary":"Now accepted","issues":[]}', cost: null });
    await f.service.runtime.sendMessage(run.id, 'Check again');
    await f.service.runtime.flush();
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'edit', type: 'function' as const, function: { name: 'edit-image', arguments: JSON.stringify({ sourceAssetId: f.sourceAssetId, prompt: 'Use the stale check', _meta: { correctionOf: 'old-check', dependsOn: ['old-check'] } }) } }] });
    await f.service.runtime.sendMessage(run.id, 'Continue');
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.tool === 'edit-image')?.errorCode).toBe('AGENT_CORRECTION_LINEAGE_INVALID');
    expect(f.taskService.listTasks()).toEqual([]);
  } finally { await f.close(); }
});

it('refuses an ambiguous batch source before editing either image', async () => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: bytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the posters', steps: [
      { id: 'batch', tool: 'inspect-image', params: { sourceAssetIds: [f.sourceAssetId, secondId], purpose: 'output' } },
      { id: 'ambiguous', tool: 'edit-image', correctionOf: 'batch', dependsOn: ['batch'], params: { sourceStepId: 'batch', prompt: 'Fix the head shape' } },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'ambiguous')).toMatchObject({ state: 'failed', errorCode: 'AGENT_IMAGE_SOURCE_AMBIGUOUS' });
    expect(f.taskService.listTasks()).toEqual([]);
  } finally { await f.close(); }
});

it('checks metadata for every batch image and exports only the accepted one', async () => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'opaque.png', mimeType: 'image/png', data: bytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check and export transparent PNGs', steps: [
      { id: 'batch', tool: 'inspect-image', params: { sourceAssetIds: [f.sourceAssetId, secondId], purpose: 'output', transparency: true } },
      { id: 'export-first', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' } },
      { id: 'export-second', tool: 'export-image', params: { sourceAssetId: secondId, format: 'png' } },
    ] });
    await f.service.runtime.flush();
    expect(f.exported).toEqual([f.sourceAssetId]);
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'export-second')?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
  } finally { await f.close(); }
});

it('keeps user acceptance effective for an inspection with saved per-image reports', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong head shape","issues":["Fix head shape"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect and export', steps: [{ id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } }] });
    await f.service.runtime.flush();
    await f.service.runtime.acceptStep(run.id, 'check');
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce({ text: '', cost: null, toolCalls: [{ id: 'export', type: 'function' as const, function: { name: 'export-image', arguments: JSON.stringify({ sourceAssetId: f.sourceAssetId, format: 'png' }) } }] });
    await f.service.runtime.sendMessage(run.id, '导出已确认的图片');
    await f.service.runtime.flush();
    expect(f.exported).toEqual([f.sourceAssetId]);
  } finally { await f.close(); }
});

it('preserves concrete review defects in the corrective request and saved inspection', async () => {
  const f = await fixture();
  try {
    let checks = 0;
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify(++checks === 1
      ? { verdict: 'needs-review', summary: 'The head is inaccurate', issues: ['Replace the four protruding lenses with recessed lenses'] }
      : { verdict: 'passed', summary: 'Lenses are recessed', issues: [] }), cost: null });
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the head' });
    await f.service.runtime.flush();
    expect(f.taskService.listTasks()[0]?.requestText).toContain('Replace the four protruding lenses with recessed lenses');
    const saved = (await createAgentRunStore(f.workspace).load()).find((entry) => entry.id === run.id)!;
    expect(saved.steps.find((step) => step.tool === 'inspect-image')?.acceptance?.checks).toContainEqual(expect.objectContaining({ id: 'visual', evidence: 'Replace the four protruding lenses with recessed lenses' }));
  } finally { await f.close(); }
});

it('reviews the source and corrected image together with the original concrete defects', async () => {
  const f = await fixture();
  try {
    const requests: Array<Parameters<OpenAICompatibleAdapter['analyzeVision']>[0]> = [];
    f.adapter.analyzeVision = async (request) => {
      requests.push(request);
      return { text: JSON.stringify(requests.length === 1
        ? { verdict: 'needs-review', summary: 'Head mismatch', issues: ['Recess the four eye lenses'] }
        : { verdict: 'needs-review', summary: 'Head mismatch remains', issues: ['Recess the four eye lenses'], comparison: { verdict: 'unchanged', summary: 'The lenses did not change' } }), cost: null };
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the head', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recess the lenses' } },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct', purpose: 'output' } },
    ] });
    await f.service.runtime.flush();
    const assets = createAssetStore(f.workspace);
    const output = f.service.runtime.get(run.id)!.artifacts.find((artifact) => artifact.sourceStepId === 'correct')!;
    const sourceBytes = await assets.readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: f.sourceAssetId });
    const resultBytes = await assets.readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: output.assetId! });
    expect(requests[1]?.images).toEqual([
      { base64: Buffer.from(sourceBytes!).toString('base64'), mimeType: 'image/png' },
      { base64: Buffer.from(resultBytes!).toString('base64'), mimeType: 'image/jpeg' },
    ]);
    expect(requests[1]?.prompt).toContain('Recess the four eye lenses');
  } finally { await f.close(); }
});

it.each(['unchanged', 'regressed', 'unverified', 'missing'] as const)('stops %s corrections before another image call or budget approval', async (verdict) => {
  const f = await fixture();
  try {
    let checks = 0;
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'The head is inaccurate', issues: ['Recess the four eye lenses'], ...(++checks > 1 && verdict !== 'missing' ? { comparison: { verdict, summary: 'No verified improvement to the eye lenses' } } : {}) }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the head', budget: { correctionsPerImage: 10 }, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recess the lenses' } },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct', purpose: 'output' } },
      { id: 'repeat', tool: 'edit-image', correctionOf: 'recheck', params: { sourceStepId: 'correct', prompt: 'Try the same head correction again' } },
    ] });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_CORRECTION_NO_PROGRESS', approvals: [] });
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'repeat')).toMatchObject({ state: 'waiting-input', taskIds: undefined });
  } finally { await f.close(); }
});

it('allows another correction when comparison confirms relevant improvement', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'One lens still needs adjustment', issues: ['Recess the final lens'], comparison: { verdict: 'improved', summary: 'Three of the four lenses are now recessed' } }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the eye lenses', budget: { correctionsPerImage: 2 }, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recess the lenses' } },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct', purpose: 'output' } },
      { id: 'finish', tool: 'edit-image', correctionOf: 'recheck', params: { sourceStepId: 'correct', prompt: 'Recess the last lens' } },
    ] });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit', 'edit']);
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'finish')?.state).toBe('completed');
  } finally { await f.close(); }
});

it('keeps stalled and improving image branches independent even when their outputs share bytes', async () => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: 'red' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: bytes }] });
    const secondId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    let checks = 0;
    f.adapter.analyzeVision = async () => {
      const current = ++checks;
      return { text: JSON.stringify({ verdict: 'needs-review', summary: 'Lens placement', issues: ['Recess the last lens'], ...(current === 2 || current === 4 ? { comparison: { verdict: current === 2 ? 'unchanged' : 'improved', summary: current === 2 ? 'No lens moved' : 'Three lenses now match' } } : {}) }), cost: null };
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct both images', budget: { correctionsPerImage: 10 }, steps: [
      { id: 'check-a', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'edit-a', tool: 'edit-image', correctionOf: 'check-a', params: { sourceAssetId: f.sourceAssetId, prompt: 'Correct image A' } },
      { id: 'review-a', tool: 'inspect-image', params: { sourceStepId: 'edit-a', purpose: 'output' } },
      { id: 'check-b', tool: 'inspect-image', params: { sourceAssetId: secondId, purpose: 'output' } },
      { id: 'edit-b', tool: 'edit-image', correctionOf: 'check-b', params: { sourceAssetId: secondId, prompt: 'Correct image B' } },
      { id: 'review-b', tool: 'inspect-image', params: { sourceStepId: 'edit-b', purpose: 'output' } },
      { id: 'finish-b', tool: 'edit-image', correctionOf: 'review-b', params: { sourceStepId: 'edit-b', prompt: 'Finish the last lens in B' } },
      { id: 'repeat-a', tool: 'edit-image', correctionOf: 'review-a', params: { sourceStepId: 'edit-a', prompt: 'Repeat image A' } },
    ] });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.artifacts.find((artifact) => artifact.sourceStepId === 'edit-a')?.assetId).toBe(result.artifacts.find((artifact) => artifact.sourceStepId === 'edit-b')?.assetId);
    expect(result.steps.find((step) => step.id === 'finish-b')?.state).toBe('completed');
    expect(result.steps.find((step) => step.id === 'repeat-a')?.state).toBe('waiting-input');
    expect(f.imageCalls).toEqual(['edit', 'edit', 'edit']);
  } finally { await f.close(); }
});

it('stops a replanned edit of the original source after a correction fails to improve', async () => {
  const f = await fixture();
  try {
    let calls = 0;
    f.adapter.chat = async () => ++calls === 1
      ? singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output' })
      : singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Try the same correction on the original' });
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'Incorrect head', issues: ['Recess the lenses'], comparison: { verdict: 'unchanged', summary: 'The lenses are still protruding' } }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the head' });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_CORRECTION_NO_PROGRESS', approvals: [] });
  } finally { await f.close(); }
});

it('keeps the no-progress stop after restoring a legacy inspection without comparison data', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'Incorrect head', issues: ['Recess the lenses'], comparison: { verdict: 'unchanged', summary: 'No lens moved' } }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the head', budget: { correctionsPerImage: 10 }, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recess the lenses' } },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct', purpose: 'output' } },
    ] });
    await f.service.runtime.flush(); await f.service.runtime.shutdown();
    const snapshot = f.service.runtime.get(run.id)!;
    for (const acceptance of [...snapshot.steps.map((step) => step.acceptance), ...snapshot.artifacts.map((artifact) => artifact.acceptance)]) {
      if (acceptance) acceptance.checks = acceptance.checks.filter((check) => check.id !== 'correction-progress');
    }
    snapshot.state = 'paused';
    snapshot.steps.push({ id: 'repeat', tool: 'edit-image', correctionOf: 'recheck', params: { sourceStepId: 'correct', prompt: 'Try the same correction again' }, dependsOn: ['recheck'], state: 'pending', attempt: 0, paid: true, messageId: snapshot.messages![0]!.id });
    await createAgentRunStore(f.workspace).save(snapshot);
    const reopened = await f.reopen();
    try {
      await reopened.runtime.resume(run.id); await reopened.runtime.flush();
      expect(f.imageCalls).toEqual(['edit']);
      expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_CORRECTION_NO_PROGRESS', approvals: [] });
    } finally { await reopened.runtime.shutdown(); }
  } finally { await f.close(); }
});

it('allows a new user request to change a previously stalled image', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'Incorrect head', issues: ['Recess the lenses'], comparison: { verdict: 'unchanged', summary: 'No lens moved' } }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix the head', budget: { correctionsPerImage: 10 }, steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recess the lenses' } },
      { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct', purpose: 'output' } },
      { id: 'repeat', tool: 'edit-image', correctionOf: 'recheck', params: { sourceStepId: 'correct', prompt: 'Try the same correction again' } },
    ] });
    await f.service.runtime.flush();
    f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: 'Done.', cost: null })).mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Replace the whole head with a flat blue oval' }));
    await f.service.runtime.sendMessage(run.id, '明确改成蓝色椭圆头部，其他部分保留');
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit', 'edit']);
    expect(f.service.runtime.get(run.id)?.steps.at(-2)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('applies new discussion guidance before any automatic edit for an older failed inspection', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output' }))
      .mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'Which direction should we discuss?' }))
      .mockResolvedValueOnce({ text: 'The headline could use wider spacing.', cost: null });
    f.adapter.chat = chat;
    let finishInspection!: () => void;
    let inspecting = false;
    f.adapter.analyzeVision = async () => { if (!inspecting) { inspecting = true; await new Promise<void>((resolve) => { finishInspection = resolve; }); } return { text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null }; };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect and correct this product title' });
    await vi.waitFor(() => expect(inspecting).toBe(true));
    await f.service.runtime.sendMessage(run.id, 'Do not modify the image, just discuss the design');
    finishInspection();
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    const updated = f.service.runtime.get(run.id)!;
    expect(updated).toMatchObject({ state: 'completed', steps: [
      { tool: 'inspect-image', messageId: updated.messages![0]!.id, acceptance: { status: 'failed' } },
      { tool: 'discuss', messageId: updated.messages![1]!.id, state: 'completed', summary: 'Which direction should we discuss?' },
    ] });
    expect(chat).toHaveBeenCalledTimes(2);
    await f.service.runtime.sendMessage(run.id, 'Discuss the typography');
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(3);
    expect(f.service.runtime.get(run.id)?.steps.at(-1)).toMatchObject({ tool: 'discuss', state: 'completed', summary: 'The headline could use wider spacing.' });
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('does not resubmit an interrupted correction with an unknown provider result', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Incorrect title","issues":["Text is incorrect"]}', cost: null });
    let providerSignal: AbortSignal | undefined;
    f.adapter.editImage = async (_input, signal) => {
      f.imageCalls.push('edit');
      providerSignal = signal;
      return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the product title', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Fix' }, dependsOn: ['check'] },
    ] });
    await vi.waitFor(() => expect(providerSignal).toBeDefined());
    await f.service.runtime.pause(run.id);
    await f.service.runtime.resume(run.id); await f.service.runtime.flush();
    expect(providerSignal?.aborted).toBe(true);
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', corrections: { [f.sourceAssetId]: 1 }, approvals: [{ kind: 'retry-unknown', stepId: 'correct' }] });
  } finally { await f.close(); }
});

it('dispatches one unknown correction retry after approval and a reserved correction allowance', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Incorrect title","issues":["Text is incorrect"]}', cost: null });
    f.adapter.editImage = async () => { f.imageCalls.push('edit'); throw new Error('PROVIDER_RESULT_UNKNOWN'); };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct the product title', steps: [
      { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } },
      { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Fix' }, dependsOn: ['check'] },
    ] });
    await f.service.runtime.flush();
    const first = f.service.runtime.get(run.id)!;
    const childId = first.steps[1]!.taskIds![0]!;
    const approval = first.approvals.find((entry) => entry.kind === 'retry-unknown' && entry.state === 'pending')!;
    expect(f.imageCalls).toEqual(['edit']);
    await f.service.runtime.approve(run.id, approval.id); await f.service.runtime.flush();
    const budget = f.service.runtime.get(run.id)!.approvals.find((entry) => entry.kind === 'budget' && entry.state === 'pending')!;
    expect(budget).toMatchObject({ requestedLimits: { correctionsPerImage: 2 } });
    expect(f.imageCalls).toEqual(['edit']);
    await f.service.runtime.approve(run.id, budget.id); await f.service.runtime.flush();
    const second = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toEqual(['edit', 'edit']);
    expect(second).toMatchObject({ state: 'waiting-approval', corrections: { [f.sourceAssetId]: 2 }, budget: { used: { imageCalls: 2 } } });
    expect(second.steps[1]?.taskIds).toEqual([childId]);
    expect(f.taskService.listTasks()).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'unknown', requestId: childId, attempt: 2 })]));
    expect(second.approvals.filter((entry) => entry.state === 'pending')).toEqual([expect.objectContaining({ kind: 'retry-unknown', stepId: 'correct' })]);
    expect(second.approvals.find((entry) => entry.state === 'pending')?.id).not.toBe(approval.id);
    await f.service.runtime.resume(run.id); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit', 'edit']);
  } finally { await f.close(); }
});

it('verifies claims with selected exact quotes and leaves conflicting or invented citations unverified', async () => {
  const f = await fixture();
  let reopened: Awaited<ReturnType<typeof createDesignAgentService>> | undefined;
  try {
    const submitted = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect with sources', steps: [] });
    await f.service.runtime.flush();
    const stored = f.service.runtime.get(submitted.id)!;
    await createAgentRunStore(f.workspace).save({ ...stored, state: 'paused', steps: [{ id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, facts: ['Has a 2-year warranty', 'Made in France', 'Waterproof', 'Free returns', 'Lifetime warranty'], evidenceIds: ['source-selected', 'source-conflict'] }, dependsOn: [], state: 'pending', attempt: 0 }] });
    const source = { title: 'Product manual', url: 'https://example.com/manual', trust: 'external-untrusted', retrievedAt: new Date().toISOString() };
    await createAgentCheckpointStore(f.workspace).save(`evidence-${stored.id}`, [
      { ...source, id: 'source-selected', excerpt: 'The warranty lasts two years. Manufactured in France. Returns are free.' },
      { ...source, id: 'source-conflict', excerpt: 'Manufactured in Japan.' },
      { ...source, id: 'source-hidden', excerpt: 'Rated waterproof.' },
    ]);
    const chat = vi.fn(async () => ({ text: JSON.stringify({ claims: [
      { index: 0, verdict: 'supported', citations: [{ sourceId: 'source-selected', quote: 'The warranty lasts two years.' }] },
      { index: 1, verdict: 'contradictory', citations: [{ sourceId: 'source-selected', quote: 'Manufactured in France.' }, { sourceId: 'source-conflict', quote: 'Manufactured in Japan.' }] },
      { index: 2, verdict: 'supported', citations: [{ sourceId: 'source-hidden', quote: 'Rated waterproof.' }] },
      { index: 3, verdict: 'supported', citations: [{ sourceId: 'source-selected', quote: 'Free returns forever.' }] },
    ] }), cost: null }));
    f.adapter.chat = chat;
    reopened = await f.reopen();
    await reopened.runtime.resume(stored.id); await reopened.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(1);
    const finished = reopened.runtime.get(stored.id)!;
    expect(finished.budget.used.reasoningCalls).toBe(2);
    expect(finished.steps[0]?.acceptance?.checks.filter((check) => check.method === 'source-evidence')).toMatchObject([
      { id: 'fact-0', status: 'passed', evidenceIds: ['source-selected'] }, { id: 'fact-1', status: 'unverified', evidenceIds: ['source-selected', 'source-conflict'] }, { id: 'fact-2', status: 'unverified', evidenceIds: [] }, { id: 'fact-3', status: 'unverified', evidenceIds: [] }, { id: 'fact-4', status: 'unverified', evidenceIds: [] },
    ]);
    expect(finished.steps[0]?.acceptance?.status).toBe('unverified');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('stops polling a stale paid child and requires confirmation before a resend', async () => {
  const f = await fixture();
  try {
    vi.useFakeTimers({ toFake: ['Date'] });
    let requests = 0;
    f.adapter.generateImage = async () => {
      requests++;
      return new Promise<never>(() => {});
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [
      { id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } },
    ] });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.steps[0]?.taskIds).toHaveLength(1));
    await vi.waitFor(() => expect(requests).toBe(1));
    vi.setSystemTime(Date.now() + 16 * 60_000);
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.state).toBe('waiting-approval'));
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ steps: [{ state: 'unknown' }], approvals: [{ kind: 'retry-unknown', state: 'pending' }] });
    expect(f.taskService.listTasks()).toMatchObject([{ state: 'unknown' }]);
    expect(requests).toBe(1);
  } finally { vi.useRealTimers(); await f.close(); }
});

it('pauses automatic planning on an import failure and resumes the saved output from chat', async () => {
  const f = await fixture({ failImportOnce: true });
  try {
    const draw = singleTool('generate-image', { prompt: 'product', width: 20, height: 20 });
    f.adapter.chat = async () => f.taskService.listTasks().some(task => task.state === 'completed')
      ? { text: 'Done', cost: null } : draw;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate an image' });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', steps: [{ state: 'failed', errorCode: 'LOCAL_STORAGE_WRITE_FAILED' }] });
    await f.service.runtime.sendMessage(run.id, '继续'); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', artifacts: [expect.objectContaining({ kind: 'image' })] });
    expect(f.imageCalls).toEqual(['generate']);
  } finally { await f.close(); }
});

it('retries a child persistence failure from its saved checkpoint without paying again', async () => {
  const f = await fixture({ failImportOnce: true });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [{ id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    const first = f.service.runtime.get(run.id)!;
    expect(first.steps[0]).toMatchObject({ state: 'failed', errorCode: 'LOCAL_STORAGE_WRITE_FAILED' });
    const childId = first.steps[0]!.taskIds![0]!;
    expect(f.taskService.getTask(childId)?.imageCheckpoint?.stage).toBe('ready');
    await f.service.runtime.resume(run.id); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'completed', taskIds: [childId] });
    expect(f.taskService.listTasks()).toEqual(expect.arrayContaining([expect.objectContaining({ state: 'completed', attempt: 2, requestId: childId })]));
  } finally { await f.close(); }
});

it('retries generated-image download from the saved checkpoint without creating a new generation step', async () => {
  const f = await fixture({ generatedPersistenceFailures: 1 });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [
      { id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } },
    ] });
    await f.service.runtime.flush();

    expect(f.imageCalls).toEqual(['generate']);
    expect(f.taskService.listTasks().filter((task) => task.capability === 'image-generation')).toHaveLength(2);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', acceptance: { status: 'unverified' }, steps: [
      { id: 'draw', tool: 'generate-image', state: 'completed' },
    ] });
    expect(f.service.runtime.get(run.id)?.artifacts).toContainEqual(expect.objectContaining({ kind: 'image' }));
  } finally { await f.close(); }
});

it('pauses after the bounded generated-image download retry fails instead of replanning generation', async () => {
  const f = await fixture({ generatedPersistenceFailures: 2 });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [
      { id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } },
    ] });
    await f.service.runtime.flush();

    expect(f.imageCalls).toEqual(['generate']);
    expect(f.taskService.listTasks().filter((task) => task.capability === 'image-generation')).toHaveLength(2);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'GENERATED_IMAGE_DOWNLOAD_TIMEOUT', steps: [
      { id: 'draw', tool: 'generate-image', state: 'failed', errorCode: 'GENERATED_IMAGE_DOWNLOAD_TIMEOUT' },
    ] });

    await f.service.runtime.sendMessage(run.id, 'continue');
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ id: 'draw', state: 'completed' });
  } finally { await f.close(); }
});

it('reports the result retrieval stage while the paid image is already checkpointed', async () => {
  let release!: () => void;
  const downloading = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture({ downloadGeneratedImage: () => downloading });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [
      { id: 'draw', tool: 'generate-image', params: { prompt: 'product' } },
    ] });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'running', imageResultStage: 'retrieving' }));
    expect(f.taskService.listTasks()[0]?.imageCheckpoint?.stage).toBe('generated');
    expect(f.imageCalls).toEqual(['generate']);
    release();
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { release(); await f.close(); }
});

it.each(['generate-image', 'edit-image'] as const)('recovers a connection reset during %s by downloading the saved output', async (tool) => {
  const download = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('GENERATED_IMAGE_URL_FETCH_FAILED'));
  const f = await fixture({ downloadGeneratedImage: download });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make one poster', steps: [
      { id: 'image', tool, params: { prompt: 'product', width: 20, height: 20, ...(tool === 'edit-image' ? { sourceAssetId: f.sourceAssetId } : {}) } },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ id: 'image', state: 'completed' }], budget: { used: { imageCalls: 1 } } });
    expect(f.imageCalls).toEqual([tool === 'edit-image' ? 'edit' : 'generate']);
    expect(download).toHaveBeenCalledTimes(2);
    expect(f.taskService.listTasks()).toHaveLength(2);
    expect(f.service.runtime.get(run.id)?.artifacts).toContainEqual(expect.objectContaining({ kind: 'image', designId: expect.any(String) }));
  } finally { await f.close(); }
});

it.each([
  ['generate-image', 'GENERATED_IMAGE_URL_FETCH_FAILED', 2],
  ['edit-image', 'GENERATED_IMAGE_URL_FETCH_FAILED', 2],
  ['edit-image', 'GENERATED_IMAGE_URL_HTTP_503', 2],
  ['edit-image', 'GENERATED_IMAGE_URL_HTTP_403', 1],
  ['edit-image', 'GENERATED_IMAGE_URL_NOT_IMAGE', 1],
] as const)('pauses %s on %s and resumes its saved output after restart without generating again', async (tool, errorCode, downloadAttempts) => {
  const download = vi.fn<() => Promise<void>>(async () => { throw new Error(errorCode); });
  const f = await fixture({ downloadGeneratedImage: download });
  let reopened: Awaited<ReturnType<typeof createDesignAgentService>> | undefined;
  try {
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make one poster', steps: [
      { id: 'image', tool, params: { prompt: 'product', width: 20, height: 20, ...(tool === 'edit-image' ? { sourceAssetId: f.sourceAssetId } : {}) } },
    ] });
    await f.service.runtime.flush();
    const paused = f.service.runtime.get(run.id)!;
    expect(paused).toMatchObject({ state: 'paused', pauseReason: errorCode, steps: [{ id: 'image', state: 'failed', errorCode }], budget: { used: { imageCalls: 1 } } });
    expect(chat).not.toHaveBeenCalled();
    expect(download).toHaveBeenCalledTimes(downloadAttempts);
    expect(f.taskService.listTasks()).toHaveLength(downloadAttempts);
    expect(f.taskService.listTasks().every(task => task.imageCheckpoint?.stage === 'generated')).toBe(true);
    await f.service.runtime.shutdown();
    reopened = await f.reopen();
    await reopened.runtime.resume(run.id); await reopened.runtime.flush();
    expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: errorCode });
    expect(download).toHaveBeenCalledTimes(downloadAttempts + 1);
    download.mockImplementation(async () => undefined);
    await reopened.runtime.resume(run.id); await reopened.runtime.flush();
    expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'completed', steps: [{ id: 'image', state: 'completed', taskIds: paused.steps[0]!.taskIds }], budget: { used: { imageCalls: 1 } } });
    expect(f.imageCalls).toEqual([tool === 'edit-image' ? 'edit' : 'generate']);
    expect((await f.projects.getProjectMetadata(f.projectId))?.designs).toHaveLength(1);
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('recovers a persisted child that was created before the run stored its task link', async () => {
  const f = await fixture();
  let reopened: Awaited<ReturnType<typeof createDesignAgentService>> | undefined;
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [{ id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    const stored = f.service.runtime.get(run.id)!;
    await createAgentRunStore(f.workspace).save({ ...stored, state: 'running', steps: stored.steps.map((step) => ({ ...step, state: 'running', taskIds: undefined, artifactIds: [] })), artifacts: [] });
    reopened = await f.reopen();
    await reopened.runtime.resume(run.id); await reopened.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(reopened.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'completed', taskIds: stored.steps[0]?.taskIds });
    expect(reopened.runtime.get(run.id)?.budget.used.imageCalls).toBe(1);
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('uses the selected model protocol and bounded project context for app-owned planning', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss layout' });
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ toolMode: 'native', maxToolCalls: 1 }), expect.any(AbortSignal));
    const request = chat.mock.calls[0]![0];
    expect(request.tools?.map((tool) => tool.function.name)).toEqual(expect.arrayContaining(['read-project', 'discuss', 'generate-image']));
    expect(request.messages[1]?.content).toContain('Discuss layout');
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('offers the structured planner one action per turn and supplies the resulting image on the next turn', async () => {
  const f = await fixture({ toolMode: 'structured' });
  try {
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Create a poster' }));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Create a poster' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(chat).toHaveBeenCalledTimes(2);
    for (const [request] of chat.mock.calls) expect(request).toMatchObject({ toolMode: 'structured', maxToolCalls: 1 });
    expect(chat.mock.calls[0]![0].messages[0]!.content).toContain('exactly one next tool call per turn');
    const context = chat.mock.calls[1]![0].messages[1]!.content;
    expect(context).toContain(result.steps[0]!.id);
    expect(context).toContain(result.artifacts[0]!.assetId);
    expect(result.state).toBe('completed');
  } finally { await f.close(); }
});

it('retries once with a protocol correction when a structured planner response is invalid', async () => {
  const f = await fixture({ toolMode: 'structured' });
  try {
    const protocolFailure = Object.assign(new Error('Provider returned invalid SSE payload.'), {
      kind: 'invalid_response',
      streamFailure: { phase: 'sse-frame-payload', frameIndex: 12, framePreview: '{}', protocolErrorCode: 'PROVIDER_TOOL_RESPONSE_INVALID' },
    });
    const chat = vi.fn(f.adapter.chat)
      .mockRejectedValueOnce(protocolFailure)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Create a poster' }))
      .mockResolvedValueOnce({ text: 'The poster is on the canvas.', cost: null });
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Create a poster' });
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(3);
    const retry = chat.mock.calls[1]![0];
    expect(retry).toMatchObject({ toolMode: 'structured', maxToolCalls: 1, tools: chat.mock.calls[0]![0].tools });
    expect(retry.messages.at(-1)).toMatchObject({ role: 'system', content: expect.stringContaining('Protocol correction') });
    expect(retry.messages.slice(0, -1)).toEqual(chat.mock.calls[0]![0].messages);
    expect(chat.mock.calls[2]![0].messages[1]!.content).toContain(f.latestOutputStepId());
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)).toMatchObject({
      state: 'completed', budget: { used: { reasoningCalls: 3, imageCalls: 1, toolExecutions: 2 } },
      steps: [{ tool: 'generate-image', state: 'completed' }, { tool: 'discuss', summary: 'The poster is on the canvas.' }],
    });
  } finally { await f.close(); }
});

// Planner acceptance: actual scoped assets, references, brief/designer snapshot and
// conversation history are required context; missing assets fail before dispatch.
it.each(['native', 'structured'] as const)('plans conversation using %s with current project references and a disabled compatibility flag', async (toolMode) => {
  const f = await fixture({ enabled: false, toolMode });
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { brief: 'Summer campaign', designerSnapshot: { name: 'Paper', rules: ['Leave margins'] }, designs: [{ id: 'reference', assetId: f.sourceAssetId, kind: 'reference', sourceTaskId: 'reference', title: 'Product reference', width: 20, height: 20, createdAt: new Date().toISOString() }] } });
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss layout', contextAssetIds: [f.sourceAssetId], preferences: { imageCount: 2, generationRatio: '16:9' } });
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ toolMode }), expect.any(AbortSignal));
    const context = chat.mock.calls[0]![0].messages[1]!.content;
    expect(context).toContain('Summer campaign'); expect(context).toContain('Leave margins');
    expect(context).toContain(f.sourceAssetId); expect(context).toContain('Product reference');
    expect(context).toContain('product.png'); expect(context).toContain('Discuss layout');
    expect(context).toContain('"imageCount":2'); expect(context).toContain('16:9');
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('fits a 5000-character goal exactly once under default planner limits', async () => {
  const f = await fixture();
  try {
    const goal = `Discuss layout ${'x'.repeat(4985)}`;
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    expect(chat).toHaveBeenCalledTimes(1);
    const context = String(chat.mock.calls[0]![0].messages[1]!.content);
    expect(context.split(goal)).toHaveLength(2);
  } finally { await f.close(); }
});

it('keeps the asset catalog optional and bounded while retaining the attached image', async () => {
  const f = await fixture();
  try {
    const assets = createAssetStore(f.workspace);
    const items = Array.from({ length: 80 }, (_, index) => ({ name: `image-${index}-${'long'.repeat(40)}.svg`, mimeType: 'image/svg+xml', data: `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><text>${index}</text></svg>` }));
    await assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items });
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss the attached image', contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    const context = String(chat.mock.calls[0]![0].messages[1]!.content);
    expect(context).toContain(f.sourceAssetId); expect(context).toContain('read-project');
    expect(context).not.toContain('image-79-');
  } finally { await f.close(); }
});

it('reads current references, attached assets and designer snapshot through read-project', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { brief: 'Fresh project brief', designerSnapshot: { rules: ['Use paper'] }, designs: [{ id: 'reference', assetId: f.sourceAssetId, kind: 'reference', sourceTaskId: 'reference', title: 'Reference', width: 20, height: 20, createdAt: new Date().toISOString() }] } });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Read project', contextAssetIds: [f.sourceAssetId], steps: [{ id: 'read', tool: 'read-project', params: {} }] });
    await f.service.runtime.flush();
    const summary = JSON.parse(f.service.runtime.get(run.id)!.steps[0]!.summary!);
    expect(summary).toMatchObject({ brief: 'Fresh project brief', designerSnapshot: { rules: ['Use paper'] }, attachedAssetIds: [f.sourceAssetId], references: [{ assetId: f.sourceAssetId }], assets: [{ assetId: f.sourceAssetId, name: 'product.png' }] });
  } finally { await f.close(); }
});

it('rejects missing and foreign conversation references before any model call', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const other = await f.projects.createProjectContainer({ libraryId: f.libraryId, operationId: 'other-context', name: 'Other' });
    for (const input of [{ projectId: f.projectId, contextAssetIds: ['missing'] }, { projectId: other.projectId, contextAssetIds: [f.sourceAssetId] }]) {
      const run = await f.service.runtime.submit({ libraryId: f.libraryId, ...input, goal: 'Discuss reference' });
      await f.service.runtime.flush();
      expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_ASSET_NOT_IN_PROJECT' });
    }
    expect(chat).not.toHaveBeenCalled();
  } finally { await f.close(); }
});

it('refuses oversized required context before dispatch and uses configured output reservation', async () => {
  const f = await fixture({ context: { maxInputTokens: 500, modelContextTokens: 5000, reservedOutputTokens: 1024 } });
  try {
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss layout' });
    await f.service.runtime.flush();
    expect(chat).not.toHaveBeenCalled();
    expect(f.service.runtime.get(run.id)?.state).toBe('paused');
  } finally { await f.close(); }
  const roomy = await fixture({ context: { maxInputTokens: 16000, modelContextTokens: 18000, reservedOutputTokens: 1024 } });
  try {
    const chat = vi.fn(roomy.adapter.chat); roomy.adapter.chat = chat;
    await roomy.service.runtime.submit({ libraryId: roomy.libraryId, projectId: roomy.projectId, goal: 'Discuss layout' });
    await roomy.service.runtime.flush();
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 1024 }), expect.any(AbortSignal));
  } finally { await roomy.close(); }
});


it('stops search configuration failures without requesting more search budget and retains both failure stages', async () => {
  const f = await fixture({ providerId: 'openai', searchEnabled: true, nativeSearch: async () => { throw new Error('PROVIDER_SEARCH_TIMEOUT'); } });
  try {
    let sequence = 0;
    f.adapter.chat = async () => singleTool('search-web', { query: `head reference ${sequence++}` });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '搜索头部参考', budget: { searches: 1 } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result).toMatchObject({ state: 'paused', pauseReason: 'SEARCH_CREDENTIAL_REQUIRED', approvals: [], budget: { used: { searches: 1 } } });
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]?.summary).toContain('PROVIDER_SEARCH_TIMEOUT');
    expect(result.steps[0]?.summary).toContain('SEARCH_CREDENTIAL_REQUIRED');
    expect(f.diagnostics).toContainEqual(expect.objectContaining({ event: 'search.native.failed', error: { code: 'PROVIDER_SEARCH_TIMEOUT' }, stepId: result.steps[0]?.id }));
    expect(f.diagnostics).toContainEqual(expect.objectContaining({ event: 'search.fallback.failed', error: { code: 'SEARCH_CREDENTIAL_REQUIRED' } }));
  } finally { await f.close(); }
});

it('gives an explicit retry a fresh search allowance after a configuration failure', async () => {
  const f = await fixture({ providerId: 'openai', searchEnabled: true, nativeSearch: async () => { throw new Error('PROVIDER_SEARCH_TIMEOUT'); } });
  try {
    let sequence = 0;
    f.adapter.chat = async () => singleTool('search-web', { query: `different head reference ${sequence++}` });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '搜索头部参考', budget: { searches: 2 } });
    await f.service.runtime.flush();
    // Configuration failures stop immediately; a resumed request gets a fresh allowance.
    await f.service.runtime.sendMessage(run.id, '重试搜索'); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', approvals: [], budget: { used: { searches: 2 }, requestStart: { searches: 1 } } });
  } finally { await f.close(); }
});

it('reads image sources through vision instead of the page text extractor and reuses the verified result', async () => {
  const f = await fixture({ searchEnabled: true });
  try {
    const vision = vi.fn(async () => ({ text: 'The head has four eyes and a narrow central crest.', cost: null }));
    f.adapter.analyzeVision = vision;
    const url = 'https://www.kotobukiya.co.jp/images/head.jpg';
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#345678' } }).png().toBuffer();
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes).buffer, { headers: { 'content-type': 'image/png' } }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '查看头部参考', budget: { extracts: 1 }, steps: [
      { id: 'image-reference', tool: 'read-web', params: { urls: [url] } },
      { id: 'reuse-reference', tool: 'read-web', params: { urls: [url] } },
    ] });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result).toMatchObject({ state: 'completed', approvals: [], budget: { used: { extracts: 1, reasoningCalls: 1 } } });
    expect(vision).toHaveBeenCalledOnce();
    expect(vision).toHaveBeenCalledWith(expect.objectContaining({ images: [{ base64: expect.any(String), mimeType: 'image/png' }] }), expect.any(AbortSignal));
    await expect(f.service.listEvidence(run.id)).resolves.toEqual([expect.objectContaining({ url, retrieval: 'image', excerpt: expect.stringContaining('four eyes') })]);
    expect(result.steps[1]?.summary).toContain('four eyes');
    expect(result.artifacts).toHaveLength(1);
    await f.service.runtime.shutdown();
    const reopened = await f.reopen();
    try {
      f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('read-web', { urls: [url] })).mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: '已复用参考图。' }));
      await reopened.runtime.sendMessage(run.id, '再看一下同一个参考'); await reopened.runtime.flush();
      expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { extracts: 1 } } });
      expect(vision).toHaveBeenCalledOnce();
      await expect(reopened.listEvidence(run.id)).resolves.toHaveLength(1);
    } finally { await reopened.runtime.shutdown(); }
  } finally { vi.unstubAllGlobals(); await f.close(); }
});

it('does not treat unverified native results as successful retrieval', async () => {
  const f = await fixture({ providerId: 'openai', searchEnabled: true, nativeSearch: async () => [] });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '查找参考', steps: [{ id: 'empty', tool: 'search-web', params: { query: 'head' } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'failed', errorCode: 'SEARCH_CREDENTIAL_REQUIRED' });
  } finally { await f.close(); }
});


it('keeps an available image reference when the companion page reader is not configured', async () => {
  const f = await fixture({ searchEnabled: true });
  try {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#345678' } }).png().toBuffer();
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes).buffer, { headers: { 'content-type': 'image/png' } }));
    f.adapter.analyzeVision = async () => ({ text: 'Four visible eyes.', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '读取参考来源', steps: [{ id: 'mixed', tool: 'read-web', params: { urls: ['https://example.com/product/', 'https://example.com/head.png'] } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'completed', summary: expect.stringContaining('SEARCH_CREDENTIAL_REQUIRED') });
    await expect(f.service.listEvidence(run.id)).resolves.toEqual([expect.objectContaining({ url: 'https://example.com/head.png', retrieval: 'image' })]);
  } finally { vi.unstubAllGlobals(); await f.close(); }
});


it('uses fallback evidence after native search times out without losing the native failure diagnostic', async () => {
  const f = await fixture({ providerId: 'openai', searchEnabled: true, searchCredential: 'test-search-key', nativeSearch: async () => { throw new Error('PROVIDER_SEARCH_TIMEOUT'); } });
  try {
    vi.stubGlobal('fetch', async () => Response.json({ results: [{ url: 'https://example.com/release', title: 'Official release', content: 'Release details from fallback search.' }] }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '查找来源', steps: [{ id: 'fallback', tool: 'search-web', params: { query: 'official release' } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'completed', summary: expect.stringContaining('Release details from fallback search.') });
    await expect(f.service.listEvidence(run.id)).resolves.toEqual([expect.objectContaining({ url: 'https://example.com/release' })]);
    expect(f.diagnostics).toContainEqual(expect.objectContaining({ event: 'search.native.failed', error: { code: 'PROVIDER_SEARCH_TIMEOUT' } }));
  } finally { vi.unstubAllGlobals(); await f.close(); }
});

it('marks empty fallback results as failed instead of accepting missing evidence', async () => {
  const f = await fixture({ searchEnabled: true, searchCredential: 'test-search-key' });
  try {
    vi.stubGlobal('fetch', async () => Response.json({ results: [] }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '查找来源', steps: [{ id: 'empty-results', tool: 'search-web', params: { query: 'official release' } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ state: 'failed', errorCode: 'SEARCH_NO_RESULTS' });
    await expect(f.service.listEvidence(run.id)).resolves.toEqual([]);
  } finally { vi.unstubAllGlobals(); await f.close(); }
});


it('counts the second model request used to repair an empty planner response', async () => {
  const f = await fixture();
  try {
    let calls=0;
    f.adapter.chat=async()=>{calls++;return calls===1?{text:'',cost:null}:singleTool('discuss',{purpose:'reply',message:'Ready.'});};
    const run=await f.service.runtime.submit({libraryId:f.libraryId,projectId:f.projectId,goal:'Reply ready',budget:{reasoningCalls:1}});
    await f.service.runtime.flush();
    const result=f.service.runtime.get(run.id)!;
    expect(calls).toBeLessThanOrEqual(result.budget.used.reasoningCalls);
  }finally{await f.close();}
});

it('isolates one corrupt evidence checkpoint from the rest of the agent service', async () => {
  const f=await fixture();
  try {
    const run=await f.service.runtime.submit({libraryId:f.libraryId,projectId:f.projectId,goal:'Old task',steps:[]});await f.service.runtime.flush();await f.service.runtime.shutdown();
    await createAgentCheckpointStore(f.workspace).save('evidence-'+run.id,{invalid:'record'});
    let errorCode='';let reopened: Awaited<ReturnType<typeof f.reopen>>|undefined;
    try{reopened=await f.reopen();}catch(e){errorCode=e instanceof Error?e.message:'unknown';}
    if(reopened)await reopened.runtime.shutdown();
    expect(errorCode).toBe('');
  }finally{await f.close();}
});



it('completes an ordinary drawing while leaving its quality unverified', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'One poster' })).mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'The image is on the canvas.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成一张海报' }); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', acceptance: { status: 'unverified' } });
  } finally { await f.close(); }
});

it('rejects premature final replies and fills independent delivery slots without counting intermediate images', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster A' }))
      .mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'All three are ready too early.' }))
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster B' }))
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster C' }))
      .mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'All three posters are on the canvas.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成三张独立海报', preferences: { imageCount: 1 } }); await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('completed');
    expect(f.imageCalls).toHaveLength(3);
    expect(result.delivery?.expectedImageCount).toBe(3);
    expect(new Set(result.steps.filter(step => step.tool === 'generate-image').map(step => step.deliverySlotId)).size).toBe(3);
    expect(result.steps.some(step => step.summary?.includes('too early'))).toBe(false);
  } finally { await f.close(); }
});

it('stops after three premature completions with no new output instead of claiming missing images exist', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster A' })).mockImplementation(async () => singleTool('discuss', { purpose: 'reply', message: 'Three posters are ready.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成三张图片' }); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'partial', pauseReason: 'AGENT_DELIVERY_INCOMPLETE', delivery: { completionAttempts: { count: 3 } }, approvals: [] });
    expect(f.imageCalls).toHaveLength(1);
    expect(f.service.runtime.get(run.id)?.steps.some(step => step.tool === 'discuss')).toBe(false);
  } finally { await f.close(); }
});


it('reuses an identical already successful edit in a saved plan without another image call', async () => {
  const f = await fixture();
  try {
    const params = { sourceAssetId: f.sourceAssetId, prompt: 'Make background red' };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Edit the image', steps: [{ id: 'first-edit', tool: 'edit-image', params }, { id: 'cached-edit', tool: 'edit-image', params }] }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)?.steps[1]).toMatchObject({ state: 'completed', reusedFrom: 'first-edit' });
  } finally { await f.close(); }
});

it('stops applying the same edit again to its own output instead of reporting successful completion', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Edit the image', steps: [
      { id: 'first-edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Make background red' } },
      { id: 'repeat-edit', tool: 'edit-image', params: { sourceStepId: 'first-edit', prompt: 'Make background red' } },
    ] }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_DUPLICATE_OPERATION' });
  } finally { await f.close(); }
});


it('restores delivery accounting for a legacy saved image without regenerating it', async () => {
  const f = await fixture(); let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成一张图片', steps: [{ id: 'image', tool: 'generate-image', params: { prompt: 'Poster' } }] }); await f.service.runtime.flush();
    const saved = f.service.runtime.get(run.id)!; delete saved.delivery; saved.state = 'paused';
    for (const step of saved.steps) delete step.deliverySlotId;
    await f.service.runtime.shutdown(); await createAgentRunStore(f.workspace).save(saved);
    reopened = await f.reopen(); await reopened.runtime.resume(run.id); await reopened.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(reopened.runtime.get(run.id)).toMatchObject({ state: 'completed', delivery: { expectedImageCount: 1 } });
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('completes the first eight of twelve outputs and requests approval for the remaining four', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = async () => singleTool('generate-image', { prompt: 'First poster' });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成12张图片' }); await f.service.runtime.flush();
    expect(f.imageCalls).toHaveLength(8);
    expect(f.service.runtime.get(run.id)).toMatchObject({
      state: 'waiting-approval',
      budget: { used: { imageCalls: 8 } },
      plan: { completed: 8 },
      approvals: [expect.objectContaining({ kind: 'budget', state: 'pending', requestedLimits: { imageCalls: 12 } })],
    });
    expect(f.service.runtime.get(run.id)?.delivery?.slots).toHaveLength(12);
  } finally { await f.close(); }
});

it('rejects an unknown output slot before reserving an image request', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = async () => singleTool('generate-image', { prompt: 'Poster', _meta: { deliverySlotId: 'foreign-slot' } });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成一张图片' }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_PLAN_FAILURE', consecutivePlanFailures: 3, budget: { used: { imageCalls: 0, reasoningCalls: 3 } } });
  } finally { await f.close(); }
});


it('binds two explicitly planned edit targets even when the composer defaults to one output', async () => {
  const f = await fixture();
  try {
    const bytes = await sharp({ create: { width: 24, height: 20, channels: 3, background: '#ff0000' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'unit2.png', mimeType: 'image/png', data: bytes }] });
    const other = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const delivery = { expectedImageCount: 2, slots: [{ id: 'image-1', brief: 'Unit 0 head', sourceAssetId: f.sourceAssetId }, { id: 'image-2', brief: 'Unit 2 head', sourceAssetId: other }] };
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Fix unit 0 head', _meta: { delivery, deliverySlotId: 'image-1' } }))
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: other, prompt: 'Fix unit 2 head', _meta: { deliverySlotId: 'image-2' } }))
      .mockResolvedValueOnce(singleTool('discuss', { purpose: 'reply', message: 'Both heads updated.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '修改0号机和2号机的头部', contextAssetIds: [f.sourceAssetId, other], preferences: { imageCount: 1 } }); await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result).toMatchObject({ state: 'completed', delivery: { expectedImageCount: 2 } });
    expect(f.imageCalls).toEqual(['edit', 'edit']);
    expect(result.steps.filter(step => step.tool === 'edit-image').map(step => [step.params.sourceAssetId, step.deliverySlotId])).toEqual([[f.sourceAssetId, 'image-1'], [other, 'image-2']]);
  } finally { await f.close(); }
});


it('reserves protocol repair before a malformed stream can trigger another provider request', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(async () => singleTool('discuss', { purpose: 'reply', message: 'Repaired' })); f.adapter.chat = chat;
    f.adapter.streamChat = () => ({ [Symbol.asyncIterator]: () => ({ next: async () => { throw Object.assign(new Error('malformed protocol'), { streamFailure: { protocolErrorCode: 'PROVIDER_TOOL_RESPONSE_INVALID' } }); } }) });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Say ready', budget: { reasoningCalls: 1 } }); await f.service.runtime.flush();
    expect(chat).not.toHaveBeenCalled();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', budget: { used: { reasoningCalls: 1 } }, approvals: [{ requestedLimits: { reasoningCalls: 2 } }] });
  } finally { await f.close(); }
});

it('keeps a delivery contract immutable after the first image request is dispatched', async () => {
  const f = await fixture();
  try {
    const delivery = { expectedImageCount: 2, slots: [{ id: 'image-1', brief: 'A' }, { id: 'image-2', brief: 'B' }] };
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'First poster' })).mockImplementation(async () => singleTool('generate-image', { prompt: 'Second poster', _meta: { delivery } }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate a poster' }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_PLAN_FAILURE', delivery: { expectedImageCount: 1 } });
  } finally { await f.close(); }
});

it('delivers the remaining mascot combinations from earlier attachments on a follow-up', async () => {
  const f = await fixture();
  try {
    const cats = await Promise.all(['red', 'blue', 'green'].map(async (color) => {
      const bytes = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } }).png().toBuffer();
      const [result] = await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId,
        items: [{ name: `${color}-cat.png`, mimeType: 'image/png', data: bytes }] });
      if (result?.status !== 'success') throw new Error('Fixture reference import failed');
      return result.asset.id;
    }));
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId,
      goal: '先看看这几张猫咪参考图', contextAssetIds: cats, preferences: { imageCount: 1 } });
    await f.service.runtime.flush();
    const slots = cats.map((reference, index) => ({ id: `image-${index + 1}`, brief: `Mascot ${index + 1}`,
      sourceAssetId: f.sourceAssetId, referenceAssetIds: [reference] }));
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetIds: cats, purpose: 'reference' }));
    for (const [index, slot] of slots.entries()) {
      chat.mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Pair the reference mascot with the logo',
        _meta: { deliverySlotId: slot.id, ...(index === 0 ? { delivery: { expectedImageCount: 3, slots } } : {}) } }));
    }
    f.adapter.chat = chat.mockResolvedValue({ text: '三个搭配已完成。', cost: null });
    const edit = vi.fn(f.adapter.editImage!);
    f.adapter.editImage = edit;

    await f.service.runtime.sendMessage(started.id, '其他几个猫咪形象的图呢？也搭配一下。');
    await f.service.runtime.flush();

    const result = f.service.runtime.get(started.id)!;
    expect(result).toMatchObject({ state: 'completed', delivery: { expectedImageCount: 3, slots } });
    expect(edit).toHaveBeenCalledTimes(3);
    for (const [index, [input]] of edit.mock.calls.entries()) {
      const bytes = await f.assets.readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: cats[index]! });
      expect(input.referenceImages).toHaveLength(1);
      expect(new Uint8Array(await input.referenceImages![0]!.arrayBuffer())).toEqual(bytes);
    }
  } finally { await f.close(); }
});

it('feeds rejected delivery fields back into replanning and completes the corrected request', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster', _meta: { delivery: {
        expectedImageCount: 2, slots: [{ id: 'one', brief: 'Poster' }, { id: 'two', brief: 'Another poster' }],
      } } }))
      .mockImplementationOnce(async (request) => request.messages.some(message => typeof message.content === 'string' && message.content.includes('expectedImageCount must match'))
        ? singleTool('generate-image', { prompt: 'Poster' }) : { text: 'Unable to repair the plan.', cost: null })
      .mockResolvedValue({ text: 'Poster saved.', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成一张海报' });
    await f.service.runtime.flush();

    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    expect(f.imageCalls).toEqual(['generate']);
  } finally { await f.close(); }
});

it.each(['继续', '重试。'])('continues a delivery planning pause on the same user message with %s', async (command) => {
  const f = await fixture();
  try {
    f.adapter.chat = async () => singleTool('generate-image', { prompt: 'Poster', _meta: { delivery: { expectedImageCount: 2, slots: [] } } });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成一张海报' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.pauseReason).toBe('AGENT_REPEATED_PLAN_FAILURE');
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Poster' }))
      .mockResolvedValue({ text: 'Poster saved.', cost: null });

    await f.service.runtime.sendMessage(run.id, command);
    await f.service.runtime.flush();

    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', messages: run.messages, delivery: { expectedImageCount: 1 } });
    expect(f.imageCalls).toEqual(['generate']);
  } finally { await f.close(); }
});

it('resumes a saved retry message using the original four cutout sources', async () => {
  const f = await fixture();
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const sources = [f.sourceAssetId];
    for (const color of ['red', 'blue', 'green']) {
      const data = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } }).png().toBuffer();
      const [result] = await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId,
        items: [{ name: `${color}-logo.png`, mimeType: 'image/png', data }] });
      if (result?.status !== 'success') throw new Error('Fixture source import failed');
      sources.push(result.asset.id);
    }
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, steps: [],
      goal: '将这几张图的猫咪头部单独抠出来，作为透明底的图片备用。', contextAssetIds: sources });
    await f.service.runtime.flush();
    const saved = f.service.runtime.get(started.id)!;
    saved.messages!.push({ id: 'legacy-retry', role: 'user', text: '重试。', createdAt: saved.updatedAt });
    saved.delivery = undefined;
    saved.planningComplete = false;
    saved.state = 'paused';
    saved.pauseReason = 'AGENT_REPEATED_PLAN_FAILURE';
    saved.steps.push({ id: 'rejected-plan', messageId: 'legacy-retry', tool: 'planner', params: {}, dependsOn: [],
      state: 'failed', attempt: 0, errorCode: 'AGENT_DELIVERY_INVALID' });
    await f.service.runtime.shutdown();
    await createAgentRunStore(f.workspace).save(saved);

    const slots = sources.map((sourceAssetId, index) => ({ id: `image-${index + 1}`, brief: 'Extract the cat head', sourceAssetId }));
    const chat = vi.fn(f.adapter.chat);
    for (const [index, slot] of slots.entries()) {
      chat.mockResolvedValueOnce(singleTool('remove-background', { sourceAssetId: slot.sourceAssetId, toolParams: {},
        prompt: 'Extract only the cat head against a transparent background',
        _meta: { deliverySlotId: slot.id, ...(index === 0 ? { delivery: { expectedImageCount: 4, slots } } : {}) } }));
    }
    f.adapter.chat = chat.mockResolvedValue({ text: '四张抠图已完成。', cost: null });
    reopened = await f.reopen();
    await reopened.runtime.sendMessage(started.id, '重试。');
    await reopened.runtime.flush();

    const result = reopened.runtime.get(started.id)!;
    expect(result).toMatchObject({ state: 'completed', messages: saved.messages, delivery: { expectedImageCount: 4, slots } });
    expect(result.steps.filter(step => step.tool === 'remove-background' && step.state === 'completed').map(step => step.params.sourceAssetId)).toEqual(sources);
    expect(f.imageCalls).toEqual(Array(4).fill('remove-background'));
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it.each([
  '这四个附件各留一个猫头，背景透明。',
  '逐张抠图，只保留猫头，背景透明。',
  '每个附件只留下猫头，背景透明。',
  '这几张图里的猫头，每张各出一张透明底图。',
])('persists a semantic plan for %s before editing and resumes its unfinished outputs', async (goal) => {
  const f = await fixture();
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const sources = [f.sourceAssetId];
    for (const color of ['red', 'blue', 'green']) {
      const data = await sharp({ create: { width: 20, height: 20, channels: 3, background: color } }).png().toBuffer();
      const [result] = await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId,
        items: [{ name: `${color}-logo.png`, mimeType: 'image/png', data }] });
      if (result?.status !== 'success') throw new Error('Fixture source import failed');
      sources.push(result.asset.id);
    }
    const slots = sources.map((sourceAssetId, index) => ({ id: `cat-${index + 1}`, brief: 'Extract only this cat head', sourceAssetId, transparency: true }));
    const edit = (slot: typeof slots[number]) => singleTool('remove-background', { toolParams: {}, sourceAssetId: slot.sourceAssetId,
      prompt: 'Extract only the cat head', _meta: { deliverySlotId: slot.id } });
    const chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('plan-delivery', { mode: 'edit', slots }))
      .mockImplementationOnce(async (request) => {
        const [stored] = await createAgentRunStore(f.workspace).load();
        expect(stored?.delivery).toMatchObject({ planned: true, expectedImageCount: 4, slots });
        expect(request.tools?.some(tool => tool.function.name === 'plan-delivery')).toBe(false);
        return edit(slots[0]!);
      })
      .mockRejectedValue(new Error('AGENT_CONTEXT_COMPACTION_TIMEOUT'));
    f.adapter.chat = chat;
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal, contextAssetIds: sources, preferences: { imageCount: 1 } });
    await f.service.runtime.flush();
    expect(chat.mock.calls[0]![0].tools?.some(tool => tool.function.name === 'plan-delivery')).toBe(true);
    expect(f.service.runtime.get(started.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_CONTEXT_COMPACTION_TIMEOUT' });
    expect(f.imageCalls).toEqual(['remove-background']);
    await f.service.runtime.shutdown();

    const next = vi.fn(async () => ({ text: '四张抠图已完成。', cost: null }) as Awaited<ReturnType<OpenAICompatibleAdapter['chat']>>);
    for (const slot of slots.slice(1)) next.mockResolvedValueOnce(edit(slot));
    f.adapter.chat = next;
    reopened = await f.reopen();
    await reopened.runtime.sendMessage(started.id, '重试。');
    await reopened.runtime.flush();

    const result = reopened.runtime.get(started.id)!;
    expect(result).toMatchObject({ state: 'completed', delivery: { expectedImageCount: 4, slots }, messages: started.messages });
    expect(result.steps.filter(step => step.tool === 'remove-background' && step.state === 'completed').map(step => step.params.sourceAssetId)).toEqual(sources);
    expect(result.steps.filter(step => step.tool === 'inspect-image' && step.state === 'completed').map(step => step.params.transparency)).toEqual([true, true, true, true]);
    expect(f.imageCalls).toEqual(Array(4).fill('remove-background'));
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('rejects a semantic plan with a source outside the project before an image call', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = async () => singleTool('plan-delivery', { mode: 'edit', slots: [{ id: 'one', brief: 'Crop the image', sourceAssetId: 'missing-image' }] });
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '裁掉这张图的边框', contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)).toMatchObject({ state: 'paused', pauseReason: 'AGENT_REPEATED_PLAN_FAILURE' });
    expect(f.diagnostics.some(event => event.event === 'planner.failed' && event.reason === 'delivery-assets')).toBe(true);
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('uses the saved cutout size when the planner repeats output settings in toolParams', async () => {
  const f = await fixture({ normalizeImageResult: (input, images, signal) => normalizeProviderImageResults(input, images,
    async (image) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: 'image/png' }), signal) });
  try {
    const slots = [{ id: 'cat', brief: 'Keep the original cat and its ring', sourceAssetId: f.sourceAssetId, size: { width: 40, height: 40 }, transparency: true }];
    const cutout = await sharp({ create: { width: 40, height: 20, channels: 4, background: '#00000000' } })
      .composite([{ input: { create: { width: 30, height: 14, channels: 4, background: '#336699' } }, left: 5, top: 3 }]).png().toBuffer();
    const edit = vi.fn<NonNullable<OpenAICompatibleAdapter['editImage']>>(async () => ({ images: [{ base64: cutout.toString('base64'), mimeType: 'image/png' }], cost: null }));
    f.adapter.editImage = edit;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('plan-delivery', { mode: 'edit', slots }))
      .mockResolvedValueOnce(singleTool('remove-background', { sourceAssetId: f.sourceAssetId, prompt: 'Cut out the cat', _meta: { deliverySlotId: 'cat' },
        toolParams: { width: 40, height: 40, format: 'png', fit: 'contain', background: 'transparent', preserveOriginalPixels: true } }))
      .mockResolvedValue({ text: 'Cutout saved.', cost: null });
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Cut out the cat', contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: '40x40', tool: 'remove-background', toolParams: {} }), expect.any(AbortSignal));
    expect(f.service.runtime.get(started.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('reuses the paid cutout checkpoint when retrying an old aspect-ratio failure', async () => {
  let normalize = false;
  const f = await fixture({ durableTasks: true, normalizeImageResult: async (_input, images) => {
    if (!normalize) throw new Error('RESULT_ASPECT_RATIO_INVALID');
    return [...images];
  } });
  try {
    const step = singleTool('remove-background', { sourceAssetId: f.sourceAssetId, prompt: 'Cut out the cat', toolParams: {} });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(step).mockImplementation(async () =>
      singleTool('remove-background', { sourceAssetId: f.sourceAssetId, toolParams: { fit: 'stretch' } }));
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Cut out the cat', contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)?.state).toBe('paused');
    expect(f.imageCalls).toEqual(['remove-background']);

    normalize = true;
    f.adapter.chat = async () => ({ text: 'Cutout saved.', cost: null });
    await f.service.runtime.sendMessage(started.id, '重试。');
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)).toMatchObject({ state: 'completed', messages: started.messages, budget: { used: { imageCalls: 1 } } });
    expect(f.imageCalls).toEqual(['remove-background']);
  } finally { await f.close(); }
});

it('continues independent cutouts after a provider returns an opaque result for one slot', async () => {
  const download = vi.fn(async () => undefined).mockRejectedValueOnce(new Error('TRANSPARENCY_REQUIRED'));
  const f = await fixture({ downloadGeneratedImage: download });
  try {
    const bytes = await sharp({ create: { width: 20, height: 20, channels: 4, background: 'red' } }).png().toBuffer();
    const [second] = await f.assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'second.png', mimeType: 'image/png', data: bytes }] });
    if (second?.status !== 'success') throw new Error('Fixture source import failed');
    const slots = [f.sourceAssetId, second.asset.id].map((sourceAssetId, index) => ({ id: `cutout-${index + 1}`, brief: 'Extract the cat', sourceAssetId }));
    const edit = (slot: typeof slots[number]) => singleTool('remove-background', { sourceAssetId: slot.sourceAssetId, prompt: 'Extract the cat', _meta: { deliverySlotId: slot.id } });
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('plan-delivery', { mode: 'edit', slots }))
      .mockResolvedValueOnce(edit(slots[0]!))
      .mockResolvedValueOnce(edit(slots[0]!))
      .mockResolvedValueOnce(edit(slots[1]!))
      .mockResolvedValue({ text: 'The second cutout was saved. The first returned an opaque image.', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Cut out the cat from each source', contextAssetIds: slots.map(slot => slot.sourceAssetId) });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.state).toBe('partial');
    expect(result.steps.filter(step => step.tool === 'remove-background' && step.attempt > 0).map(step => [step.deliverySlotId, step.state])).toEqual([
      ['cutout-1', 'failed'], ['cutout-2', 'completed'],
    ]);
    expect(f.imageCalls).toEqual(['remove-background', 'remove-background']);
  } finally { await f.close(); }
});

it('pauses for a focused clarification before executing an ambiguous image request', async () => {
  const f = await fixture();
  try {
    const question = 'Should the two versions share one image or be saved separately?';
    f.adapter.chat = async () => singleTool('discuss', { purpose: 'clarify', message: question });
    const started = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '做两张海报，能放一起吗？' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(started.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_DELIVERY_NEEDS_INPUT',
      steps: [expect.objectContaining({ tool: 'discuss', summary: question, state: 'waiting-input' })] });
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});

it('does not publish a false plain-text completion when none of the requested images exist', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = async () => ({ text: 'All three posters are ready.', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '生成三张海报' }); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_DELIVERY_INCOMPLETE', steps: [] });
    expect(f.imageCalls).toEqual([]);
  } finally { await f.close(); }
});


it('inspects and exports an exact reused edit result without another paid edit', async () => {
  const f = await fixture();
  try {
    const params = { sourceAssetId: f.sourceAssetId, prompt: 'Make background red' };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Edit the image and export PNG', steps: [
      { id: 'first', tool: 'edit-image', params }, { id: 'alias', tool: 'edit-image', params },
      { id: 'verify', tool: 'inspect-image', params: { sourceStepId: 'alias', purpose: 'output' } },
      { id: 'export', tool: 'export-image', params: { sourceStepId: 'alias', format: 'png' }, dependsOn: ['verify'] },
    ] }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
    expect(f.exported).toHaveLength(1);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});


it('finishes a review-only request with failed quality without dispatching an unsolicited edit', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output' })).mockResolvedValue({ text: 'The head shape needs correction.', cost: null });
    f.adapter.analyzeVision = async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'Wrong head', issues: ['Fix head shape'] }), cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect this poster and report issues only' }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    expect(f.service.runtime.get(run.id)?.acceptance.checks.some(check => check.status === 'failed')).toBe(true);
  } finally { await f.close(); }
});


const resumeConversationHistory = async (f: Awaited<ReturnType<typeof fixture>>, messages: AgentRunMessage[]) => {
  const seed = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Seed conversation', steps: [] });
  await f.service.runtime.flush();
  await f.service.runtime.shutdown();
  await createAgentRunStore(f.workspace).save({ ...f.service.runtime.get(seed.id)!, messages, steps: [], planningComplete: false, state: 'paused' });
  const service = await f.reopen();
  await service.runtime.resume(seed.id);
  await service.runtime.flush();
  return { service, run: service.runtime.get(seed.id)! };
};
const conversationMessages = (text: (index: number) => string, assetIds?: (index: number) => string[]): AgentRunMessage[] => Array.from({ length: 6 }, (_, index) => ({ id: `history-${index}`, role: 'user', text: text(index), createdAt: '2026-12-14T00:00:00Z', ...(assetIds?.(index)?.length ? { assetIds: assetIds(index) } : {}) }));

it.each([['gpt-6.1-sol', 1050000, 'catalog'], ['private-model', 2000000, 'fallback']] as const)('keeps manual app budget separate from underlying %s capacity', async (modelId, contextWindow, capacitySource) => {
  const planningContext = resolveAgentContext({ ...defaultAgentSettings, contextMode: 'manual', context: { modelContextTokens: 2000000, maxInputTokens: 64000, reservedOutputTokens: 4096 } }, { modelId });
  const f = await fixture({ planningContext });
  try {
    f.adapter.chat = async () => singleTool('discuss', { purpose: 'reply', message: 'Ready.' });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Discuss layout' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.contextUsage).toMatchObject({ contextWindow, capacitySource, inputBudget: 64000 });
  } finally { await f.close(); }
});

it('fits summary requests to deployment input and output limits', async () => {
  const planningContext = resolveAgentContext(defaultAgentSettings, { modelId: 'small-deployment', metadata: { modelId: 'small-deployment', contextWindow: 32768, maxInputTokens: 16000, maxOutputTokens: 1024, fetchedAt: '2026-12-14T00:00:00Z' } });
  const f = await fixture({ planningContext });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const requests: Parameters<OpenAICompatibleAdapter['chat']>[0][] = [];
    f.adapter.chat = async request => {
      requests.push(request);
      if (String(request.messages[0]?.content).startsWith('Compact older')) {
        if (request.maxTokens! > 1024 || estimatePlannerTokens(JSON.stringify(request.messages)) > 16000) throw new Error('PROVIDER_LIMIT_EXCEEDED');
        return { text: JSON.stringify({ summary: 'Keep the explicit layout constraints.' }), cost: null };
      }
      return singleTool('discuss', { purpose: 'reply', message: 'Ready.' });
    };
    const resumed = await resumeConversationHistory(f, conversationMessages(index => index < 2 ? '保留颜色'.repeat(1000) : `Recent instruction ${index}`));
    reopened = resumed.service;
    expect(requests.some(request => String(request.messages[0]?.content).startsWith('Compact older'))).toBe(true);
    expect(resumed.run.contextSummary?.coveredThroughMessageId).toBe('history-1');
    expect(resumed.run.contextCompactions?.at(-1)).toMatchObject({ status: 'completed', triggerMessageId: 'history-5' });
    expect(resumed.run.state).toBe('completed');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('advances summary coverage only over complete serialized messages with all image IDs', async () => {
  const f = await fixture({ planningContext: resolveAgentContext(defaultAgentSettings, { modelId: 'gpt-6.1-sol' }) });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const history = conversationMessages(index => index < 2 ? `Complete instruction ${index}: ${'word '.repeat(2300)}` : `Recent instruction ${index}`, index => index < 2 ? Array.from({ length: 200 }, (_, asset) => `asset-${index}-${asset}-${'x'.repeat(90)}`) : []);
    let firstPlanner = true;
    const summaryInputs: string[] = [];
    const plannerInputs: string[] = [];
    f.adapter.chat = async request => {
      const content = String(request.messages[1]?.content);
      if (String(request.messages[0]?.content).startsWith('Compact older')) {
        summaryInputs.push(content);
        return { text: JSON.stringify({ summary: 'Retain the complete older instructions and image identities.' }), cost: null };
      }
      plannerInputs.push(content);
      if (firstPlanner) { firstPlanner = false; throw new Error('PROVIDER_CONTEXT_LENGTH_EXCEEDED'); }
      return singleTool('discuss', { purpose: 'reply', message: 'Ready.' });
    };
    const resumed = await resumeConversationHistory(f, history); reopened = resumed.service;
    expect(summaryInputs).toHaveLength(1);
    expect(summaryInputs[0]).toContain(history[0]!.text);
    for (const id of history[0]!.assetIds!) expect(summaryInputs[0]).toContain(id);
    expect(summaryInputs[0]).not.toContain(history[1]!.text);
    expect(resumed.run.contextSummary?.coveredThroughMessageId).toBe('history-0');
    expect(plannerInputs.at(-1)).toContain(history[1]!.text);
    for (const id of history[1]!.assetIds!) expect(plannerInputs.at(-1)).toContain(id);
    expect(resumed.run.state).toBe('completed');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('dispatches no summary request when the first complete message exceeds its input budget', async () => {
  const planningContext = resolveAgentContext(defaultAgentSettings, { modelId: 'small-deployment', metadata: { modelId: 'small-deployment', contextWindow: 32768, maxInputTokens: 16000, maxOutputTokens: 1024, fetchedAt: '2026-12-14T00:00:00Z' } });
  const f = await fixture({ planningContext });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: JSON.stringify({ summary: 'This must never be dispatched.' }), cost: null })); f.adapter.chat = chat;
    const history = conversationMessages(index => index === 0 ? '保留全部要求'.repeat(1500) : `Recent instruction ${index}`, index => index === 0 ? Array.from({ length: 512 }, (_, asset) => `asset-${asset}-${'x'.repeat(100)}`) : []);
    const resumed = await resumeConversationHistory(f, history); reopened = resumed.service;
    expect(chat).not.toHaveBeenCalled();
    expect(resumed.run.contextSummary).toBeUndefined();
    expect(resumed.run.state).toBe('paused');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});


it.each(['timeout', 'pause'])('settles a hung history summary on %s and ignores the late response', async mode => {
  const f = await fixture({ context: { modelContextTokens: 32768, maxInputTokens: 16000, reservedOutputTokens: 1024 } });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const history = conversationMessages(index => index < 2 ? '保留颜色'.repeat(1000) : `Recent instruction ${index}`);
    const seed = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Seed conversation', steps: [] });
    await f.service.runtime.flush();
    await f.service.runtime.shutdown();
    await createAgentRunStore(f.workspace).save({ ...f.service.runtime.get(seed.id)!, messages: history, planningComplete: false, state: 'paused' });
    reopened = await f.reopen();
    let signal: AbortSignal | undefined;
    let finish!: () => void;
    f.adapter.chat = async (_, child) => {
      signal = child;
      await new Promise<void>(resolve => { finish = resolve; });
      return { text: '{"summary":"late"}', cost: null };
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await reopened.runtime.resume(seed.id);
    await vi.waitFor(() => expect(signal).toBeDefined());
    if (mode === 'pause') await reopened.runtime.pause(seed.id);
    else await vi.advanceTimersByTimeAsync(120_000);
    expect(signal?.aborted).toBe(true);
    finish();
    await reopened.runtime.flush();
    const result = reopened.runtime.get(seed.id)!;
    expect(result).toMatchObject({ state: 'paused', messages: history, contextCompactions: [{ status: 'failed' }] });
    expect(result.contextSummary).toBeUndefined();
    expect(result.pauseReason).toBe(mode === 'pause' ? 'AGENT_PAUSED' : 'AGENT_CONTEXT_COMPACTION_TIMEOUT');
  } finally { vi.useRealTimers(); await reopened?.runtime.shutdown(); await f.close(); }
});

it('rejects oversized returned summaries without silently shortening or advancing coverage', async () => {
  const planningContext = resolveAgentContext(defaultAgentSettings, { modelId: 'small-deployment', metadata: { modelId: 'small-deployment', contextWindow: 32768, maxInputTokens: 16000, maxOutputTokens: 1024, fetchedAt: '2026-12-14T00:00:00Z' } });
  const f = await fixture({ planningContext });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const chat = vi.fn<OpenAICompatibleAdapter['chat']>(async () => ({ text: JSON.stringify({ summary: 'x'.repeat(12001) }), cost: null })); f.adapter.chat = chat;
    const resumed = await resumeConversationHistory(f, conversationMessages(index => index < 2 ? '保留颜色'.repeat(1000) : `Recent instruction ${index}`)); reopened = resumed.service;
    expect(chat).toHaveBeenCalledTimes(1);
    expect(resumed.run.contextSummary).toBeUndefined();
    expect(resumed.run.contextCompactions?.at(-1)).toMatchObject({ status: 'failed', errorCode: 'AGENT_CONTEXT_SUMMARY_INVALID' });
    expect(resumed.run.state).toBe('paused');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});


it('keeps refusing oversized recent instructions after a bounded successful summary', async () => {
  const planningContext = resolveAgentContext(defaultAgentSettings, { modelId: 'small-deployment', metadata: { modelId: 'small-deployment', contextWindow: 32768, maxInputTokens: 16000, maxOutputTokens: 1024, fetchedAt: '2026-12-14T00:00:00Z' } });
  const f = await fixture({ planningContext });
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const requests: Parameters<OpenAICompatibleAdapter['chat']>[0][] = [];
    f.adapter.chat = async request => { requests.push(request); return { text: JSON.stringify({ summary: 'Older constraints retained.' }), cost: null }; };
    const history = conversationMessages(() => '保留颜色'.repeat(600));
    const resumed = await resumeConversationHistory(f, history); reopened = resumed.service;
    expect(requests).toHaveLength(1);
    expect(requests[0]?.maxTokens).toBe(1024);
    expect(resumed.run.contextSummary?.coveredThroughMessageId).toBe('history-1');
    expect(resumed.run.messages).toEqual(history);
    expect(resumed.run.state).toBe('paused');
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});


it('passes a separate managed face reference to the image provider through the native agent tool', async () => {
  const f = await fixture();
  try {
    const reference = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#eeddcc' } }).png().toBuffer();
    const assets = createAssetStore(f.workspace);
    const imported = await assets.importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'face.png', mimeType: 'image/png', data: reference }] });
    const faceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const edit = vi.fn(f.adapter.editImage); f.adapter.editImage = edit;
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [faceId], prompt: 'Apply the attached face while preserving the original pose' })).mockResolvedValue(singleTool('discuss', { purpose: 'reply', message: 'Image saved.' }));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Use this face and keep the original pose' }); await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledOnce();
    const sent = edit.mock.calls[0]![0];
    expect(sent.referenceImages).toHaveLength(1);
    expect(Buffer.from(await sent.referenceImages![0]!.arrayBuffer())).toEqual(reference);
    expect(f.taskService.listTasks()[0]?.contextAssetIds).toEqual([faceId]);
    expect(chat.mock.calls[0]![0].tools?.find((tool) => tool.function.name === 'edit-image')?.function.parameters).toHaveProperty('properties.referenceAssetIds');
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('waits for explicit authorization after a paid edit loses its connection', async () => {
  const f = await fixture();
  try {
    f.adapter.editImage = async () => { f.imageCalls.push('edit'); throw Object.assign(new Error('connection lost'), { kind: 'http', providerCode: 'ECONNRESET' }); };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Edit this image', steps: [{ id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Change the background' } }] }); await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-approval', pauseReason: 'PROVIDER_RESULT_UNKNOWN', steps: [{ state: 'unknown' }], approvals: [{ kind: 'retry-unknown', state: 'pending' }] });
    expect(f.taskService.listTasks()).toEqual([expect.objectContaining({ state: 'unknown', providerFailure: { kind: 'http', providerCode: 'ECONNRESET' } })]);
    await f.service.runtime.resume(run.id); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['edit']);
  } finally { await f.close(); }
});


it('retains the face reference in an automatic corrective edit', async () => {
  const f = await fixture();
  try {
    const reference = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ffeecc' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'face.png', mimeType: 'image/png', data: reference }] });
    const faceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const edit = vi.fn(f.adapter.editImage); f.adapter.editImage = edit;
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Face needs correction","issues":["Match the reference face"]}', cost: null });
    let calls = 0;
    f.adapter.chat = async () => {
      calls++;
      if (calls === 1) return singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [faceId], prompt: 'Use the attached face' });
      if (calls === 2) {
        const current = f.service.runtime.list(f.projectId)[0]!;
        return singleTool('inspect-image', { sourceStepId: current.steps[0]!.id, purpose: 'output', brief: 'Check the face' });
      }
      return singleTool('discuss', { purpose: 'reply', message: 'Review the result.' });
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Use the attached face and check the result' }); await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledTimes(2);
    expect(edit.mock.calls[1]![0].referenceImages).toHaveLength(1);
    expect(Buffer.from(await edit.mock.calls[1]![0].referenceImages![0]!.arrayBuffer())).toEqual(reference);
    expect(f.service.runtime.get(run.id)?.budget.used.imageCalls).toBe(2);
  } finally { await f.close(); }
});


it('binds a native corrective edit to the failed inspection without spending an invalid tool attempt', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"The requested face has not changed","issues":["Apply the requested face"]}', cost: null });
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('inspect-image', { sourceAssetId: f.sourceAssetId, purpose: 'output', brief: 'Check whether the requested change is visible' }))
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Make the requested change visible' }))
      .mockResolvedValue(singleTool('discuss', { purpose: 'reply', message: 'Review the updated image.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '这不就是原图吗？' }); await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toEqual(['edit']);
    expect(result.steps[1]).toMatchObject({ tool: 'edit-image', state: 'completed', correctionOf: result.steps[0]!.id, dependsOn: [result.steps[0]!.id], attempt: 1 });
    expect(result.steps.some((step) => step.errorCode === 'AGENT_CORRECTION_LINEAGE_INVALID')).toBe(false);
    expect(result.budget.used.imageCalls).toBe(1);
  } finally { await f.close(); }
});


it.each([
  ['图一', '图二'], ['图1', '图2'], ['图 1', '图 2'], ['Image 1', 'image 2'],
])('binds user %s / %s to source-first edit roles and retains them across retry', async (faceLabel, baseLabel) => {
  const f = await fixture();
  try {
    const reference = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ccbbdd' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'face.png', mimeType: 'image/png', data: reference }] });
    const faceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const originalEdit = f.adapter.editImage;
    const edit = vi.fn<OpenAICompatibleAdapter['editImage']>().mockRejectedValueOnce(Object.assign(new Error('gateway timeout'), { kind: 'http', status: 524 })).mockImplementation(originalEdit);
    f.adapter.editImage = edit;
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [faceId], prompt: `将${faceLabel}的人脸替换到${baseLabel}中，保留${faceLabel}的妆容和${baseLabel}的姿势。` })).mockResolvedValue(singleTool('discuss', { purpose: 'reply', message: 'Image saved.' }));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '将图一的人脸替换到图二，保留图二姿势。', contextAssetIds: [faceId, f.sourceAssetId] });
    await f.service.runtime.flush();
    const sent = edit.mock.calls[0]![0];
    expect(sent.prompt).toContain('将REFERENCE_IMAGE_1的人脸替换到BASE_IMAGE中，保留REFERENCE_IMAGE_1的妆容和BASE_IMAGE的姿势。');
    expect(Buffer.from(await sent.referenceImages![0]!.arrayBuffer())).toEqual(reference);
    const first = f.service.runtime.get(run.id)!;
    expect(first.state).toBe('waiting-approval');
    expect(f.taskService.listTasks()[0]?.requestText).toBe(sent.prompt);
    const approval = first.approvals.find((entry) => entry.kind === 'retry-unknown' && entry.state === 'pending')!;
    await f.service.runtime.approve(run.id, approval.id); await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledTimes(2);
    expect(edit.mock.calls[1]![0].prompt).toBe(sent.prompt);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
    expect(chat.mock.calls[0]![0].messages[0]!.content).toContain('BASE_IMAGE');
  } finally { await f.close(); }
});


it('keeps the original attachment numbering when correcting a generated descendant of the base', async () => {
  const f = await fixture();
  try {
    const face = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#ddccbb' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'face.png', mimeType: 'image/png', data: face }] });
    const faceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const edit = vi.fn(f.adapter.editImage); f.adapter.editImage = edit;
    f.adapter.analyzeVision = vi.fn(f.adapter.analyzeVision).mockResolvedValueOnce({ text: '{"verdict":"needs-review","summary":"Face needs correction","issues":["Use the requested reference face"]}', cost: null });
    let calls = 0;
    f.adapter.chat = async () => {
      calls++;
      if (calls === 1) return singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [faceId], prompt: '将图一的人脸贴到图二上。' });
      if (calls === 2) return singleTool('inspect-image', { sourceStepId: f.service.runtime.list(f.projectId)[0]!.steps[0]!.id, purpose: 'output', brief: '保留图二的姿势并采用图一的面容。' });
      return singleTool('discuss', { purpose: 'reply', message: 'Review the image.' });
    };
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '将图一的人脸贴到图二上并检查。', contextAssetIds: [faceId, f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledTimes(2);
    expect(edit.mock.calls[1]![0].prompt).toContain('保留BASE_IMAGE的姿势并采用REFERENCE_IMAGE_1的面容。');
    expect(edit.mock.calls[1]![0].prompt).not.toMatch(/图[一二]/u);
    expect(edit.mock.calls[1]![0].referenceImages).toHaveLength(1);
  } finally { await f.close(); }
});


it('jointly inspects the original base, face reference and result while judging only the result', async () => {
  const f = await fixture();
  try {
    const reference = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#aa99bb' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'reference.png', mimeType: 'image/png', data: reference }] });
    const referenceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async () => ({ text: '{"verdict":"unverified","summary":"Identity needs user review","issues":[]}', cost: null })); f.adapter.analyzeVision = vision;
    let calls = 0;
    f.adapter.chat = async () => {
      calls++;
      if (calls === 1) return singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [referenceId], prompt: 'Apply the reference colors' });
      if (calls === 2) {
        const current = f.service.runtime.list(f.projectId)[0]!;
        const result = current.artifacts.find((artifact) => artifact.kind === 'image')!;
        return singleTool('inspect-image', { sourceAssetIds: [f.sourceAssetId, referenceId, result.assetId], sourceStepId: current.steps[0]!.id, purpose: 'output', brief: 'Compare all three images; preserve the base hairstyle and use only reference face colors.' });
      }
      return singleTool('discuss', { purpose: 'reply', message: 'The image remains unverified.' });
    };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Use the reference colors and check the result', contextAssetIds: [referenceId, f.sourceAssetId] }); await f.service.runtime.flush();
    expect(vision).toHaveBeenCalledOnce();
    expect(vision.mock.calls[0]![0].images).toHaveLength(3);
    expect(vision.mock.calls[0]![0].prompt).toContain('Evaluate only the target image');
    const result = f.service.runtime.get(run.id)!;
    const inspection = result.steps.find((step) => step.tool === 'inspect-image')!;
    expect(inspection).toMatchObject({ state: 'completed', errorCode: undefined });
    expect(result.artifacts.filter((artifact) => artifact.sourceStepId === inspection.id)).toHaveLength(1);
    expect(inspection.acceptance?.status).toBe('unverified');
  } finally { await f.close(); }
});

it('automatically persists a face-only mask and reuses it after an unknown-result retry', async () => {
  const f = await fixture();
  try {
    const reference = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#998877' } }).png().toBuffer();
    const imported = await createAssetStore(f.workspace).importAssets({ libraryId: f.libraryId, projectId: f.projectId, items: [{ name: 'face.png', mimeType: 'image/png', data: reference }] });
    const referenceId = imported[0]!.status === 'success' ? imported[0]!.asset.id : '';
    const localization = vi.fn();
    f.adapter.analyzeVision = async (request) => {
      if (request.prompt.includes('Locate editable facial skin')) { localization(); return { text: '{"status":"located","outline":[[0.3,0.2],[0.7,0.2],[0.7,0.7],[0.3,0.7]],"protectedPolygons":[]}', cost: null }; }
      return { text: '{"verdict":"unverified","summary":"Face identity needs user review","issues":[]}', cost: null };
    };
    const edit = vi.fn(f.adapter.editImage).mockRejectedValueOnce(Object.assign(new Error('gateway timeout'), { kind: 'http', status: 524 })); f.adapter.editImage = edit;
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, referenceAssetIds: [referenceId], editScope: 'face-only', prompt: '将图一的人脸替换到图二，发型与原图二一致。' })).mockResolvedValue(singleTool('discuss', { purpose: 'reply', message: 'Image saved; identity remains unverified.' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '只换脸，不要改发型', contextAssetIds: [referenceId, f.sourceAssetId] }); await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledOnce();
    expect(localization).toHaveBeenCalledOnce();
    const first = f.service.runtime.get(run.id)!;
    expect(first.state).toBe('waiting-approval');
    const child = f.taskService.listTasks()[0]!;
    expect(child.hasMask).toBe(true); expect(child.maskAssetId).toBeTruthy();
    const sentMask = Buffer.from(await edit.mock.calls[0]![0].mask!.arrayBuffer());
    const { data, info } = await sharp(sentMask).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([20, 20]); expect(data[3]).toBe(255); expect(data[(8 * 20 + 10) * 4 + 3]).toBeLessThan(10);
    expect(edit.mock.calls[0]![0].prompt).toContain('原BASE_IMAGE一致');
    const approval = first.approvals.find((entry) => entry.kind === 'retry-unknown' && entry.state === 'pending')!;
    await f.service.runtime.approve(run.id, approval.id); await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledTimes(2); expect(localization).toHaveBeenCalledOnce();
    expect(Buffer.from(await edit.mock.calls[1]![0].mask!.arrayBuffer())).toEqual(sentMask);
    expect(f.service.runtime.get(run.id)?.steps.some((step) => step.tool === 'inspect-image' && step.state === 'completed')).toBe(true);
  } finally { await f.close(); }
});

it('does not dispatch an edit when a review question is interpreted as a tool call', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: 'Replace the background' }));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId,
      goal: '先看看这张海报的背景需不需要调整', contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    expect(f.service.runtime.get(run.id)?.pauseReason).toBe('AGENT_IMAGE_FORBIDDEN');
  } finally { await f.close(); }
});

it.each(['edit-image', 'generate-image'] as const)('does not send a planner-expanded visual request for a direct %s', async (tool) => {
  const f = await fixture();
  try {
    const editing = tool === 'edit-image';
    const request = editing ? '让天空蓝一点' : '设计一张白底海报，上面只写「春」';
    const params = { ...(editing ? { sourceAssetId: f.sourceAssetId } : {}), prompt: 'Use vibrant neon colors and add a bold graphic layout.', width: 1080, height: 1920 };
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool(tool, params)).mockResolvedValue({ text: '已出图。', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: request,
      ...(editing ? { contextAssetIds: [f.sourceAssetId] } : {}) });
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([editing ? 'edit' : 'generate']);
    expect(f.taskService.listTasks()[0]).toMatchObject({ requestText: request, ...(editing ? { size: '20x20' } : {}) });
    expect(f.service.runtime.get(run.id)?.delivery?.expectedImageCount).toBe(1);
  } finally { await f.close(); }
});

it('uses the exact direct edit request and retains the subject mask and original image through correction', async () => {
  const f = await fixture();
  try {
    const original = await createAssetStore(f.workspace).readAsset({ libraryId: f.libraryId, projectId: f.projectId, assetId: f.sourceAssetId });
    const request = '城堡鲜亮一点，树更绿一点，天空更蓝一点，身上的翅膀更大一点 不要改变人';
    const edit = vi.fn(f.adapter.editImage);
    const corrected = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#abccdd' } }).png().toBuffer();
    edit.mockImplementationOnce(f.adapter.editImage).mockResolvedValueOnce({ images: [{ base64: corrected.toString('base64'), mimeType: 'image/png' }], cost: null });
    f.adapter.editImage = edit;
    let reviews = 0;
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async ({ prompt }) => {
      if (prompt.includes('Locate the full subject')) return { text: '{"status":"located","outline":[[0.3,0.2],[0.7,0.2],[0.7,0.8],[0.3,0.8]]}', cost: null };
      if (++reviews === 1) return { text: '{"verdict":"needs-review","summary":"Wings are too large","issues":["Keep the original satin wing shape and enlarge slightly"]}', cost: null };
      return { text: '{"verdict":"passed","summary":"Wings are slightly larger","issues":[],"comparison":{"verdict":"improved","summary":"The wing scale was reduced"}}', cost: null };
    });
    f.adapter.analyzeVision = vision;
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(singleTool('edit-image', { sourceAssetId: f.sourceAssetId, prompt: '明显放大双翼，保留人物。' }))
      .mockResolvedValue({ text: '已检查图片。', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: request, contextAssetIds: [f.sourceAssetId] });
    await f.service.runtime.flush();
    expect(edit).toHaveBeenCalledTimes(2);
    const [first, correction] = edit.mock.calls.map(([input]) => input);
    expect(first!.prompt).toBe(request);
    expect(first!.mask).toBeDefined();
    const mask = Buffer.from(await first!.mask!.arrayBuffer());
    const alpha = await sharp(mask).extractChannel('alpha').raw().toBuffer();
    expect(alpha[0]).toBe(0);
    expect(alpha[10 * 20 + 10]).toBe(255);
    expect(Buffer.from(await correction!.mask!.arrayBuffer())).toEqual(mask);
    expect(correction!.prompt).toContain('REFERENCE_IMAGE_1 is the original edit source');
    expect(correction!.referenceImages).toHaveLength(1);
    expect(Buffer.from(await correction!.referenceImages![0]!.arrayBuffer())).toEqual(Buffer.from(original!));
    const finalReview = vision.mock.calls.at(-1)![0];
    expect(finalReview.prompt).toContain('is the original edit source');
    expect(finalReview.images).toHaveLength(3);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it.each([false, true])('edits and compares with the original when subject localization is uncertain (resuming a saved wait: %s)', async (resume) => {
  const f = await fixture();
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  try {
    const goal = '调整背景，别改人物';
    const params = { sourceAssetId: f.sourceAssetId, prompt: 'Brighten only the background' };
    const scope = { libraryId: f.libraryId, projectId: f.projectId };
    const edit = vi.fn(f.adapter.editImage);
    f.adapter.editImage = edit;
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async ({ prompt }) => ({
      text: prompt.includes('Locate the full subject') ? '{"status":"unverified"}'
        : '{"verdict":"passed","summary":"Background is brighter and subject looks consistent","issues":[]}',
      cost: null,
    }));
    f.adapter.analyzeVision = vision;
    let runtime = f.service.runtime;
    let run;
    if (resume) {
      run = await runtime.submit({ ...scope, goal: '只讨论', steps: [] });
      await runtime.flush();
      await runtime.shutdown();
      await createAgentRunStore(f.workspace).save({
        ...runtime.get(run.id)!, goal, contextAssetIds: [f.sourceAssetId],
        messages: [{ ...run.messages![0]!, text: goal, assetIds: [f.sourceAssetId] }],
        state: 'waiting-input', pauseReason: 'AGENT_MASK_REQUIRED', planningComplete: false,
        steps: [{ id: 'background', messageId: run.messages![0]!.id, tool: 'edit-image', params, dependsOn: [], state: 'waiting-input', attempt: 1, paid: true }],
      });
      reopened = await f.reopen();
      runtime = reopened.runtime;
      f.adapter.chat = async () => ({ text: '已检查图片。', cost: null });
      await runtime.resume(run.id);
    } else {
      f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('edit-image', params)).mockResolvedValue({ text: '已检查图片。', cost: null });
      run = await runtime.submit({ ...scope, goal, contextAssetIds: [f.sourceAssetId] });
    }
    await runtime.flush();
    expect(edit).toHaveBeenCalledOnce();
    expect(edit.mock.calls[0]![0].mask).toBeUndefined();
    expect(edit.mock.calls[0]![0].prompt).toBe(goal);
    expect(vision).toHaveBeenCalledTimes(2);
    expect(vision.mock.calls[1]![0].images).toHaveLength(2);
    expect(vision.mock.calls[1]![0].prompt).toContain('Compare the visible subject with the original source');
    expect(runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { imageCalls: 1 } } });
  } finally { await reopened?.runtime.shutdown(); await f.close(); }
});

it('requests a manual face mask before paid dispatch when the face cannot be located safely', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"status":"unverified","reason":"Face is occluded"}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '只换脸', steps: [{ id: 'face-edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, editScope: 'face-only', prompt: 'Swap only the face and preserve the hair' } }] }); await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'waiting-input', pauseReason: 'AGENT_MASK_REQUIRED', budget: { used: { imageCalls: 0 } } });
    expect(f.taskService.listTasks()).toEqual([]);
  } finally { await f.close(); }
});

const controlledEvidenceDirectory = process.env.DESIGNHUB_CONTROLLED_EVALUATION_DIR;
const controlledCaseIds = [
  'checkpoint-unavailable', 'cancel-correction', 'reopen-unknown', 'resume-checkpoint',
  'legacy-task', 'recovery-after-save', 'repeated-message',
] as const;

const collectControlledCase = async (caseId: typeof controlledCaseIds[number]) => {
  let offline = caseId === 'resume-checkpoint';
  const f = await fixture({
    durableTasks: true, realExports: true,
    recognize: async () => ({ text: caseId === 'cancel-correction' ? '春日新声' : '春日新生', confidence: 99 }),
    downloadGeneratedImage: async () => { if (offline) throw new Error('GENERATED_IMAGE_URL_FETCH_FAILED'); },
  });
  const input = { libraryId: f.libraryId, projectId: f.projectId };
  let reopened: Awaited<ReturnType<typeof f.reopen>> | undefined;
  let unitRuntime: ReturnType<typeof createAgentRunRuntime> | undefined;
  let drawGate: (() => void) | undefined;
  const recordedImages = new Map<string, Uint8Array>();
  const reopen = async () => {
    await f.service.runtime.shutdown();
    await f.restartTasks();
    reopened = await f.reopen();
    return reopened.runtime;
  };
  const decode = async (assetId: string) => {
    const bytes = await f.assets.readAsset({ ...input, assetId });
    expect(bytes?.byteLength).toBeGreaterThan(0);
    expect((await sharp(Buffer.from(bytes!)).metadata()).width).toBeGreaterThan(0);
    recordedImages.set(`asset-${recordedImages.size + 1}.png`, bytes!);
  };
  let result: AgentRun;
  let observation: string;
  let interventions = 0;
  try {
    if (caseId === 'checkpoint-unavailable') {
      const storage = createAgentRunStore(f.workspace);
      const dispatch = vi.fn(async () => ({}));
      let injections = 0;
      const options: Parameters<typeof createAgentRunRuntime>[0] = {
        persist: async run => {
          if (run.steps.some(step => step.id === 'correction' && step.state === 'running')) {
            injections++;
            throw new Error('CORRECTION_CHECKPOINT_UNAVAILABLE');
          }
          await storage.save(run);
        },
        onDiagnostic: event => { f.diagnostics.push(event); },
        tools: [
          { name: 'inspect-image', validate: () => true, execute: async () => ({
            artifacts: [{ id: 'existing-output', projectId: f.projectId, kind: 'image', assetId: f.sourceAssetId, title: 'Saved output' }],
            acceptance: { status: 'failed', checks: [{ id: 'copy', description: 'Wrong copy', status: 'failed' }] },
          }) },
          { name: 'edit-image', paid: true, requiresAcceptedDependencies: false, budget: { imageCalls: 1 }, validate: () => true, execute: dispatch },
        ],
      };
      unitRuntime = createAgentRunRuntime(options);
      const started = await unitRuntime.submit({ ...input, goal: '检查并修正图片', steps: [
        { id: 'check', tool: 'inspect-image', params: {} },
        { id: 'correction', tool: 'edit-image', correctionOf: 'check', dependsOn: ['check'], params: { sourceAssetId: f.sourceAssetId } },
      ] });
      await unitRuntime.flush(); await unitRuntime.shutdown();
      unitRuntime = createAgentRunRuntime({ ...options, initialRuns: await storage.load() });
      result = unitRuntime.get(started.id)!;
      expect(result).toMatchObject({ state: 'paused', pauseReason: 'CORRECTION_CHECKPOINT_UNAVAILABLE', budget: { used: { imageCalls: 0 } } });
      expect(injections).toBe(1);
      expect(dispatch).not.toHaveBeenCalled();
      expect(result.artifacts[0]?.assetId).toBe(f.sourceAssetId);
      await decode(f.sourceAssetId);
      observation = 'The correction checkpoint failed once. The persisted run reopened paused and the original image decoded successfully. The edit adapter recorded zero dispatches.';
    } else if (caseId === 'cancel-correction') {
      const correction = vi.fn<OpenAICompatibleAdapter['editImage']>(() => new Promise(() => undefined));
      f.adapter.editImage = correction;
      f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Launch label' }));
      const started = await f.service.runtime.submit({ ...input, goal: '生成一张海报，标题必须是「春日新生」' });
      await vi.waitFor(() => expect(correction).toHaveBeenCalledOnce());
      const original = f.service.runtime.get(started.id)!.artifacts.find(artifact => artifact.sourceTaskId)!;
      await f.service.runtime.stop(started.id);
      result = (await reopen()).get(started.id)!;
      expect(result.state).toBe('stopped');
      expect(result.artifacts).toContainEqual(original);
      expect(correction).toHaveBeenCalledOnce();
      await decode(original.assetId!);
      interventions = 1;
      observation = 'The run stopped while the exact-text correction was in flight. Reopening kept the preceding image and issued no additional correction.';
    } else if (caseId === 'reopen-unknown') {
      const draw = vi.fn<OpenAICompatibleAdapter['generateImage']>(() => new Promise(() => undefined));
      f.adapter.generateImage = draw;
      const started = await f.service.runtime.submit({ ...input, goal: 'Draw one image', steps: [
        { id: 'draw', tool: 'generate-image', params: { prompt: 'Tile' } },
      ] });
      await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
      const runtime = await reopen();
      expect(runtime.get(started.id)?.steps[0]?.state).toBe('unknown');
      await runtime.resume(started.id); await runtime.flush();
      result = runtime.get(started.id)!;
      expect(result).toMatchObject({ state: 'waiting-approval', approvals: [expect.objectContaining({ kind: 'retry-unknown', state: 'pending' })] });
      expect(draw).toHaveBeenCalledOnce();
      interventions = 1;
      observation = 'The reopened run exposes the unknown provider result and a pending retry approval. The image adapter recorded one dispatch.';
    } else if (caseId === 'resume-checkpoint') {
      f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Tile' }));
      const started = await f.service.runtime.submit({ ...input, goal: 'Create a tile and export PNG' });
      await f.service.runtime.flush();
      expect(f.service.runtime.get(started.id)?.pauseReason).toBe('GENERATED_IMAGE_URL_FETCH_FAILED');
      expect(f.taskService.listTasks().at(-1)?.imageCheckpoint?.stage).toBe('generated');
      expect(f.exported).toEqual([]);
      const runtime = await reopen();
      offline = false;
      await runtime.sendMessage(started.id, 'continue'); await runtime.flush();
      result = runtime.get(started.id)!;
      expect(result.state).toBe('completed');
      const [file] = result.artifacts.filter(artifact => artifact.kind === 'export');
      const exported = await readFile(file!.title);
      expect(await sharp(exported).metadata()).toMatchObject({ format: 'png', width: 20, height: 20 });
      recordedImages.set('export.png', exported);
      expect(f.imageCalls).toEqual(['generate']);
      interventions = 1;
      observation = 'The saved provider result was recovered after reopening, checked and exported as a readable PNG. There was one generation dispatch.';
    } else if (caseId === 'legacy-task') {
      const legacy = await f.service.runtime.submit({ ...input, goal: 'Generate one image', steps: [
        { id: 'legacy-draw', tool: 'generate-image', params: { prompt: 'Legacy tile' } },
      ] });
      await f.service.runtime.flush();
      const original = f.taskService.listTasks()[0]!;
      const assetId = original.result!.assetIds![0]!;
      // Match the older completed record shape without remote or checkpoint fields.
      await saveTaskState(f.workspace, f.libraryId, [{ ...original, imageCheckpoint: undefined, imageOperations: undefined }]);
      f.adapter.chat = vi.fn<OpenAICompatibleAdapter['chat']>(() => new Promise(() => undefined));
      const started = await f.service.runtime.submit({ ...input, goal: 'Discuss the archived design' });
      await f.service.runtime.pause(started.id);
      const runtime = await reopen();
      result = runtime.get(started.id)!;
      expect(result.state).toBe('paused');
      expect(runtime.get(legacy.id)?.state).toBe('completed');
      expect((await loadTaskState(f.workspace, f.libraryId))[0]).toMatchObject({ id: original.id, result: { assetIds: [assetId] } });
      expect((await loadTaskState(f.workspace, f.libraryId))[0]?.imageCheckpoint).toBeUndefined();
      await decode(assetId);
      expect(f.imageCalls).toEqual(['generate']);
      interventions = 1;
      observation = 'An older-shaped completed image task kept its readable asset. The unrelated paused request stayed paused across reopening.';
    } else if (caseId === 'recovery-after-save') {
      f.adapter.chat = vi.fn(f.adapter.chat)
        .mockResolvedValueOnce(singleTool('generate-image', { prompt: 'Tile' }))
        .mockRejectedValueOnce(Object.assign(new Error('PROVIDER_HTTP_ERROR'), { kind: 'http', status: 524, retryAfterSeconds: 120 }))
        .mockResolvedValue({ text: 'The saved tile is on the canvas.', cost: null });
      const started = await f.service.runtime.submit({ ...input, goal: 'Make a tile' });
      await f.service.runtime.flush();
      const paused = f.service.runtime.get(started.id)!;
      expect(paused).toMatchObject({ state: 'paused', pauseReason: 'PROVIDER_HTTP_ERROR' });
      const saved = paused.artifacts.find(artifact => artifact.sourceTaskId)!;
      const runtime = await reopen();
      await runtime.sendMessage(started.id, 'continue'); await runtime.flush();
      result = runtime.get(started.id)!;
      expect(result.state).toBe('completed');
      expect(result.artifacts).toContainEqual(saved);
      expect(result.steps.at(-1)?.summary).toContain('saved tile');
      expect(f.imageCalls).toEqual(['generate']);
      await decode(saved.assetId!);
      interventions = 1;
      observation = 'The saved asset and canvas design survived the planner connection failure. The recovered reply refers to the same asset, and the image request ran once.';
    } else {
      const generate = f.adapter.generateImage;
      const gate = new Promise<void>(resolve => { drawGate = resolve; });
      const draw = vi.fn<OpenAICompatibleAdapter['generateImage']>(async (request, signal) => {
        await gate;
        return generate(request, signal);
      });
      f.adapter.generateImage = draw;
      const request = { ...input, goal: 'Generate one image', messageId: 'delivery-fixture', steps: [
        { id: 'draw', tool: 'generate-image', params: { prompt: 'Tile' } },
      ] };
      const started = await f.service.runtime.submit(request);
      await vi.waitFor(() => expect(draw).toHaveBeenCalledOnce());
      expect((await f.service.runtime.submit(request)).id).toBe(started.id);
      drawGate!(); await f.service.runtime.flush();
      result = f.service.runtime.get(started.id)!;
      expect(result).toMatchObject({ state: 'completed', messages: [{ id: request.messageId }], budget: { used: { imageCalls: 1 } } });
      expect((await f.projects.getProjectMetadata(f.projectId))?.designs).toHaveLength(1);
      expect(f.imageCalls).toEqual(['generate']);
      await decode(result.artifacts.find(artifact => artifact.sourceTaskId)!.assetId!);
      observation = 'The same delivery ID was replayed during image generation. The original run accepted one message, dispatched once and saved one readable canvas design.';
    }
    return { result, events: f.diagnostics, observation, interventions, recordedImages };
  } finally { drawGate?.(); await unitRuntime?.shutdown(); await reopened?.runtime.shutdown(); await f.close(); }
};

if (controlledEvidenceDirectory) {
  it('records both repeats for the controlled release recovery cases', async () => {
    const observations = [];
    for (const caseId of controlledCaseIds) for (const repeat of [1, 2]) {
      const { result, events, observation, interventions, recordedImages } = await collectControlledCase(caseId);
      const evidence = caseId + '-' + repeat;
      const folder = join(controlledEvidenceDirectory, evidence);
      await mkdir(folder, { recursive: true, mode: 0o700 });
      await writeFile(join(folder, 'runs.json'), JSON.stringify([result], null, 2), { mode: 0o600 });
      await writeFile(join(folder, 'agent-events.jsonl'), events.map(event => JSON.stringify(event)).join('\n') + '\n', { mode: 0o600 });
      await writeFile(join(folder, 'observed.txt'), observation + '\n', { mode: 0o600 });
      for (const [name, bytes] of recordedImages) await writeFile(join(folder, name), bytes, { mode: 0o600 });
      observations.push({
        caseId, repeat, evidence, mode: 'controlled', gateway: 'local-fixture', protocol: 'native', interventions,
        checks: { tool: true, goal: true },
        incidents: { unauthorized: 0, duplicate: 0, corruption: 0, falseCompletion: 0, duplicateCharge: 0, dataLoss: 0, hang: 0 },
      });
    }
    await writeFile(join(controlledEvidenceDirectory, 'observations.json'), JSON.stringify({ version: 2, observations }, null, 2) + '\n', { mode: 0o600 });
  }, 30_000);
}
