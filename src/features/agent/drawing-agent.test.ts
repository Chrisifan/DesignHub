import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';

const context = { version: 1 as const, libraryId: 'library', projectId: 'project', brief: '产品海报', canvas: { width: 1080, height: 1440, currentImageAssetIds: [] as string[] }, attachmentAssetIds: [] as string[], userMessage: '', baseRevisionId: null };
const fixture = () => {
  const runtime = createTaskRuntime();
  const chat = vi.fn(async () => ({ text: 'unused', cost: null }));
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }));
  const editImage = vi.fn(async () => ({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null }));
  const persistProjectDesigns = vi.fn(async () => undefined);
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat, generateImage, editImage }), resolveDesignContext: async () => context, loadContextImage: async ({ assetId }) => ({ name: assetId, mimeType: 'image/png', bytes: new Uint8Array([1]) }), persistGeneratedImages: async () => ['output'], persistProjectDesigns });
  return { runtime, service, chat, generateImage, editImage, persistProjectDesigns };
};

it('runs the image provider directly and persists process events and output provenance', async () => {
  const { service, chat, generateImage, persistProjectDesigns } = fixture();
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画一张夏日海报' });
  await service.flush();
  expect(chat).not.toHaveBeenCalled();
  expect(generateImage).toHaveBeenCalledOnce();
  expect(service.getTask(task.id)).toMatchObject({ agentTurn: true, state: 'completed', requestText: '画一张夏日海报', result: { assetIds: ['output'] } });
  expect(service.getTask(task.id)?.agentEvents?.map((event) => event.kind)).toEqual(expect.arrayContaining(['context', 'generation', 'persistence', 'completed']));
  expect(persistProjectDesigns).toHaveBeenCalledWith(expect.objectContaining({ designs: [expect.objectContaining({ sourceTaskId: task.id, sourceConversationTaskId: task.id })] }), expect.any(AbortSignal));
});

it('carries earlier requests and the last output into a follow-up without a separate analysis', async () => {
  const { service, editImage } = fixture();
  const first = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画一张夏日海报' });
  await service.flush();
  const next = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '背景再暖一点', conversationParentTaskId: first.id });
  await service.flush();
  expect(editImage).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('画一张夏日海报') }), expect.any(AbortSignal));
  expect(service.getTask(next.id)).toMatchObject({ state: 'completed', conversationParentTaskId: first.id, contextAssetIds: ['output'] });
});

it('rejects cross-project parent context and a second active project turn', async () => {
  const { service } = fixture();
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画海报' });
  await expect(service.submitDrawingTurn({ libraryId: 'library', projectId: 'other', connectionId: 'images', message: '改背景', conversationParentTaskId: task.id })).rejects.toThrow('CONVERSATION_CONTEXT_MISMATCH');
  await expect(service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '再来一张' })).rejects.toThrow('CONVERSATION_THREAD_BUSY');
  await service.flush();
});

it('stops locally and ignores a late result from a provider that does not honor abort', async () => {
  const runtime = createTaskRuntime();
  let finish!: (value: { images: { base64: string }[]; cost: null }) => void;
  const persistGeneratedImages = vi.fn(async () => ['late']);
  const service = createAgentTaskService({ runtime, resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage: async () => new Promise((resolve) => { finish = resolve; }) }), persistGeneratedImages });
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画图' });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  service.cancel(task.id);
  await vi.waitFor(() => expect(service.getTask(task.id)?.state).toBe('cancelled'));
  finish({ images: [{ base64: 'late' }], cost: null });
  await service.flush();
  expect(persistGeneratedImages).not.toHaveBeenCalled();
});

it('retries only the failed image within the same turn and preserves progress across restart', async () => {
  const runtime = createTaskRuntime();
  const generateImage = vi.fn().mockRejectedValueOnce(new Error('IMAGE_RESULT_EMPTY')).mockResolvedValue({ images: [{ base64: 'aW1hZ2U=' }], cost: null });
  const service = createAgentTaskService({ runtime, resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage }), persistGeneratedImages: async () => ['output'] });
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画图' });
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('failed');
  await service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'primary' });
  await service.flush();
  const recovered = createTaskRuntime({ initialTasks: service.listTasks() });
  expect(recovered.get(task.id)).toMatchObject({ state: 'completed', result: { assetIds: ['output'] }, generationSlots: [{ attempt: 2 }] });
  expect(recovered.get(task.id)?.agentEvents?.some((event) => event.kind === 'retry')).toBe(true);
  expect(generateImage).toHaveBeenCalledTimes(2);
});

it('does not let a cancelled attempt overwrite an immediate retry when its old request returns late', async () => {
  const runtime = createTaskRuntime();
  const completions: Array<(value: { images: { base64: string }[]; cost: null }) => void> = [];
  const service = createAgentTaskService({ runtime, resolveDesignContext: async () => context, resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage: async () => new Promise((resolve) => { completions.push(resolve); }) }), persistGeneratedImages: async () => ['new-output'] });
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: '画图' });
  await vi.waitFor(() => expect(completions).toHaveLength(1));
  service.cancel(task.id);
  await vi.waitFor(() => expect(service.getTask(task.id)?.state).toBe('cancelled'));
  await service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'primary' });
  await vi.waitFor(() => expect(completions).toHaveLength(2));
  completions[0]!({ images: [{ base64: 'old' }], cost: null });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(service.getTask(task.id)).toMatchObject({ state: 'running', generationSlots: [{ state: 'running', attempt: 2 }] });
  completions[1]!({ images: [{ base64: 'new' }], cost: null });
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'completed', result: { assetIds: ['new-output'] } });
});
