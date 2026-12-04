// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../../src/features/tasks/runtime';
import { createAgentTaskService } from '../../src/features/agent/task-service';
import { initializeProjectLibrary, openProjectLibrary } from '../../src/desktop/storage/project-library-store';
import { createProjectStore } from '../../src/desktop/storage/project-store';
import { createAgentTaskServiceForLibrary } from '../../src/desktop/services/task-service-factory';
import type { ImageResponse } from '../../src/features/providers/adapter';
import { loadTaskState, saveTaskState } from '../../src/desktop/storage/task-store';
import { createAgentCheckpointStore } from '../../src/desktop/storage/agent-checkpoints';
import { createAssetStore } from '../../src/desktop/storage/asset-store';

const provider = vi.hoisted(() => ({ chat: vi.fn(), generateImage: vi.fn() }));
vi.mock('../../src/desktop/provider-adapter-resolver', () => ({ createProviderAdapterResolver: () => async () => provider }));
const input = { libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'draw' };
const context = { version: 1 as const, libraryId: 'library', projectId: 'project', brief: '', canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: 'draw', baseRevisionId: null };

it('replays failed preparation before retrying generation', async () => {
  const load = vi.fn().mockRejectedValueOnce(new Error('CONTEXT_LOAD_FAILED')).mockResolvedValue(context);
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'output' }], cost: null }));
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveDesignContext: load, resolveAdapter: async () => ({ chat: vi.fn(), generateImage }), persistGeneratedImages: async () => ['output'] });
  await expect(service.submitDrawingTurn(input)).rejects.toThrow('CONTEXT_LOAD_FAILED');
  const failed = service.listTasks()[0]!;
  const retried = await service.retry(failed.id);
  await service.flush();
  expect(load).toHaveBeenCalledTimes(2);
  expect(service.getTask(retried!.id)).toMatchObject({ state: 'completed' });
  expect(generateImage).toHaveBeenCalledOnce();
});

it('retries project publication from the checkpoint without another image charge', async () => {
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'output' }], cost: null }));
  const persist = vi.fn(async () => ['saved-asset']);
  const publish = vi.fn().mockRejectedValueOnce(new Error('PROJECT_DESIGN_PERSIST_FAILED')).mockResolvedValue(undefined);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: vi.fn(), generateImage }), persistGeneratedImages: persist, persistProjectDesigns: publish });
  const task = await service.submitDrawingTurn(input);
  await service.flush();
  expect(service.getTask(task.id)?.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'PROJECT_DESIGN_PERSIST_FAILED' });
  expect(service.getTask(task.id)?.result?.assetIds).toEqual([]);
  await service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'primary' });
  await service.flush();
  expect(generateImage).toHaveBeenCalledOnce();
  expect(persist).toHaveBeenCalledOnce();
});

it('generates a new result on explicit retry when the previous output was invalid', async () => {
  const generate = vi.fn(async () => ({ images: [{ base64: 'output' }], cost: null }));
  const normalize = vi.fn().mockRejectedValueOnce(new Error('RESULT_ASPECT_RATIO_INVALID')).mockImplementation(async (_size, image) => image);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: vi.fn(), generateImage: generate }), normalizeDesignGenerationResult: normalize, persistGeneratedImages: async () => ['output'] });
  const task = await service.submitDrawingTurn(input);
  await service.flush();
  expect(service.getTask(task.id)?.generationSlots?.[0]?.errorCode).toBe('RESULT_ASPECT_RATIO_INVALID');
  await service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'primary' });
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('completed');
  expect(generate).toHaveBeenCalledTimes(2);
});

it('keeps one runtime and controller owner across service requests', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-audit-'));
  const library = await initializeProjectLibrary(root);
  let finish!: (response: ImageResponse) => void;
  let originalSignal: AbortSignal | undefined;
  provider.generateImage.mockImplementation((_request, signal) => { originalSignal = signal; return new Promise((resolve) => { finish = resolve; }); });
  try {
    const libraryId = library.library.libraryId;
    const { projectId } = await createProjectStore(library).createProjectContainer({ libraryId, operationId: 'create', name: 'audit' });
    const deps = { workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(root, 'providers.json'), generatedImageBytes: async () => ({ bytes: new Uint8Array([1]), mimeType: 'image/png' }) };
    const original = await createAgentTaskServiceForLibrary(deps);
    const task = await original.submitImageGeneration({ projectId, connectionId: 'openai-compatible', prompt: 'draw' });
    await vi.waitFor(() => expect(finish).toBeDefined());
    const replacement = await createAgentTaskServiceForLibrary(deps);
    expect(replacement).toBe(original);
    expect(replacement.getTask(task.id)?.state).toBe('running');
    expect(replacement.cancel(task.id)).toBeDefined();
    expect(originalSignal?.aborted).toBe(true);
    await original.flush();
    provider.generateImage.mockResolvedValueOnce({ images: [], cost: null });
    const next = await replacement.submitImageGeneration({ projectId, connectionId: 'openai-compatible', prompt: 'next' });
    await replacement.flush();
    finish({ images: [], cost: null });
    await original.flush();
    expect(original.getTask(task.id)?.state).toBe('cancelled');
    expect((await loadTaskState(library, libraryId)).map((entry) => entry.id)).toEqual([task.id, next.id]);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('degrades a timed-out review and preserves the generated image', async () => {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
  const plan = JSON.stringify({ action: 'generate', contextMode: 'new', outputCount: 1, outputs: [{ brief: 'draw' }], brief: 'draw', summary: 'draw', checks: ['blue'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] });
  const review = vi.fn(async () => new Promise<{ text: string; cost: null }>(() => undefined));
  const persist = vi.fn(async () => ['output']);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), generateImage: async () => ({ images: [{ base64: bytes.toString('base64') }], cost: null }) }), resolveDrawingReasoner: async () => ({ chat: async () => ({ text: plan, cost: null }), analyzeVision: review }), generatedImageForReview: async (image) => ({ base64: image.base64!, mimeType: 'image/png' }), resolveDesignContext: async () => context, persistGeneratedImages: persist, reviewTimeoutMs: 20 });
  const task = await service.submitDrawingTurn(input);
  await vi.waitFor(() => expect(review).toHaveBeenCalledOnce());
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'completed', result: { assetIds: ['output'] }, generationSlots: [{ review: { verdict: 'unverified' } }] });
  expect(persist).toHaveBeenCalledOnce();
});

it('resumes a failed publication after reopening the library without a provider call', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-resume-'));
  let library = await initializeProjectLibrary(root);
  try {
    const libraryId = library.library.libraryId;
    const projects = createProjectStore(library);
    const { projectId } = await projects.createProjectContainer({ libraryId, operationId: 'create', name: 'resume' });
    const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
    const checkpoints = createAgentCheckpointStore(library);
    const plan = JSON.stringify({ action: 'generate', contextMode: 'new', outputCount: 1, outputs: [{ brief: 'draw' }], brief: 'draw', summary: 'draw', checks: ['blue'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] });
    const generate = vi.fn(async () => ({ images: [{ base64: bytes.toString('base64') }], cost: null }));
    const original = createAgentTaskService({
      runtime: createTaskRuntime({ persist: async (tasks) => { await saveTaskState(library, libraryId, tasks); } }),
      saveCheckpoint: checkpoints.save, loadCheckpoint: checkpoints.load,
      resolveAdapter: async () => ({ chat: vi.fn(), generateImage: generate }),
      resolveDrawingReasoner: async () => ({ chat: async () => ({ text: plan, cost: null }) }),
      resolveDesignContext: async () => ({ ...context, libraryId, projectId }),
      persistGeneratedImages: async () => ['saved-output'],
      persistProjectDesigns: async () => { throw new Error('PROJECT_DESIGN_PERSIST_FAILED'); },
    });
    const task = await original.submitDrawingTurn({ ...input, libraryId, projectId });
    await original.flush();
    expect(original.getTask(task.id)?.generationSlots?.[0]?.checkpoint).toMatchObject({ stage: 'imported', assetId: 'saved-output' });
    library.close();
    library = await openProjectLibrary(root);
    provider.generateImage.mockClear();
    const resumed = await createAgentTaskServiceForLibrary({ workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(root, 'providers.json'), generatedImageBytes: vi.fn() });
    await resumed.retryDesignGenerationSlot({ libraryId, taskId: task.id, slotId: 'primary' });
    await resumed.flush();
    expect(resumed.getTask(task.id)?.state).toBe('completed');
    expect(generate).toHaveBeenCalledOnce();
    expect(provider.generateImage).not.toHaveBeenCalled();
    const restoredProjects = createProjectStore(library);
    const designs = (await restoredProjects.getProjectMetadata(projectId))!.designs!;
    expect(designs).toHaveLength(1);
    await restoredProjects.addProjectDesigns({ libraryId, projectId, designs });
    expect((await restoredProjects.getProjectMetadata(projectId))!.designs).toHaveLength(1);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('replays original attachments and quantity from durable preparation after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-input-'));
  let library = await initializeProjectLibrary(root);
  try {
    const libraryId = library.library.libraryId;
    const { projectId } = await createProjectStore(library).createProjectContainer({ libraryId, operationId: 'create', name: 'input' });
    const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
    const checkpoints = createAgentCheckpointStore(library);
    const original = createAgentTaskService({ runtime: createTaskRuntime({ persist: async (tasks) => { await saveTaskState(library, libraryId, tasks); } }), saveCheckpoint: checkpoints.save, loadCheckpoint: checkpoints.load, resolveAdapter: vi.fn(), persistConversationAttachments: async () => ['old-reference'], resolveDesignContext: async () => { throw new Error('CONTEXT_LOAD_FAILED'); } });
    await expect(original.submitDrawingTurn({ ...input, connectionId: 'openai-compatible', libraryId, projectId, defaultImageCount: 3, attachments: [{ name: 'reference.png', mimeType: 'image/png', bytes: new Uint8Array(bytes) }] })).rejects.toThrow('CONTEXT_LOAD_FAILED');
    const task = original.listTasks()[0]!;
    library.close();
    library = await openProjectLibrary(root);
    const resumed = await createAgentTaskServiceForLibrary({ workspace: library, credentialStore: { getCredential: async () => null }, providerConfigPath: join(root, 'providers.json'), generatedImageBytes: vi.fn() });
    provider.chat.mockResolvedValue({ text: JSON.stringify({ action: 'discuss', contextMode: 'new', outputCount: 3, outputs: [{ brief: 'one' }, { brief: 'two' }, { brief: 'three' }], brief: 'draw', summary: 'draw', message: '参考图已收到', checks: [], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] }), cost: null });
    const retry = await resumed.retry(task.id);
    await resumed.flush();
    expect(resumed.getTask(retry!.id)?.errorCode).toBeUndefined();
    expect(resumed.getTask(retry!.id)).toMatchObject({ state: 'completed', defaultImageCount: 3 });
    expect(resumed.getTask(retry!.id)?.explicitAssetIds).toHaveLength(1);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('drains writes before shutdown completes and rejects new submissions during shutdown', async () => {
  let finish!: () => void;
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), generateImage: async () => ({ images: [{ base64: 'image' }], cost: null }) }), persistGeneratedImages: async () => { await new Promise<void>((resolve) => { finish = resolve; }); return ['saved']; } });
  const task = await service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'draw' });
  await vi.waitFor(() => expect(finish).toBeDefined());
  let drained = false;
  const stopping = service.shutdown().then(() => { drained = true; });
  expect(service.getTask(task.id)).toMatchObject({ state: 'running', cancelRequested: true });
  await expect(service.submitDrawingTurn(input)).rejects.toThrow('TASK_SERVICE_CLOSING');
  expect(drained).toBe(false);
  finish();
  await stopping;
  expect(service.getTask(task.id)?.state).toBe('cancelled');
});

it('does not automatically resubmit an image request after a gateway 524', async () => {
  const generate = vi.fn(async () => { throw { kind: 'http', status: 524 }; });
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: vi.fn(), generateImage: generate }) });
  const task = await service.submitDrawingTurn(input);
  await service.flush();
  expect(generate).toHaveBeenCalledOnce();
  expect(service.getTask(task.id)?.generationSlots?.[0]?.state).toBe('failed');
});

it('retains concurrent Agent and reference imports in the same project manifest', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-agent-concurrent-assets-'));
  const library = await initializeProjectLibrary(root);
  try {
    const libraryId = library.library.libraryId;
    const { projectId } = await createProjectStore(library).createProjectContainer({ libraryId, operationId: 'create', name: 'concurrent' });
    const first = createAssetStore(library);
    const second = createAssetStore(library);
    const png = async (background: string) => sharp({ create: { width: 10, height: 10, channels: 3, background } }).png().toBuffer();
    const [blue, red] = await Promise.all([png('blue'), png('red')]);
    const results = await Promise.all([first.importAssets({ libraryId, projectId, items: [{ name: 'output.png', mimeType: 'image/png', data: blue }] }), second.importAssets({ libraryId, projectId, items: [{ name: 'reference.png', mimeType: 'image/png', data: red, metadata: { purpose: 'conversation-reference' } }] })]);
    expect(results.flat().every((item) => item.status === 'success')).toBe(true);
    expect(await first.listAssets({ libraryId, projectId, includeContextAssets: true })).toHaveLength(2);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('retries an image tool publication without repeating its model request or validation', async () => {
  const edit = vi.fn(async () => ({ images: [{ base64: 'output' }], cost: null }));
  const persist = vi.fn(async () => ['asset']);
  const publish = vi.fn().mockRejectedValueOnce(new Error('PROJECT_DESIGN_PERSIST_FAILED')).mockResolvedValue(undefined);
  const validate = vi.fn(async () => undefined);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), editImage: edit }), loadSourceImage: async () => new Blob(['input']), persistGeneratedImages: persist, validateImageResult: validate, persistProjectDesigns: publish });
  const task = await service.submitImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'edit', sourceAssetId: 'source', projectDesign: { sourceTaskId: 'source', width: 10, height: 10, title: 'result' } });
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('failed');
  const retried = await service.retry(task.id);
  await service.flush();
  expect(service.getTask(retried!.id)?.state).toBe('completed');
  expect(edit).toHaveBeenCalledOnce();
  expect(validate).toHaveBeenCalledOnce();
  expect(persist).toHaveBeenCalledOnce();
  expect(publish.mock.calls[0]![0].designs[0].id).toBe(publish.mock.calls[1]![0].designs[0].id);
});
