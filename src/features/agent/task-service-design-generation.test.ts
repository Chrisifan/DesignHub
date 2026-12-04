import { expect, it, vi } from 'vitest';

import type { ImageRequest } from '../providers/adapter';
import { createTaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';
import type { ProjectGenerationRatio } from '../projects/size';
import { createAgentTaskService } from './task-service';

const parentConversation = (): TaskRecord => ({
  id: 'conversation-1',
  requestId: 'request-1',
  requestText: 'Create a poster',
  state: 'completed',
  cancelRequested: false,
  attempt: 1,
  source: { kind: 'project', id: 'project-1' },
  capability: 'conversation',
  analysisThreadId: 'thread-1',
  visualContextPlan: { version: 1, items: [], clarificationRequired: false },
  designContext: {
    version: 1,
    libraryId: 'library-1',
    projectId: 'project-1',
    brief: '',
    canvas: { width: 1350, height: 1800, currentImageAssetIds: [] },
    attachmentAssetIds: [],
    userMessage: 'Create a poster',
    baseRevisionId: null,
  },
  result: { text: 'Use a strong headline.' },
});

const generatedSize = async (generationRatio: ProjectGenerationRatio): Promise<string | undefined> => {
  const generateImage = vi.fn(async (request: ImageRequest) => {
    void request;
    return { images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null };
  });
  const service = createAgentTaskService({
    runtime: createTaskRuntime({ initialTasks: [parentConversation()] }),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      generateImage,
    }),
    persistGeneratedImages: async () => ['asset-1'],
  });

  await service.submitDesignGeneration({
    libraryId: 'library-1',
    projectId: 'project-1',
    conversationTaskId: 'conversation-1',
    connectionId: 'openai-compatible',
    generationRatio,
    count: 1,
  });
  await service.flush();

  return generateImage.mock.calls[0]?.[0].size;
};

it('keeps the source canvas dimensions for original-image generation', async () => {
  expect(await generatedSize('original')).toBe('1350x1800');
});

it('uses the selected fixed ratio dimensions for design generation', async () => {
  expect(await generatedSize('1:1')).toBe('1080x1080');
});

it.each([
  { source: undefined, edit: false, ratio: 'original', expected: '1125x633' },
  { source: 'asset-person', edit: false, ratio: 'original', expected: '1500x2262' },
  { source: undefined, edit: true, ratio: 'original', expected: '1500x2262' },
  { source: 'asset-person', edit: false, ratio: '16:9', expected: '1920x1080' },
] as const)('resolves original reference dimensions instead of a legacy default canvas (%j)', async ({ source, edit, ratio, expected }) => {
  const parent = parentConversation();
  parent.designContext!.canvas = { width: 1080, height: 1440, currentImageAssetIds: [] };
  parent.designContext!.attachmentAssetIds = ['asset-layout', 'asset-person'];
  parent.visualContextPlan = {
    version: 1, clarificationRequired: false,
    ...(source ? { sizeReferenceAssetId: source } : {}),
    items: [
      { assetId: 'asset-layout', roles: ['visual-reference'], confidence: 1 },
      { assetId: 'asset-person', roles: edit ? ['edit-target'] : ['content-source'], confidence: 1 },
    ],
  };
  const requests: ImageRequest[] = [];
  const runtime = createTaskRuntime({ initialTasks: [parent] });
  const designs: Array<{ width: number; height: number }> = [];
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({
      chat: async () => ({ text: JSON.stringify({ sizeReferenceAssetId: source ?? (edit ? 'asset-person' : 'asset-layout') }), cost: null }),
      generateImage: async (request) => {
        requests.push(request);
        return { images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null };
      },
    }),
    loadContextImage: async ({ assetId }) => ({ name: assetId, mimeType: 'image/png', bytes: new Uint8Array([1]) }),
    loadImageDimensions: async ({ assetId }) => assetId === 'asset-layout' ? { width: 1125, height: 633 } : { width: 1500, height: 2262 },
    persistGeneratedImages: async () => ['asset-generated'],
    persistProjectDesigns: async (input) => { designs.push(...input.designs); },
  });
  const task = await service.submitDesignGeneration({
    libraryId: 'library-1', projectId: 'project-1', conversationTaskId: parent.id,
    connectionId: 'provider-1', generationRatio: ratio, count: 1,
  });
  await service.flush();
  expect(requests[0]?.size).toBe(expected);
  const [width, height] = expected.split('x').map(Number);
  expect(runtime.get(task.id)?.designContext?.canvas).toMatchObject({ width, height });
  expect(designs).toEqual([expect.objectContaining({ width, height })]);
  expect(requests[0]?.prompt).toContain(`Required output: ${expected}px`);
});

it('fails an invalid generation ratio before persisting assets or designs', async () => {
  const parent = parentConversation();
  const runtime = createTaskRuntime({ initialTasks: [parent] });
  const persistGeneratedImages = vi.fn(async () => ['asset-invalid']);
  const persistProjectDesigns = vi.fn(async () => undefined);
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage: async () => ({ images: [{ base64: 'aW1hZ2U=' }], cost: null }) }),
    normalizeDesignGenerationResult: async () => { throw new Error('RESULT_ASPECT_RATIO_INVALID'); },
    persistGeneratedImages, persistProjectDesigns,
  });
  const task = await service.submitDesignGeneration({
    libraryId: 'library-1', projectId: 'project-1', conversationTaskId: parent.id,
    connectionId: 'provider-1', count: 1,
  });
  await service.flush();
  expect(runtime.get(task.id)?.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'RESULT_ASPECT_RATIO_INVALID' });
  expect(persistGeneratedImages).not.toHaveBeenCalled();
  expect(persistProjectDesigns).not.toHaveBeenCalled();
});

it.each(['asset-person', 'unknown', null])('recovers an explicit legacy size reference independently of the edit target (%s)', async (sizeReferenceAssetId) => {
  const parent = parentConversation();
  parent.requestText = '修改图一，尺寸按图二原图。';
  parent.designContext!.attachmentAssetIds = ['asset-layout', 'asset-person'];
  parent.visualContextPlan = { version: 1, clarificationRequired: false, items: [
    { assetId: 'asset-layout', roles: ['edit-target'], confidence: 1 },
    { assetId: 'asset-person', roles: ['visual-reference'], confidence: 1 },
  ] };
  const requests: ImageRequest[] = [];
  const service = createAgentTaskService({
    runtime: createTaskRuntime({ initialTasks: [parent] }),
    resolveAdapter: async () => ({
      chat: async () => ({ text: JSON.stringify({ sizeReferenceAssetId }), cost: null }),
      generateImage: async (request) => { requests.push(request); return { images: [{ base64: 'aW1hZ2U=' }], cost: null }; },
    }),
    loadImageDimensions: async ({ assetId }) => assetId === 'asset-layout' ? { width: 1125, height: 633 } : { width: 1500, height: 2262 },
    loadContextImage: async ({ assetId }) => ({ name: assetId, mimeType: 'image/png', bytes: new Uint8Array([1]) }),
    persistGeneratedImages: async () => ['asset-generated'],
  });
  const submission = service.submitDesignGeneration({ libraryId: 'library-1', projectId: 'project-1', conversationTaskId: parent.id, connectionId: 'provider-1', generationRatio: 'original', count: 1 });
  if (sizeReferenceAssetId !== 'asset-person') {
    await expect(submission).rejects.toThrow('SIZE_REFERENCE_UNRESOLVED');
    expect(requests).toHaveLength(0);
    return;
  }
  await submission;
  await service.flush();
  expect(requests[0]?.size).toBe('1500x2262');
});

it('persists each generated image as a project design linked to its task and conversation', async () => {
  const persistProjectDesigns = vi.fn(async () => undefined);
  const service = createAgentTaskService({
    runtime: createTaskRuntime({ initialTasks: [parentConversation()] }),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      generateImage: async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }),
    }),
    persistGeneratedImages: async () => ['asset-generated'],
    persistProjectDesigns,
  });

  const task = await service.submitDesignGeneration({
    libraryId: 'library-1',
    projectId: 'project-1',
    conversationTaskId: 'conversation-1',
    connectionId: 'openai-compatible',
    generationRatio: '1:1',
    count: 1,
  });
  await service.flush();

  expect(persistProjectDesigns).toHaveBeenCalledOnce();
  expect(persistProjectDesigns).toHaveBeenCalledWith({
    projectId: 'project-1',
    designs: [expect.objectContaining({
      projectId: 'project-1',
      assetId: 'asset-generated',
      sourceTaskId: task.id,
      sourceConversationTaskId: 'conversation-1',
      width: 1080,
      height: 1080,
    })],
  }, expect.any(AbortSignal));
});

it('returns the queued task while persisting the completed result asynchronously', async () => {
  const runtime = createTaskRuntime({ initialTasks: [parentConversation()] });
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      generateImage: async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }),
    }),
    persistGeneratedImages: async () => ['asset-generated'],
    persistProjectDesigns: async () => undefined,
  });

  const response = await service.submitDesignGeneration({
    libraryId: 'library-1',
    projectId: 'project-1',
    conversationTaskId: 'conversation-1',
    connectionId: 'openai-compatible',
    generationRatio: '1:1',
    count: 1,
  });

  expect(response).toMatchObject({ state: 'running', generationSlots: [{ state: 'queued' }] });
  await service.flush();
  expect(runtime.get(response.id)).toMatchObject({
    state: 'completed',
    result: { assetIds: ['asset-generated'], imageCount: 1 },
    generationSlots: [{ state: 'completed', assetId: 'asset-generated' }],
  });
});

it('records an asset-persistence error separately after the provider returns an image', async () => {
  const runtime = createTaskRuntime({ initialTasks: [parentConversation()] });
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      generateImage: async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null, remoteRequestId: 'provider-request-42' }),
    }),
    persistGeneratedImages: async () => { throw new Error('asset import failed'); },
  });

  const task = await service.submitDesignGeneration({
    libraryId: 'library-1',
    projectId: 'project-1',
    conversationTaskId: 'conversation-1',
    connectionId: 'openai-compatible',
    generationRatio: '1:1',
    count: 1,
  });
  await service.flush();

  expect(runtime.get(task.id)?.generationSlots?.[0]).toMatchObject({
    state: 'failed',
    errorCode: 'IMAGE_ASSET_PERSIST_FAILED',
    remoteRequestId: 'provider-request-42',
  });
});

it('persists safe image-download diagnostics on the failed generation slot', async () => {
  const runtime = createTaskRuntime({ initialTasks: [parentConversation()] });
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      generateImage: async () => ({ images: [{ url: 'https://images.example/private?token=secret' }], cost: null }),
    }),
    persistGeneratedImages: async () => {
      throw Object.assign(new Error('GENERATED_IMAGE_URL_FETCH_FAILED'), {
        diagnostic: { host: 'images.example', causeName: 'TypeError', causeCode: 'ECONNRESET' },
      });
    },
  });

  const task = await service.submitDesignGeneration({
    libraryId: 'library-1',
    projectId: 'project-1',
    conversationTaskId: 'conversation-1',
    connectionId: 'openai-compatible',
    generationRatio: '1:1',
    count: 1,
  });
  await service.flush();

  expect(runtime.get(task.id)?.generationSlots?.[0]).toMatchObject({
    state: 'failed',
    errorCode: 'GENERATED_IMAGE_URL_FETCH_FAILED',
    diagnostic: { host: 'images.example', causeName: 'TypeError', causeCode: 'ECONNRESET' },
  });
  expect(JSON.stringify(runtime.get(task.id))).not.toContain('secret');
});
