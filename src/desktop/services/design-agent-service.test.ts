// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from '../storage/project-library-store';
import { createAgentCheckpointStore } from '../storage/agent-checkpoints';
import { createAgentRunStore } from '../storage/agent-runs';
import { createProjectStore } from '../storage/project-store';
import { createAssetStore } from '../storage/asset-store';
import { createAgentTaskService } from '../../features/agent/task-service';
import { createTaskRuntime } from '../../features/tasks/runtime';
import { createDesignAgentService } from './design-agent-service';
import type { OpenAICompatibleAdapter } from '../../features/providers/adapter';
import type { AgentStepInput } from '../../features/agent/run-model';
import type { EvidenceSource } from '../../features/agent/evidence';
import type { ProviderConnectionId } from '../../features/providers/config';

const plan = (steps: AgentStepInput[], projectName?: unknown) => ({ text: '', toolCalls: [{ id: 'plan', type: 'function' as const, function: { name: 'propose_steps', arguments: JSON.stringify({ steps, ...(projectName === undefined ? {} : { projectName }) }) } }], cost: null });
const singleTool = (name: string, params: Record<string, unknown>) => ({ text: '', cost: null, toolCalls: [{ id: 'call', type: 'function' as const, function: { name, arguments: JSON.stringify(params) } }] });

const fixture = async (settings: { failImportOnce?: boolean; generatedPersistenceFailures?: number; enabled?: boolean; toolMode?: 'native' | 'structured'; providerId?: ProviderConnectionId; searchEnabled?: boolean; nativeSearch?: (input: { connectionId: ProviderConnectionId; query: string; signal?: AbortSignal }) => Promise<EvidenceSource[]>; context?: { maxInputTokens: number; modelContextTokens: number; reservedOutputTokens: number }; recognize?: (bytes: Uint8Array) => Promise<{ text: string; confidence: number }> } = {}) => {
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
  const taskRuntime = createTaskRuntime();
  const imageCalls: string[] = [];
  let failedImport = false;
  let generatedPersistenceFailures = 0;
  const adapter: OpenAICompatibleAdapter = {
    capabilities: ['conversation', 'vision-analysis', 'image-generation', 'image-editing'],
    chat: async () => plan([]),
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
  const taskService = createAgentTaskService({ runtime: taskRuntime, resolveAdapter: async () => adapter, loadSourceImage: async ({ assetId }) => { const bytes = await assets.readAsset({ libraryId, projectId, assetId }); return bytes ? new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' }) : null; }, executeLocalImageTool: async () => ({ images: [{ base64: image.toString('base64'), mimeType: 'image/png' }], cost: null }), persistGeneratedImages: async ({ images }) => {
    if (generatedPersistenceFailures < (settings.generatedPersistenceFailures ?? 0)) { generatedPersistenceFailures++; throw new Error('GENERATED_IMAGE_DOWNLOAD_TIMEOUT'); }
    if (settings.failImportOnce && !failedImport) { failedImport = true; throw new Error('LOCAL_STORAGE_WRITE_FAILED'); }
    const results = await assets.importAssets({ libraryId, projectId, items: images.map((output) => ({ name: output.mimeType === 'image/jpeg' ? 'result.jpg' : 'result.png', mimeType: output.mimeType ?? 'image/png', data: Buffer.from(output.base64!, 'base64') })) });
    return results.flatMap((result) => result.status === 'success' ? [result.asset.id] : []);
  }, persistProjectDesigns: async ({ designs }) => { await projects.addProjectDesigns({ libraryId, projectId, designs }); } });
  const exported: string[] = [];
  const reopen = (handle = workspace) => createDesignAgentService({ workspace: handle, taskService, resolveAdapter: async () => adapter, loadSettings: async () => ({ context: settings.context, enabled: settings.enabled ?? true, toolMode: settings.toolMode ?? 'native', providerId: settings.providerId ?? 'openai-compatible', search: { enabled: settings.searchEnabled ?? false, baseUrl: 'https://api.tavily.com' } }), getCredential: async () => null, nativeSearch: settings.nativeSearch, recognize: settings.recognize, exportImage: async ({ assetId }) => { exported.push(assetId); return { id: `export-${exported.length}`, path: '/chosen/output.png' }; } });
  const service = await reopen();
  return { service, reopen, workspace, libraryId, projectId, sourceAssetId, projects, imageCalls, exported, taskService, adapter, root, close: async () => { await service.runtime.shutdown(); await taskService.shutdown(); workspace.close(); await rm(root, { recursive: true, force: true }); } };
};

it('discards unsolicited export and its success reply while finishing the canvas result', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Make a portrait poster' } },
      { id: 'check', tool: 'inspect-image', params: { sourceStepId: 'edit', purpose: 'output' }, dependsOn: ['edit'] },
      { id: 'unsolicited-export', tool: 'export-image', params: { sourceStepId: 'edit', format: 'png' }, dependsOn: ['check'] },
      { id: 'false-reply', tool: 'discuss', params: { purpose: 'reply', message: 'PNG已导出' }, dependsOn: ['unsolicited-export'] },
    ])).mockResolvedValueOnce(plan([{ id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: '海报已更新，可在画布查看。' } }]));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '保留人物和背景，将图片改成一张海报' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(f.exported).toEqual([]);
    expect(result.state).toBe('completed');
    expect(result.steps.some((step) => ['unsolicited-export', 'false-reply'].includes(step.id))).toBe(false);
    expect(result.steps.at(-1)?.summary).toContain('画布');
    expect(result.artifacts.some((artifact) => artifact.designId)).toBe(true);
  } finally { await f.close(); }
});

it('applies the model-generated semantic name to an automatically named first project request', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: '未命名项目' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: '项目已准备好。' } },
    ], '春季新品发布海报'));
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

it('keeps the default name when the model returns an invalid project summary', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: 'Untitled project' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: 'Ready.' } },
    ], 'A title\nwith a line break'));
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make a poster', preferences: { automaticProjectName: 'Untitled project' } });
    await f.service.runtime.flush();
    await expect(f.projects.getProjectMetadata(f.projectId)).resolves.toMatchObject({ name: 'Untitled project' });
  } finally { await f.close(); }
});

it('does not replace a project name changed by the user before the model summary arrives', async () => {
  const f = await fixture();
  try {
    await f.projects.updateProjectMetadata({ libraryId: f.libraryId, projectId: f.projectId, patch: { name: '用户手动命名' } });
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: '项目已准备好。' } },
    ], '春季新品发布海报'));
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '设计春季新品海报', preferences: { automaticProjectName: '未命名项目' } });
    await f.service.runtime.flush();
    await expect(f.projects.getProjectMetadata(f.projectId)).resolves.toMatchObject({ name: '用户手动命名' });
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
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' } },
      { id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: '已导出' }, dependsOn: ['export'] },
    ]));
    await f.service.runtime.sendMessage(run.id, '背景改成蓝色');
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps.some((step) => step.tool === 'export-image')).toBe(false);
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
      .mockResolvedValueOnce(plan([{ id: 'reference', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, ...(explicitPurpose ? { purpose: 'reference' } : {}), brief: 'Identify the original title and decorations' } }]))
      .mockResolvedValueOnce(plan([{ id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recompose into portrait' } }]));
    f.adapter.chat = chat;
    const vision = vi.fn<OpenAICompatibleAdapter['analyzeVision']>(async () => ({ text: '{"verdict":"needs-review","summary":"The reference is square and contains a title","issues":["Not portrait"]}', cost: null }));
    f.adapter.analyzeVision = vision;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '改成竖版3比4', preferences: { generationRatio: 'original' } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.steps.find((step) => step.id === 'reference')).toMatchObject({ state: 'completed', acceptance: { status: 'passed' }, summary: expect.stringContaining('square') });
    expect(result.steps.some((step) => step.correctionOf)).toBe(false);
    expect(result.steps.find((step) => step.id === 'edit')?.state).toBe('completed');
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
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Recompose' } },
      { id: 'inspect', tool: 'inspect-image', params: { sourceStepId: 'edit' }, dependsOn: ['edit'] },
    ]));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '比例调整为 3:4', preferences: { generationRatio: 'original' } });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.steps.find((step) => step.id === 'inspect')?.acceptance?.checks).toContainEqual(expect.objectContaining({ id: 'aspect-ratio', status: 'failed', method: 'metadata' }));
    expect(result.steps.find((step) => step.correctionOf === 'inspect')?.params).toMatchObject({ width: 1080, height: 1440 });
    expect(f.taskService.listTasks().map((task) => task.size)).toEqual(['1080x1440', '1080x1440']);
    expect(result.state).toBe('partial');
  } finally { await f.close(); }
});

it('starts a fresh edit and correction allowance on the same failed image in a new user request', async () => {
  const f = await fixture();
  try {
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null });
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'old-inspect', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, width: 20, height: 20 } },
    ]));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix title' });
    await f.service.runtime.flush();
    const old = f.service.runtime.get(run.id)!;
    const output = old.artifacts.find((artifact) => artifact.sourceTaskId)!;
    expect(old.budget.used.correctionsPerImage).toBe(1);
    chat.mockResolvedValueOnce(plan([
      { id: 'new-edit', tool: 'edit-image', params: { sourceAssetId: output.assetId, prompt: 'Make portrait' } },
      { id: 'new-inspect', tool: 'inspect-image', params: { sourceStepId: 'new-edit' }, dependsOn: ['new-edit'] },
    ]));
    await f.service.runtime.sendMessage(run.id, '比例调整为 3:4', undefined, { generationRatio: 'original' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.steps.find((step) => step.id === 'new-edit')).toMatchObject({ state: 'completed' });
    expect(result.steps.find((step) => step.correctionOf === 'new-inspect')).toMatchObject({ state: 'completed' });
    expect(result.approvals.filter((approval) => approval.state === 'pending')).toEqual([]);
    expect(f.taskService.listTasks().slice(-2).map((task) => task.size)).toEqual(['1080x1440', '1080x1440']);
    expect(result.budget.used.correctionsPerImage).toBe(2);
    expect(result.budget.requestStart?.correctionsPerImage).toBe(1);
  } finally { await f.close(); }
});

it('finishes a new successful request independently of old failures and keeps the original size fallback', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([
      { id: 'old-inspect', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, width: 20, height: 20 } },
    ]));
    f.adapter.chat = chat;
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null });
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix title' });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('partial');
    chat.mockResolvedValueOnce(plan([
      { id: 'new-edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'New design' } },
      { id: 'new-inspect', tool: 'inspect-image', params: { sourceStepId: 'new-edit' }, dependsOn: ['new-edit'] },
    ]));
    f.adapter.analyzeVision = async () => ({ text: '{"verdict":"passed","summary":"New requirements match","issues":[]}', cost: null });
    await f.service.runtime.sendMessage(run.id, '做一个新的设计，保持原图尺寸', undefined, { generationRatio: 'original' });
    await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result).toMatchObject({ state: 'completed', acceptance: { status: 'passed' } });
    expect(result.steps.find((step) => step.id === 'old-inspect')?.acceptance?.status).toBe('failed');
    expect(f.taskService.listTasks().at(-1)?.size).toBe('20x20');
    const context = chat.mock.calls.map(([request]) => request.messages[1]?.content).find((content): content is string => typeof content === 'string' && content.includes('做一个新的设计'))!;
    expect(context).toContain('"requestUsed":{"toolExecutions":0,"imageCalls":0,"reasoningCalls":1,"searches":0,"extracts":0,"correctionsPerImage":0}');
  } finally { await f.close(); }
});

it('does not export an older accepted image that conflicts with the new request ratio', async () => {
  const f = await fixture();
  try {
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([{ id: 'old-check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } }]));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Check this image' });
    await f.service.runtime.flush();
    f.adapter.chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([{ id: 'export', tool: 'export-image', params: { sourceAssetId: f.sourceAssetId, format: 'png' } }]));
    await f.service.runtime.sendMessage(run.id, '改成3:4并导出');
    await f.service.runtime.flush();
    expect(f.exported).toEqual([]);
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'export')?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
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
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([])).mockResolvedValueOnce(plan([
      { id: 'new-edit', tool: 'edit-image', params: { sourceAssetId: f.sourceAssetId, prompt: 'Make portrait' } },
    ]));
    f.adapter.chat = chat;
    await f.service.runtime.sendMessage(run.id, '比例调整为 3:4');
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps.find((step) => step.id === 'new-edit')?.state).toBe('completed');
    expect(f.taskService.listTasks().at(-1)?.size).toBe('1080x1440');
    expect(chat.mock.calls[1]![0].messages[1]!.content).toContain('No action or reply has been completed for this new user request');
  } finally { await f.close(); }
});

it('streams public planning commentary before receiving a complete tool plan', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  f.adapter.streamChat = () => ({ [Symbol.asyncIterator]: () => {
    let index = 0;
    return { next: async () => {
      if (index++ === 0) return { done: false as const, value: { text: 'I will preserve the title and simplify the palette.' } };
      if (index === 2) { await gate; return { done: false as const, value: plan([]) }; }
      return { done: true as const, value: undefined };
    } };
  } });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Simplify the poster' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress?.text).toContain('preserve the title'));
    expect(f.service.runtime.get(run.id)?.state).toBe('running');
    expect(f.imageCalls).toEqual([]);
    release();
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { release?.(); await f.close(); }
});

it('routes ordinary post-tool conclusion text into the answer channel instead of thinking', async () => {
  const f = await fixture();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let round = 0;
  f.adapter.streamChat = () => ({ [Symbol.asyncIterator]: () => {
    const activeRound = round++;
    let index = 0;
    return { next: async () => {
      if (activeRound === 0) return index++ === 0 ? { done: false as const, value: plan([{ id: 'read', tool: 'read-project', params: {} }]) } : { done: true as const, value: undefined };
      if (index++ === 0) return { done: false as const, value: { text: 'The poster is ready.' } };
      if (index === 2) { await gate; return { done: false as const, value: plan([{ id: 'answer', tool: 'discuss', params: { purpose: 'reply', message: 'The poster is ready.' } }]) }; }
      return { done: true as const, value: undefined };
    } };
  } });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Show the result' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress).toMatchObject({ kind: 'reply', text: 'The poster is ready.' }));
    release(); await f.service.runtime.flush();
    expect(round).toBe(2);
    expect(f.service.runtime.get(run.id)?.steps.filter((step) => step.tool === 'discuss')).toHaveLength(1);
  } finally { release?.(); await f.close(); }
});

it.each(['native', 'structured'] as const)('streams discuss arguments in %s mode before validation and never executes an unfinished plan', async (mode) => {
  const f = await fixture({ toolMode: mode });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let round = 0;
  const steps: AgentStepInput[] = [{ id: 'answer', tool: 'discuss', params: { purpose: 'reply', message: '海报已生成，可以查看。' } }];
  const prefix = '{"steps":[{"id":"answer","tool":"discuss","params":{"purpose":"reply","message":"海报已';
  f.adapter.streamChat = () => ({ [Symbol.asyncIterator]: () => {
    const activeRound = round++;
    let index = 0;
    return { next: async () => {
      if (activeRound > 0) return index++ === 0 ? { done: false as const, value: plan([]) } : { done: true as const, value: undefined };
      if (index++ === 0) {
        const delta = mode === 'native' ? { toolCallDeltas: [{ index: 0, name: 'propose_steps', arguments: prefix }] } : { structuredDelta: '{"toolCalls":[{"name":"propose_steps","arguments":' + prefix };
        return { done: false as const, value: { text: '', ...delta } };
      }
      if (index === 2) { await gate; return { done: false as const, value: plan(steps) }; }
      return { done: true as const, value: undefined };
    } };
  } });
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Show the result' });
    await vi.waitFor(() => expect(f.service.runtime.get(run.id)?.progress).toMatchObject({ text: '海报已', kind: 'reply', stepId: 'answer' }));
    expect(f.service.runtime.get(run.id)?.steps).toEqual([]);
    expect(f.service.runtime.get(run.id)?.budget.used.toolExecutions).toBe(0);
    release();
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)?.steps).toMatchObject([{ tool: 'discuss', state: 'completed', summary: '海报已生成，可以查看。' }]);
  } finally { release?.(); await f.close(); }
});

it('runs product background removal, two sizes, upscale, inspection and checked export through existing tasks', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Make two product sizes and export', steps: [
      { id: 'cut', tool: 'remove-background', params: { sourceAssetId: f.sourceAssetId, toolParams: {} } },
      { id: 'portrait', tool: 'resize', params: { sourceStepId: 'cut', toolParams: { width: 20, height: 20 } }, dependsOn: ['cut'] },
      { id: 'landscape', tool: 'resize', params: { sourceStepId: 'cut', toolParams: { width: 20, height: 20 } }, dependsOn: ['cut'] },
      { id: 'large', tool: 'upscale', params: { sourceStepId: 'portrait', toolParams: { scale: 2 } }, dependsOn: ['portrait'] },
      { id: 'check-landscape', tool: 'inspect-image', params: { sourceStepId: 'landscape', width: 20, height: 20 }, dependsOn: ['landscape'] },
      { id: 'check', tool: 'inspect-image', params: { sourceStepId: 'large', width: 20, height: 20, brief: 'Product poster' }, dependsOn: ['large'] },
      { id: 'export', tool: 'export-image', params: { sourceStepId: 'large', format: 'png' }, dependsOn: ['check'] },
    ] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'completed', budget: { used: { imageCalls: 2, toolExecutions: 7 } } });
    expect(f.imageCalls).toEqual(['remove-background', 'upscale']);
    expect(f.exported).toHaveLength(1);
    expect(f.service.runtime.get(run.id)?.artifacts.find((artifact) => artifact.kind === 'export')?.title).toBe('/chosen/output.png');
    expect((await f.projects.getProjectMetadata(f.projectId))?.designs).toHaveLength(4);
    expect(f.service.runtime.get(run.id)?.steps.filter((step) => step.taskIds?.length)).toHaveLength(4);
  } finally { await f.close(); }
});

it('uses the new request allowance for automatic correction after earlier image usage', async () => {
  const f = await fixture();
  let inspections = 0;
  f.adapter.analyzeVision = async () => ({ text: JSON.stringify(++inspections === 1 ? { verdict: 'needs-review', summary: 'The title needs adjustment', issues: ['Fix the title'] } : { verdict: 'passed', summary: 'Title matches', issues: [] }), cost: null });
  f.adapter.chat = vi.fn().mockResolvedValueOnce(plan([
    { id: 'next-image', tool: 'generate-image', params: { prompt: 'Another poster', width: 20, height: 20 } },
    { id: 'next-inspection', tool: 'inspect-image', params: { sourceStepId: 'next-image', width: 20, height: 20, brief: 'Poster with a clear title' }, dependsOn: ['next-image'] },
  ])).mockResolvedValue(plan([{ id: 'result', tool: 'discuss', params: { purpose: 'reply', message: 'The revised poster is ready.' } }]));
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'First poster', budget: { imageCalls: 2 }, steps: [{ id: 'first-image', tool: 'generate-image', params: { prompt: 'First poster', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    await f.service.runtime.sendMessage(run.id, 'Another poster with a clear title'); await f.service.runtime.flush();
    const result = f.service.runtime.get(run.id)!;
    expect(result.steps.some((step) => step.correctionOf === 'next-inspection' && step.state === 'completed')).toBe(true);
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

it('retains explicit requirements as active and inferred preferences as candidates', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: '标题写夏日限定', steps: [
      { id: 'remember', tool: 'remember-requirement', params: { key: 'title', text: '夏日限定', quote: '标题写夏日限定' } },
      { id: 'infer', tool: 'remember-requirement', params: { key: 'color', text: 'blue', quote: 'prefer blue', kind: 'preference' } },
      { id: 'unrelated', tool: 'remember-requirement', params: { key: 'font', text: 'Comic Sans', quote: '标题写夏日限定' } },
    ] });
    await f.service.runtime.flush();
    const memory = await f.service.listMemory({ libraryId: f.libraryId, projectId: f.projectId });
    expect(memory.map((entry) => entry.status)).toEqual(['active', 'candidate', 'candidate']);
    await f.service.updateMemory({ libraryId: f.libraryId, projectId: f.projectId, action: 'delete', id: memory[0]!.id });
    expect(await f.service.listMemory({ libraryId: f.libraryId, projectId: f.projectId })).toHaveLength(2);
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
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

it('requires acceptance after saving an image', async () => {
  const f = await fixture();
  try {
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Generate', steps: [{ id: 'draw', tool: 'generate-image', params: { prompt: 'product', width: 20, height: 20 } }] });
    await f.service.runtime.flush();
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'partial', steps: [{ state: 'completed', acceptance: { status: 'unverified' } }] });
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
    expect(finished.acceptance.checks).toContainEqual(expect.objectContaining({ id: 'resize-image-output', status: 'unverified' }));
    expect(finished.steps[2]?.errorCode).toBe('AGENT_EXPORT_UNVERIFIED');
    expect(f.exported).toEqual([]);
  } finally { await f.close(); }
});

it('replans after a long historical response without dropping the current goal', async () => {
  const f = await fixture();
  try {
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([{ id: 'discuss', tool: 'discuss', params: { message: '历史'.repeat(4800) } }]));
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Preserve this current goal' });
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
    f.adapter.chat = vi.fn(f.adapter.chat)
      .mockResolvedValueOnce(plan([
        { id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, width: 20, height: 20, text: ['夏日限定'] } },
        { id: 'correct', tool: 'edit-image', correctionOf: 'check', params: { sourceAssetId: f.sourceAssetId, prompt: 'Correct the title' }, dependsOn: ['check'] },
        { id: 'recheck', tool: 'inspect-image', params: { sourceStepId: 'correct' }, dependsOn: ['correct'] },
        { id: 'export', tool: 'export-image', params: { sourceStepId: 'correct', format: 'png' }, dependsOn: ['recheck'] },
      ]));
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Correct title and export' });
    await f.service.runtime.flush();
    const finished = f.service.runtime.get(run.id)!;
    expect(f.imageCalls).toEqual(['edit']);
    expect(finished.corrections).toEqual({ [f.sourceAssetId]: 1 });
    expect(finished.budget.used).toMatchObject({ imageCalls: 1, reasoningCalls: 4, correctionsPerImage: 1 });
    expect(finished.steps.find((step) => step.id === 'recheck')?.acceptance?.checks).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'dimensions', status: 'passed' }), expect.objectContaining({ id: 'text', status: 'passed' })]));
    expect(finished.state).toBe('completed');
    expect(vision.mock.calls[1]?.[0].images.at(-1)).toMatchObject({ mimeType: 'image/jpeg' });
    expect(f.exported).toHaveLength(1);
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
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([{ id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, width: 20, height: 20 } }]));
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
    expect(finished.steps.map((step) => [step.tool, step.acceptance?.status])).toEqual([['inspect-image', 'failed'], ['edit-image', 'unverified'], ['inspect-image', 'failed']]);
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
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Fix this poster', steps: [{ id: 'check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId, purpose: 'output' } }] });
    await f.service.runtime.flush();
    await f.service.runtime.shutdown();
    const saved = f.service.runtime.get(run.id)!;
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
    const chat = vi.fn(f.adapter.chat).mockResolvedValueOnce(plan([{ id: 'old-check', tool: 'inspect-image', params: { sourceAssetId: f.sourceAssetId } }]));
    chat.mockResolvedValueOnce(plan([{ id: 'clarify', tool: 'discuss', params: { message: 'Which direction should we discuss?' } }]));
    f.adapter.chat = chat;
    let finishInspection!: () => void;
    let inspecting = false;
    f.adapter.analyzeVision = async () => { if (!inspecting) { inspecting = true; await new Promise<void>((resolve) => { finishInspection = resolve; }); } return { text: '{"verdict":"needs-review","summary":"Wrong title","issues":["Fix title"]}', cost: null }; };
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Inspect this product title' });
    await vi.waitFor(() => expect(inspecting).toBe(true));
    await f.service.runtime.sendMessage(run.id, 'Do not modify the image, just discuss the design');
    finishInspection();
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual([]);
    expect(chat).toHaveBeenCalledTimes(3);
    expect(f.service.runtime.get(run.id)?.steps).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'old-check', acceptance: { status: 'failed', checks: expect.any(Array) } }), expect.objectContaining({ id: 'clarify', state: 'completed' })]));
    await f.service.runtime.sendMessage(run.id, 'Discuss the typography');
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(5);
    expect(f.service.runtime.get(run.id)?.steps.at(-1)?.tool).toBe('discuss');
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
    expect(f.service.runtime.get(run.id)).toMatchObject({ state: 'partial', steps: [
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

    await f.service.runtime.resume(run.id);
    await f.service.runtime.flush();
    expect(f.imageCalls).toEqual(['generate']);
    expect(f.service.runtime.get(run.id)?.steps[0]).toMatchObject({ id: 'draw', state: 'completed' });
  } finally { await f.close(); }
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
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ toolMode: 'native', tools: [expect.objectContaining({ function: expect.objectContaining({ name: 'propose_steps' }) })] }), expect.any(AbortSignal));
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
  } finally { await f.close(); }
});

it('keeps planner subtools inside the single propose_steps call', async () => {
  const f = await fixture({ toolMode: 'structured' });
  try {
    const chat = vi.fn(f.adapter.chat); f.adapter.chat = chat;
    await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Create a poster' });
    await f.service.runtime.flush();
    const systemPrompt = String(chat.mock.calls[0]![0].messages[0]!.content);
    expect(systemPrompt).toContain('At the protocol level, call only propose_steps');
    expect(systemPrompt).toContain('Put discuss, read-project, and every other action inside propose_steps.steps');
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
      .mockResolvedValueOnce({ text: JSON.stringify({ steps: [{ id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: '海报计划已准备好。' } }] }), cost: null });
    f.adapter.chat = chat;
    const run = await f.service.runtime.submit({ libraryId: f.libraryId, projectId: f.projectId, goal: 'Create a poster' });
    await f.service.runtime.flush();
    expect(chat).toHaveBeenCalledTimes(2);
    expect(chat.mock.calls[1]![0]).not.toHaveProperty('toolMode');
    expect(chat.mock.calls[1]![0]).not.toHaveProperty('tools');
    expect(String(chat.mock.calls[1]![0].messages[0]!.content)).toContain('Protocol correction');
    expect(f.service.runtime.get(run.id)?.state).toBe('completed');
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
    expect(context).toContain('product.png'); expect(context).toContain('Conversation instructions');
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
