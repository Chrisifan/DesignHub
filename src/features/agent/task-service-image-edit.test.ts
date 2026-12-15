import { expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import sharp from 'sharp';

import type { ImageEditRequest, ImageRequest } from '../providers/adapter';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';
import { createScene } from '../canvas/scene';
import { rasterizeMask } from '../image-tools/mask-rasterizer';
import { normalizeProviderImage } from '../../desktop/provider-image-input';

it('sends a decodable transparent watermark mask and persists the result directly with its task identity', async () => {
  const mask = rasterizeMask({ width: 8, height: 6, shapes: [{ kind: 'rectangle', region: { x: 1, y: 2, width: 3, height: 1 } }] });
  const sourceBytes = await sharp({ create: { width: 8, height: 6, channels: 4, background: '#ffffff' } }).png().toBuffer();
  const runtime = createTaskRuntime();
  const persistProjectDesigns = vi.fn(async () => undefined);
  const editImage = vi.fn(async (request: ImageEditRequest) => {
    const { data, info } = await sharp(Buffer.from(await request.mask!.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([8, 6, 4]);
    expect(data[3]).toBe(255);
    expect(data[(2 * 8 + 1) * 4 + 3]).toBe(0);
    return { images: [{ base64: sourceBytes.toString('base64'), mimeType: 'image/png' }], cost: null };
  });
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage }),
    loadSourceImage: async () => new NodeBlob([new Uint8Array(sourceBytes).buffer], { type: 'image/png' }) as unknown as Blob,
    loadMaskImage: async () => {
      const normalized = await normalizeProviderImage({ bytes: mask.bytes, mimeType: mask.mimeType });
      return new NodeBlob([new Uint8Array(normalized.bytes).buffer], { type: normalized.mimeType }) as unknown as Blob;
    },
    persistGeneratedImages: async () => ['watermark-result'],
    persistProjectDesigns,
  });
  const task = await service.submitImageEdit({
    projectId: 'project-1', connectionId: 'provider-1', sourceAssetId: 'source-1', sourceDesignId: 'design-1',
    prompt: 'Remove the watermark inside the transparent mask', tool: 'remove-watermark',
    toolParams: { rightsConfirmed: 'confirmed', feather: 10 }, maskAssetId: 'mask-1',
    region: { x: 1, y: 2, width: 3, height: 1 },
    projectDesign: { sourceTaskId: 'generation-1', width: 8, height: 6, title: 'Watermark removed' },
  });
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('completed');
  expect(editImage).toHaveBeenCalledOnce();
  expect(persistProjectDesigns).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    projectId: 'project-1', designs: [expect.objectContaining({ assetId: 'watermark-result', sourceTaskId: task.id, width: 8, height: 6 })],
  }), expect.any(AbortSignal));
});

it('detects watermark candidates with the configured vision model from a managed source image', async () => {
  const source = { type: 'image/jpeg', arrayBuffer: async () => new TextEncoder().encode('source-image').buffer } as Blob;
  const analyzeVision = vi.fn(async () => ({ text: '{"regions":[{"x":0.1,"y":0.2,"width":0.3,"height":0.1}]}', cost: null }));
  const loadSourceImage = vi.fn(async () => source);
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), analyzeVision }),
    loadSourceImage,
  });

  await expect(service.detectWatermarks({ projectId: 'project-1', sourceAssetId: 'source-1', connectionId: 'provider-1', model: 'vision-1' }))
    .resolves.toEqual([{ x: 0.1, y: 0.2, width: 0.3, height: 0.1 }]);
  expect(loadSourceImage).toHaveBeenCalledWith({ projectId: 'project-1', assetId: 'source-1' }, expect.any(AbortSignal));
  expect(analyzeVision).toHaveBeenCalledWith(expect.objectContaining({
    model: 'vision-1',
    images: [{ base64: btoa('source-image'), mimeType: 'image/jpeg' }],
  }), expect.any(AbortSignal));
});

it('rejects invalid model output without creating an edit task', async () => {
  const runtime = createTaskRuntime();
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), analyzeVision: async () => ({ text: '{"regions":[{"x":2,"y":0,"width":1,"height":1}]}', cost: null }) }),
    loadSourceImage: async () => ({ type: 'image/png', arrayBuffer: async () => new TextEncoder().encode('source').buffer }) as Blob,
  });
  await expect(service.detectWatermarks({ projectId: 'project-1', sourceAssetId: 'source-1', connectionId: 'provider-1' })).rejects.toThrow('WATERMARK_DETECTION_INVALID_RESPONSE');
  expect(runtime.list()).toEqual([expect.objectContaining({ capability: 'vision-analysis', state: 'failed', errorCode: 'WATERMARK_DETECTION_INVALID_RESPONSE' })]);
});

it('loads a managed source image before executing an image edit', async () => {
  const source = new Blob(['source'], { type: 'image/png' });
  const editImage = vi.fn(async (request: ImageRequest) => {
    void request;
    return {
      images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }],
      cost: null,
    };
  });
  const loadSourceImage = vi.fn(async () => source);
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage,
    }),
    loadSourceImage,
    persistGeneratedImages: async () => ['asset-result'],
  });

  await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'remove background',
    sourceAssetId: 'asset-source',
    tool: 'remove-background',
    toolParams: {},
  } as never);
  await service.flush();

  expect(loadSourceImage).toHaveBeenCalledWith({ projectId: 'project-1', assetId: 'asset-source' }, expect.any(AbortSignal));
  expect(editImage).toHaveBeenCalledWith(expect.objectContaining({ image: source }), expect.any(AbortSignal));
});

it('loads a managed replacement background as an image reference', async () => {
  const source = new Blob(['source'], { type: 'image/png' });
  const background = new Blob(['background'], { type: 'image/jpeg' });
  const editImage = vi.fn(async () => ({
    images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }],
    cost: null,
  }));
  const loadSourceImage = vi.fn(async ({ assetId }: { assetId: string }) => assetId === 'asset-background' ? background : source);
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage,
    }),
    loadSourceImage,
    persistGeneratedImages: async () => ['asset-result'],
  });

  await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'replace background',
    sourceAssetId: 'asset-source',
    tool: 'replace-background',
    toolParams: { source: 'asset', backgroundAssetId: 'asset-background', lighting: 'match-original' },
  });
  await service.flush();

  expect(loadSourceImage).toHaveBeenCalledWith({ projectId: 'project-1', assetId: 'asset-background' }, expect.any(AbortSignal));
  expect(editImage).toHaveBeenCalledWith(expect.objectContaining({
    image: source,
    referenceImages: [background],
  }), expect.any(AbortSignal));
});

it('persists the selected target layer as the source design anchor', async () => {
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage: async () => ({ images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }], cost: null }),
    }),
    loadSourceImage: async () => new Blob(['source'], { type: 'image/png' }),
    persistGeneratedImages: async () => ['asset-result'],
  });

  const task = await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'remove background',
    sourceAssetId: 'asset-source',
    targetLayerId: 'design-selected',
    tool: 'remove-background',
    toolParams: {},
  } as never);

  expect(task.sourceDesignId).toBe('design-selected');
});

it('rejects submission when the managed source image is unavailable', async () => {
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }) }),
    loadSourceImage: async () => null,
  });

  const task = await service.submitImageEdit({ projectId: 'project-1', connectionId: 'provider-1', prompt: 'remove background', sourceAssetId: 'asset-missing' });
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'SOURCE_ASSET_MISSING' });
});

it('persists an image tool result in the same task row as its placeholder', async () => {
  const persisted: Array<{ sourceTaskId: string }> = [];
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage: async () => ({ images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }], cost: null }),
    }),
    loadSourceImage: async () => new Blob(['source'], { type: 'image/png' }),
    persistGeneratedImages: async () => ['asset-result'],
    persistProjectDesigns: async ({ designs }) => { persisted.push(...designs); },
  });

  const task = await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'remove background',
    sourceAssetId: 'asset-source',
    tool: 'remove-background',
    toolParams: {},
    projectDesign: {
      sourceTaskId: 'generation-source',
      width: 800,
      height: 600,
      title: '商品图（去除背景）',
    },
  });
  await service.flush();

  expect(persisted).toHaveLength(1);
  expect(persisted[0]?.sourceTaskId).toBe(task.id);
});

it('persists the project design output after an explicit image tool retry', async () => {
  let attempt = 0;
  const background = new Blob(['background'], { type: 'image/jpeg' });
  const editImage = vi.fn(async () => {
    attempt += 1;
    if (attempt === 1) throw new Error('PROVIDER_UNAVAILABLE');
    return { images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }], cost: null };
  });
  const loadSourceImage = vi.fn(async ({ assetId }: { assetId: string }) => assetId === 'asset-background'
    ? background
    : new Blob(['source'], { type: 'image/png' }));
  const persisted: Array<{ sourceTaskId: string; sourceConversationTaskId?: string; width: number; height: number; title: string }> = [];
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage,
    }),
    loadSourceImage,
    persistGeneratedImages: async () => ['asset-retried'],
    persistProjectDesigns: async ({ designs }) => { persisted.push(...designs); },
  });

  const failed = await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'replace background',
    sourceAssetId: 'asset-source',
    sourceDesignId: 'design-source',
    tool: 'replace-background',
    toolParams: { source: 'asset', backgroundAssetId: 'asset-background', lighting: 'match-original' },
    projectDesign: {
      sourceTaskId: 'generation-source',
      sourceConversationTaskId: 'conversation-source',
      width: 800,
      height: 600,
      title: '商品图（去除背景）',
    },
  });
  await service.flush();
  expect(service.getTask(failed.id)?.state).toBe('failed');

  const retried = await service.retry(failed.id);
  await service.flush();

  expect(retried).toBeDefined();
  expect(loadSourceImage.mock.calls.filter(([input]) => input.assetId === 'asset-background')).toHaveLength(2);
  expect(editImage).toHaveBeenNthCalledWith(2, expect.objectContaining({ referenceImages: [background] }), expect.any(AbortSignal));
  expect(persisted).toEqual([expect.objectContaining({
    sourceTaskId: retried!.id,
    sourceConversationTaskId: 'conversation-source',
    width: 800,
    height: 600,
    title: '商品图（去除背景）',
  })]);
});

it('builds an expanded candidate as one full-canvas result image', async () => {
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage: async () => ({ images: [{ base64: 'cmVzdWx0', mimeType: 'image/png' }], cost: null, remoteRequestId: 'request-expand-1' }),
    }),
    loadSourceImage: async () => new Blob(['source'], { type: 'image/png' }),
    persistGeneratedImages: async () => ['asset-expanded'],
    persistProjectDesigns: async () => undefined,
  });
  const beforeScene = createScene({
    id: 'scene-source',
    width: 200,
    height: 100,
    layers: [{ id: 'selected-design', type: 'image', assetId: 'asset-source', x: 0, y: 0, width: 200, height: 100, rotation: 0, opacity: 1, visible: true, locked: false }],
  });

  const task = await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'expand',
    sourceAssetId: 'asset-source',
    targetLayerId: 'selected-design',
    beforeScene,
    tool: 'expand',
    toolParams: { mode: 'original-scene', top: 10, right: 20, bottom: 30, left: 40 },
    projectDesign: { sourceTaskId: 'source-task', width: 260, height: 140, title: 'Expanded' },
  });
  await service.flush();

  expect(service.getTask(task.id)?.result?.toolCandidate?.candidateScene).toMatchObject({
    width: 260,
    height: 140,
    layers: [{ assetId: 'asset-expanded', x: 0, y: 0, width: 260, height: 140 }],
  });
  expect(service.getTask(task.id)?.result?.toolCandidate?.remoteRequestId).toBe('request-expand-1');
});

it('normalizes provider images before validation and persistence', async () => {
  let validatedBase64: string | undefined;
  let persistedBase64: string | undefined;
  const options: Parameters<typeof createAgentTaskService>[0] = {
    runtime: createTaskRuntime(),
    resolveAdapter: async () => ({
      chat: async () => ({ text: '', cost: null }),
      editImage: async () => ({ images: [{ base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }], cost: null }),
    }),
    loadSourceImage: async () => new Blob(['source'], { type: 'image/png' }),
    normalizeImageResult: async (_input, images) => images.map(() => ({
      base64: 'bm9ybWFsaXplZA==',
      mimeType: 'image/png',
    })),
    validateImageResult: async (_input, images) => {
      validatedBase64 = images[0]?.base64;
    },
    persistGeneratedImages: async ({ images }) => {
      persistedBase64 = images[0]?.base64;
      return ['asset-result'];
    },
  };
  const service = createAgentTaskService(options);

  await service.submitImageEdit({
    projectId: 'project-1',
    connectionId: 'provider-1',
    prompt: 'expand',
    sourceAssetId: 'asset-source',
    tool: 'expand',
    toolParams: { mode: 'original-scene', top: 10, right: 10, bottom: 10, left: 10 },
  });
  await service.flush();

  expect(validatedBase64).toBe('bm9ybWFsaXplZA==');
  expect(persistedBase64).toBe('bm9ybWFsaXplZA==');
});


it('loads explicit reference images and retains their order after a persisted retry', async () => {
  const source = new Blob(['source'], { type: 'image/png' });
  const reference = new Blob(['reference'], { type: 'image/png' });
  const loadSourceImage = vi.fn(async ({ assetId }: { assetId: string }) => assetId === 'asset-face' ? reference : source);
  const editImage = vi.fn(async () => { throw Object.assign(new Error('gateway timeout'), { kind: 'http', status: 524 }); });
  const runtime = createTaskRuntime();
  const options = { resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage }), loadSourceImage };
  const service = createAgentTaskService({ runtime, ...options });
  const task = await service.submitImageEdit({ projectId: 'project-1', connectionId: 'provider-1', prompt: 'Use the reference face', sourceAssetId: 'asset-source', referenceAssetIds: ['asset-face'] });
  await service.flush();
  expect(editImage).toHaveBeenCalledWith(expect.objectContaining({ image: source, referenceImages: [reference] }), expect.any(AbortSignal));
  expect(service.getTask(task.id)).toMatchObject({ state: 'unknown', contextAssetIds: ['asset-face'] });
  const recovered = createAgentTaskService({ runtime: createTaskRuntime({ initialTasks: runtime.list() }), ...options });
  const retried = await recovered.retry(task.id); await recovered.flush();
  expect(retried).toBeDefined();
  expect(editImage).toHaveBeenCalledTimes(2);
  expect(editImage.mock.calls[1]).toEqual([expect.objectContaining({ image: source, referenceImages: [reference] }), expect.any(AbortSignal)]);
});

it('fails before dispatch when a requested reference image is unavailable', async () => {
  const editImage = vi.fn();
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage }), loadSourceImage: async ({ assetId }) => assetId === 'source' ? new Blob(['image']) : null });
  const task = await service.submitImageEdit({ projectId: 'project-1', connectionId: 'provider-1', prompt: 'Use the reference', sourceAssetId: 'source', referenceAssetIds: ['missing'] });
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'REFERENCE_ASSET_MISSING' });
  expect(editImage).not.toHaveBeenCalled();
});

it.each([
  { kind: 'http', providerCode: 'ECONNRESET' },
  { kind: 'http', providerCode: 'UND_ERR_CONNECT_TIMEOUT' },
  { kind: 'http', status: 502 },
  { kind: 'http', status: 524, retryAfterSeconds: 120 },
  { kind: 'invalid_response' },
])('keeps an ambiguous paid image request unknown: %j', async (failure) => {
  const editImage = vi.fn(async () => { throw Object.assign(new Error('private provider response'), failure); });
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage }), loadSourceImage: async () => new Blob(['source']) });
  const task = await service.submitImageEdit({ projectId: 'project-1', connectionId: 'provider-1', prompt: 'Edit', sourceAssetId: 'source' });
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'unknown', errorCode: 'PROVIDER_RESULT_UNKNOWN', providerFailure: failure });
  expect(editImage).toHaveBeenCalledOnce();
});
