import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService, type AgentTaskServiceOptions } from './task-service';
import type { ChatRequest } from '../providers/adapter';
const plan = (overrides = {}) => ({ action: 'generate', contextMode: 'new', outputCount: 1, outputs: [{ brief: '宇宙飞船海报' }], brief: '宇宙飞船海报', summary: '新建一张宇宙飞船海报，不使用之前的图片。', checks: ['宇宙飞船主体'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [], ...overrides });
const fixture = (overrides: Partial<AgentTaskServiceOptions> = {}) => {
  const runtime = createTaskRuntime();
  const chat = vi.fn(async (_request: ChatRequest, _signal?: AbortSignal) => { void _request; void _signal; return { text: JSON.stringify(plan()), cost: null }; });
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }));
  const editImage = vi.fn(async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }));
  const loadContextImage = vi.fn(async ({ assetId }: { projectId: string; assetId: string }) => ({ name: assetId, mimeType: 'image/png', bytes: new Uint8Array([1]) }));
  let index = 0;
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat, generateImage, editImage }), resolveDrawingReasoner: async () => ({ chat }), loadContextImage, resolveDesignContext: async ({ input, attachmentAssetIds }) => ({ version: 1, libraryId: 'library', projectId: 'project', brief: '', generationRatio: '1:1', canvas: { width: 1080, height: 1080, currentImageAssetIds: ['old-1', 'old-2'] }, userMessage: input.message, attachmentAssetIds, baseRevisionId: null }), persistGeneratedImages: async () => [`output-${++index}`], ...overrides });
  const input = { libraryId: 'library', projectId: 'project', connectionId: 'images', message: '另外画宇宙飞船，不用之前的风格' };
  runtime.start({ id: 'old', requestId: 'old-request', agentTurn: true, source: { kind: 'project', id: 'project' }, capability: 'design-generation', requestText: '夏日咖啡海报，必须加入咖啡杯', analysisThreadId: 'thread', createdAt: '2026-12-01T00:00:00Z' });
  void runtime.complete('old', { assetIds: ['old-1', 'old-2'] });
  return { runtime, service, chat, generateImage, editImage, loadContextImage, input };
};
it('starts a new drawing without loading or forwarding old image bytes or old prompt requirements', async () => {
  const f = fixture();
  const task = await f.service.submitDrawingTurn(f.input);
  await f.service.flush();
  expect(f.loadContextImage).not.toHaveBeenCalled();
  expect(f.editImage).not.toHaveBeenCalled();
  const request = (f.generateImage.mock.calls as unknown as Array<[{ prompt: string; referenceImages?: Blob[] }]>)[0]![0];
  expect(request.prompt).not.toContain('咖啡杯');
  expect(request.referenceImages).toBeUndefined();
  expect(f.service.getTask(task.id)).toMatchObject({ contextAssetIds: [], agentPlan: { contextMode: 'new', outputCount: 1 } });
});
it('replans an unjustified historical reference before loading or forwarding any old image', async () => {
  const f = fixture();
  f.chat.mockResolvedValueOnce({ text: JSON.stringify(plan({ contextMode: 'continue', relatedTaskId: 'old', brief: '参考 old-1 的风格画六号机', summary: '沿用旧图风格', visualContext: { version: 1, items: [{ assetId: 'old-1', roles: ['visual-anchor'], confidence: 0.99 }], clarificationRequired: false, sizeReferenceAssetId: 'old-1' } })), cost: null });
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ brief: '画六号机', outputs: [{ brief: '画六号机' }] })), cost: null });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '再给我生成一张 6 号机的。' });
  await f.service.flush();
  expect(f.chat).toHaveBeenCalledTimes(2);
  expect(f.loadContextImage).not.toHaveBeenCalled();
  expect(f.generateImage).toHaveBeenCalledWith(expect.not.objectContaining({ referenceImages: expect.anything() }), expect.any(AbortSignal));
  expect(JSON.stringify(f.generateImage.mock.calls)).not.toContain('old-1');
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', explicitAssetIds: [], contextAssetIds: [] });
});
it('allows an explicitly requested historical style reference without turning it into a user attachment', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ contextMode: 'continue', relatedTaskId: 'old', historicalImageInstruction: '参考上一张的风格', visualContext: { version: 1, items: [{ assetId: 'old-1', roles: ['visual-anchor'], confidence: 1 }], clarificationRequired: false } })), cost: null });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '参考上一张的风格，画六号机' });
  await f.service.flush();
  expect(f.loadContextImage).toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', explicitAssetIds: [], contextAssetIds: ['old-1'] });
});
it('rejects a repeated invented reference without making an image call', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ contextMode: 'continue', relatedTaskId: 'old', historicalImageInstruction: '参考上一张的风格', visualContext: { version: 1, items: [{ assetId: 'old-1', roles: ['visual-anchor'], confidence: 1 }], clarificationRequired: false } })), cost: null });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '再生成一张六号机' });
  await f.service.flush();
  expect(f.chat).toHaveBeenCalledTimes(2);
  expect(f.loadContextImage).not.toHaveBeenCalled();
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'DRAWING_PLAN_INVALID', explicitAssetIds: [] });
});
it('keeps explicitly attached images even if the planner chooses not to use them', async () => {
  const f = fixture();
  const task = await f.service.submitDrawingTurn({ ...f.input, referencedAssetIds: ['old-1'] });
  await f.service.flush();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', explicitAssetIds: ['old-1'], contextAssetIds: [] });
  const restored = createTaskRuntime({ initialTasks: f.service.listTasks() });
  expect(restored.get(task.id)?.explicitAssetIds).toEqual(['old-1']);
});
it('executes three distinct outputs when intent overrides the default of one', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ outputCount: 3, outputs: [{ brief: '飞船正面' }, { brief: '飞船侧面' }, { brief: '飞船背面' }] })), cost: null });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '生成三张飞船图：正面、侧面、背面', defaultImageCount: 1 });
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledTimes(3);
  const prompts = (f.generateImage.mock.calls as unknown as Array<[{ prompt: string }]>).map(([request]) => request.prompt);
  for (const brief of ['飞船正面', '飞船侧面', '飞船背面']) expect(prompts.some((prompt) => prompt.includes(brief))).toBe(true);
  expect(f.service.getTask(task.id)).toMatchObject({ count: 3, result: { imageCount: 3 }, generationSlots: [{}, {}, {}] });
});
it('loads only the explicitly resolved earlier output after text intent analysis', async () => {
  const f = fixture();
  const resolved = plan({ action: 'edit', contextMode: 'continue', relatedTaskId: 'old', brief: '第二张背景改蓝色，其余不变', visualContext: { version: 1, items: [{ assetId: 'old-2', roles: ['edit-target'], confidence: 1 }], clarificationRequired: false } });
  f.chat.mockResolvedValue({ text: JSON.stringify(resolved), cost: null });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '把刚才第二张背景改蓝色' });
  await f.service.flush();
  const initial = f.chat.mock.calls[0]![0];
  expect(JSON.stringify(initial)).not.toContain('image_url');
  expect(JSON.stringify(initial)).toContain('old-2');
  expect(f.chat).toHaveBeenCalledTimes(2);
  expect(f.loadContextImage.mock.calls.every(([request]) => request.assetId === 'old-2')).toBe(true);
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.editImage).toHaveBeenCalledOnce();
  expect(f.service.getTask(task.id)).toMatchObject({ contextAssetIds: ['old-2'] });
});
it('uses the selected count default without treating people in an image as output files', async () => {
  const f = fixture();
  f.chat.mockImplementation(async (request) => { expect(JSON.stringify(request)).toContain('Default output count: 2'); return { text: JSON.stringify(plan({ outputCount: 2, outputs: [{ brief: '两人合影方案一' }, { brief: '两人合影方案二' }] })), cost: null }; });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '画两人合影，提供不同方案', defaultImageCount: 2 });
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledTimes(2);
  expect(f.service.getTask(task.id)?.count).toBe(2);
});
it('fails an invalid count before starting image execution', async () => {
  const f = fixture();
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ outputCount: 99 })), cost: null });
  const task = await f.service.submitDrawingTurn(f.input);
  await f.service.flush();
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'DRAWING_PLAN_INVALID' });
});

it('overrides a larger default when the user explicitly requests one file with three people', async () => {
  const f = fixture();
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '只生成一张图，里面有三个人', defaultImageCount: 4 });
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledOnce();
  expect(f.service.getTask(task.id)?.count).toBe(1);
});

it('retries only the failed fourth file while preserving completed files', async () => {
  let call = 0;
  const f = fixture({ resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage: async () => { call += 1; if (call === 4) throw new Error('IMAGE_RESULT_EMPTY'); return { images: [{ base64: 'aW1hZ2U=' }], cost: null }; } }) });
  f.chat.mockResolvedValue({ text: JSON.stringify(plan({ outputCount: 4, outputs: Array.from({ length: 4 }, (_, index) => ({ brief: `独立飞船图 ${index + 1}` })) })), cost: null });
  const task = await f.service.submitDrawingTurn(f.input);
  await f.service.flush();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'completed', count: 4, result: { imageCount: 3 }, generationSlots: [{ state: 'completed' }, { state: 'completed' }, { state: 'completed' }, { id: 'image-4', state: 'failed' }] });
  expect(f.service.getTask(task.id)?.result?.text).toContain('已生成 3/4 张图片');
  expect(f.service.getTask(task.id)?.result?.text).toContain('图片 4 生成失败');
  await f.service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'image-4' });
  await f.service.flush();
  expect(call).toBe(5);
  expect(f.chat).toHaveBeenCalledOnce();
  expect(f.service.getTask(task.id)).toMatchObject({ result: { imageCount: 4 }, generationSlots: [{ attempt: 1 }, { attempt: 1 }, { attempt: 1 }, { attempt: 2 }] });
  expect(f.service.getTask(task.id)?.result?.text).toContain('已生成 4 张图片');
  expect(f.service.getTask(task.id)?.result?.text).not.toContain('生成失败');
});

it('marks an interrupted intent unknown on restart without automatically running the model', async () => {
  const f = fixture();
  f.chat.mockImplementationOnce(async () => new Promise(() => undefined));
  const task = await f.service.submitDrawingTurn(f.input);
  expect(task.generationSlots).toBeUndefined();
  const recovered = createTaskRuntime({ initialTasks: f.service.listTasks() });
  expect(recovered.get(task.id)).toMatchObject({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_RESTART' });
  expect(f.generateImage).not.toHaveBeenCalled();
  f.service.cancel(task.id);
});

it('publishes a readable partial planning summary before the stream or image execution finishes', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const summary = '新建三张独立飞船海报，分别采用正面、侧面和背面视角。';
  const resolved = { ...plan({ summary, outputCount: 3, outputs: [{ brief: '飞船正面' }, { brief: '飞船侧面' }, { brief: '飞船背面' }] }) };
  const json = JSON.stringify({ summary: resolved.summary, ...Object.fromEntries(Object.entries(resolved).filter(([key]) => key !== 'summary')) });
  const split = json.indexOf('独立') + 2;
  const partial = json.slice(0, split);
  const chat = vi.fn();
  const f = fixture({ resolveDrawingReasoner: async () => ({ chat, streamChat: () => ({ [Symbol.asyncIterator]: () => { let index = 0; return { next: async () => { index += 1; if (index === 1) return { done: false as const, value: { text: partial } }; if (index === 2) { await gate; return { done: false as const, value: { text: json.slice(split) } }; } return { done: true as const, value: undefined }; } }; } }) }) });
  const task = await f.service.submitDrawingTurn({ ...f.input, message: '三张飞船图' });
  await vi.waitFor(() => expect(f.service.getTask(task.id)?.agentEvents?.some((event) => event.kind === 'planning' && event.detail === '新建三张独立')).toBe(true));
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(f.service.getTask(task.id)?.generationSlots).toBeUndefined();
  release();
  await f.service.flush();
  expect(chat).not.toHaveBeenCalled();
  expect(f.generateImage).toHaveBeenCalledTimes(3);
  expect(f.service.getTask(task.id)?.agentEvents?.some((event) => event.detail === summary)).toBe(true);
});

it('stops a paused summary stream and never publishes its late tail or generates an image', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const f = fixture({ resolveDrawingReasoner: async () => ({ chat: vi.fn(), streamChat: () => ({ [Symbol.asyncIterator]: () => { let index = 0; return { next: async () => { index += 1; if (index === 1) return { done: false as const, value: { text: '{"summary":"正在确认主体' } }; if (index === 2) { await gate; return { done: false as const, value: { text: '，不应再显示"}' } }; } return { done: true as const, value: undefined }; } }; } }) }) });
  const task = await f.service.submitDrawingTurn(f.input);
  await vi.waitFor(() => expect(f.service.getTask(task.id)?.agentEvents?.some((event) => event.detail === '正在确认主体')).toBe(true));
  f.service.cancel(task.id);
  release();
  await f.service.flush();
  expect(f.service.getTask(task.id)?.state).toBe('cancelled');
  expect(JSON.stringify(f.service.getTask(task.id)?.agentEvents)).not.toContain('不应再显示');
  expect(f.generateImage).not.toHaveBeenCalled();
});

it('fails an interrupted stream without treating a partial plan as executable or issuing another chat', async () => {
  const chat = vi.fn();
  const f = fixture({ resolveDrawingReasoner: async () => ({ chat, streamChat: () => ({ [Symbol.asyncIterator]: () => { let index = 0; return { next: async () => { index += 1; if (index === 1) return { done: false as const, value: { text: '{"summary":"正在确定构图' } }; throw new Error('PROVIDER_UNAVAILABLE'); } }; } }) }) });
  const task = await f.service.submitDrawingTurn(f.input);
  await f.service.flush();
  expect(f.service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'PROVIDER_UNAVAILABLE' });
  expect(f.generateImage).not.toHaveBeenCalled();
  expect(chat).not.toHaveBeenCalled();
});
