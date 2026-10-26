import { expect, it } from 'vitest';

import type { ChatRequest, ChatResponse } from '../providers/adapter';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';

const brief = '参考图一构图，使用图二人物与配色，新建横版海报。';
const createEnvelope = (clarificationRequired = false) => JSON.stringify({
  brief: clarificationRequired ? '你希望修改图一还是图二？' : brief,
  visualContext: {
    version: 1,
    sizeReferenceAssetId: 'asset-layout',
    items: [
      { assetId: 'asset-layout', roles: ['visual-reference'], confidence: 1 },
      { assetId: 'asset-person', roles: ['content-source'], confidence: 1 },
    ],
    clarificationRequired,
  },
  releasedAssetIds: [],
});

const fixture = (responses: Array<string | Error>, streamed = false, generationRatio: 'original' | '1:1' = 'original') => {
  const runtime = createTaskRuntime();
  const requests: ChatRequest[] = [];
  const chat = async (request: ChatRequest): Promise<ChatResponse> => {
    requests.push(request);
    const response = responses.shift();
    if (response instanceof Error) throw response;
    return { text: response ?? '仍然无法返回结构化结果', cost: 0.1 };
  };
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({
      chat,
      ...(streamed ? { streamChat: (request: ChatRequest) => ({
        [Symbol.asyncIterator]: () => {
          let done = false;
          return { next: async () => {
            if (done) return { done: true as const, value: undefined };
            done = true;
            return { done: false as const, value: { text: (await chat(request)).text } };
          } };
        },
      }) } : {}),
      generateImage: async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }),
    }),
    persistConversationAttachments: async () => ['asset-layout', 'asset-person'],
    loadContextImage: async ({ assetId }) => ({ name: assetId, mimeType: 'image/png', bytes: new Uint8Array([1]) }),
    loadImageDimensions: async ({ assetId }) => assetId === 'asset-layout' ? { width: 1125, height: 633 } : { width: 1500, height: 2262 },
    resolveDesignContext: async () => ({
      version: 1, libraryId: 'library-1', projectId: 'project-1', brief: '',
      generationRatio,
      canvas: { width: 1080, height: 1440, currentImageAssetIds: [] },
      attachmentAssetIds: ['asset-layout', 'asset-person'], userMessage: brief, baseRevisionId: null,
    }),
    persistGeneratedImages: async () => ['asset-generated'],
  });
  const analyze = async () => {
    const task = await service.submitConversation({
      libraryId: 'library-1', projectId: 'project-1', connectionId: 'provider-1', model: 'conversation-model',
      message: brief, attachments: [
        { name: 'layout.png', mimeType: 'image/png', bytes: new Uint8Array([1]) },
        { name: 'person.png', mimeType: 'image/png', bytes: new Uint8Array([2]) },
      ],
    });
    await service.flush();
    return runtime.get(task.id)!;
  };
  return { service, runtime, requests, analyze };
};

it.each([
  { ratio: 'original', width: 1500, height: 2262 },
  { ratio: '1:1', width: 1080, height: 1080 },
] as const)('stores the analyzed size reference while respecting fixed ratio selection (%j)', async ({ ratio, width, height }) => {
  const envelope = JSON.parse(createEnvelope());
  envelope.visualContext.sizeReferenceAssetId = 'asset-person';
  const { requests, analyze } = fixture([JSON.stringify(envelope)], false, ratio);
  const analysis = await analyze();
  expect(analysis.designContext?.canvas).toMatchObject({ width, height });
  expect(analysis.visualContextPlan?.sizeReferenceAssetId).toBe('asset-person');
  expect(JSON.stringify(requests[0]?.messages[0])).toContain('1125x633');
  expect(JSON.stringify(requests[0]?.messages[0])).toContain('1500x2262');
});

it.each([false, true])('repairs malformed visual analysis before allowing reference-only generation (streamed=%s)', async (streamed) => {
  const { service, runtime, requests, analyze } = fixture([brief, createEnvelope()], streamed);
  const analysis = await analyze();

  expect(analysis).toMatchObject({
    state: 'completed', result: { text: brief },
    visualContextPlan: { clarificationRequired: false, items: [{ roles: ['visual-reference'] }, { roles: ['content-source'] }] },
  });
  expect(requests).toHaveLength(2);
  // The repair must keep the original visual evidence and configured model.
  expect(requests[1]?.model).toBe('conversation-model');
  expect(requests[1]?.messages[1]).toEqual(requests[0]?.messages[1]);
  const generation = await service.submitDesignGeneration({
    libraryId: 'library-1', projectId: 'project-1', conversationTaskId: analysis.id,
    connectionId: 'provider-1', count: 1,
  });
  await service.flush();
  expect(runtime.get(generation.id)).toMatchObject({ state: 'completed', result: { imageCount: 1 } });
});

it('does not repair an already valid reference-only plan', async () => {
  const { requests, analyze } = fixture([createEnvelope()]);
  expect((await analyze()).visualContextPlan?.clarificationRequired).toBe(false);
  expect(requests).toHaveLength(1);
});

it.each([brief, new Error('repair unavailable')])('keeps the original analysis and blocks ambiguous generation after one unsuccessful repair (%s)', async (repairResponse) => {
  const { service, requests, analyze } = fixture([brief, repairResponse]);
  const analysis = await analyze();
  expect(analysis).toMatchObject({ state: 'completed', result: { text: brief }, visualContextPlan: { clarificationRequired: true } });
  expect(requests).toHaveLength(2);
  await expect(service.submitDesignGeneration({
    libraryId: 'library-1', projectId: 'project-1', conversationTaskId: analysis.id, connectionId: 'provider-1', count: 1,
  })).rejects.toThrow('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
});

it('preserves a genuine clarification question instead of forcing an edit target', async () => {
  const { analyze, requests } = fixture([createEnvelope(true)]);
  expect(await analyze()).toMatchObject({
    result: { text: '你希望修改图一还是图二？' }, visualContextPlan: { clarificationRequired: true },
  });
  expect(requests).toHaveLength(1);
});
