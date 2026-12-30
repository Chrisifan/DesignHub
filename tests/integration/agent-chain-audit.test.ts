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
import { createAssetStore } from '../../src/desktop/storage/asset-store';
import type { TaskRecord } from '../../src/features/tasks/state';

const provider = vi.hoisted(() => ({ chat: vi.fn(), generateImage: vi.fn() }));
vi.mock('../../src/desktop/provider-adapter-resolver', () => ({ createProviderAdapterResolver: () => async () => provider }));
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

it('drains writes before shutdown completes and rejects new submissions during shutdown', async () => {
  let finish!: () => void;
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), generateImage: async () => ({ images: [{ base64: 'image' }], cost: null }) }), persistGeneratedImages: async () => { await new Promise<void>((resolve) => { finish = resolve; }); return ['saved']; } });
  const task = await service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'draw' });
  await vi.waitFor(() => expect(finish).toBeDefined());
  let drained = false;
  const stopping = service.shutdown().then(() => { drained = true; });
  expect(service.getTask(task.id)).toMatchObject({ state: 'running', cancelRequested: true });
  await expect(service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'next' })).rejects.toThrow('TASK_SERVICE_CLOSING');
  expect(drained).toBe(false);
  finish();
  await stopping;
  expect(service.getTask(task.id)?.state).toBe('cancelled');
});

it('does not automatically resubmit an image request after a gateway 524', async () => {
  const generate = vi.fn(async () => { throw { kind: 'http', status: 524 }; });
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), generateImage: generate }) });
  const task = await service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'next' });
  await service.flush();
  expect(generate).toHaveBeenCalledOnce();
  expect(service.getTask(task.id)?.state).toBe('unknown');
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


it('loads retired drawing history without replaying interrupted work', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-drawing-history-'));
  let library = await initializeProjectLibrary(root);
  try {
    const libraryId = library.library.libraryId;
    const { projectId } = await createProjectStore(library).createProjectContainer({ libraryId, operationId: 'create', name: 'history' });
    const old: TaskRecord = {
      id: 'drawing-old', requestId: 'old-request', requestText: 'Make two posters',
      source: { kind: 'project', id: projectId }, agentTurn: true, capability: 'design-generation', state: 'running', cancelRequested: false, attempt: 1,
      generationSlots: [
        { id: 'primary', state: 'completed', direction: 'First', attempt: 1, assetId: 'first-asset', review: { verdict: 'passed', summary: 'Verified', issues: [] } },
        { id: 'composition', state: 'running', direction: 'Second', attempt: 1 },
      ],
      result: { assetIds: ['first-asset'] },
      designContext: { version: 1, libraryId, projectId, brief: '', canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: 'Make two posters', baseRevisionId: null },
    };
    await saveTaskState(library, libraryId, [old, { ...old, id: 'drawing-completed', requestId: 'done-request', state: 'completed', generationSlots: [old.generationSlots![0]!] }]);
    library.close();
    library = await openProjectLibrary(root);
    const resolveAdapter = vi.fn();
    const service = createAgentTaskService({ runtime: createTaskRuntime({ initialTasks: await loadTaskState(library, libraryId) }), resolveAdapter });
    expect(service.getTask(old.id)).toMatchObject({ state: 'unknown', result: { assetIds: ['first-asset'] }, generationSlots: [{ review: { verdict: 'passed' } }, { state: 'failed' }] });
    expect(service.getTask('drawing-completed')).toMatchObject({ state: 'completed', result: { assetIds: ['first-asset'] } });
    await expect(service.retry(old.id)).rejects.toThrow('LEGACY_DRAWING_RETIRED');
    await expect(service.retryDesignGenerationSlot({ libraryId, taskId: old.id, slotId: 'composition' })).rejects.toThrow('LEGACY_DRAWING_RETIRED');
    expect(resolveAdapter).not.toHaveBeenCalled();
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});
