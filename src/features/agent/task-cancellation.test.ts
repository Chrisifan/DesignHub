import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';
import type { ImageResponse } from '../providers/adapter';
import { Blob as NodeBlob } from 'node:buffer';

it('aborts a stalled stream socket at its idle timeout and permits a new task', async () => {
  let received: AbortSignal | undefined;
  const runtime = createTaskRuntime();
  const service = createAgentTaskService({ runtime, providerTimeoutMs: 10, resolveAdapter: async () => ({ chat: vi.fn(), streamChat: (_request, signal) => { received = signal; return { [Symbol.asyncIterator]: () => ({ next: async () => new Promise(() => undefined) }) }; } }) });
  const task = await service.submitConversation({ projectId: 'project', connectionId: 'provider', message: 'hello', analysisThreadId: 'thread' });
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: 'PROVIDER_STAGE_TIMEOUT' });
  expect(received?.aborted).toBe(true);
  expect(service.hasActiveWork()).toBe(false);
  expect((await service.submitConversation({ projectId: 'project', connectionId: 'provider', message: 'again', analysisThreadId: 'thread' })).id).not.toBe(task.id);
  await service.shutdown();
});

it('stops a hung conversation stream, closes its iterator and ignores late chunks', async () => {
  let finish!: (value: IteratorResult<{ text: string }>) => void;
  const close = vi.fn(async () => ({ done: true as const, value: undefined }));
  const runtime = createTaskRuntime();
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat: vi.fn(), streamChat: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise((resolve) => { finish = resolve; }), return: close }) }) }) });
  const task = await service.submitConversation({ projectId: 'project', connectionId: 'provider', message: 'hello' });
  await vi.waitFor(() => expect(finish).toBeDefined());
  service.cancel(task.id);
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('cancelled');
  expect(close).toHaveBeenCalledOnce();
  finish({ done: false, value: { text: 'late result' } });
  await Promise.resolve();
  expect(service.getTask(task.id)?.progressText).toBeUndefined();
  expect(service.getTask(task.id)?.result?.text).toBeUndefined();
});

it('stops a non-cooperative image request and never persists its late result', async () => {
  let finish!: (value: ImageResponse) => void;
  const persist = vi.fn(async () => ['late']);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage: async () => new Promise((resolve) => { finish = resolve; }) }), persistGeneratedImages: persist });
  const task = await service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'draw' });
  await vi.waitFor(() => expect(finish).toBeDefined());
  service.cancel(task.id);
  await vi.waitFor(() => expect(service.getTask(task.id)?.state).toBe('cancelled'));
  expect(service.hasActiveWork()).toBe(false);
  finish({ images: [{ base64: 'late' }], cost: null });
  await service.flush();
  expect(persist).not.toHaveBeenCalled();
});

it('creates a cancellable image task before source preparation finishes', async () => {
  const editImage = vi.fn();
  let loading = false;
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage }), loadSourceImage: async () => { loading = true; return new Promise<Blob>(() => undefined); } });
  const submission = service.submitImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'edit', sourceAssetId: 'source' });
  await vi.waitFor(() => expect(loading).toBe(true));
  const task = service.listTasks()[0];
  expect(task).toBeDefined();
  service.cancel(task!.id);
  await submission;
  await vi.waitFor(() => expect(service.getTask(task!.id)?.state).toBe('cancelled'));
  expect(editImage).not.toHaveBeenCalled();
});

it('keeps stopping visible during a pending write and skips project publication afterwards', async () => {
  let finishWrite!: () => void;
  const publish = vi.fn(async () => undefined);
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage: async () => ({ images: [{ base64: 'image' }], cost: null }) }), persistGeneratedImages: async () => { await new Promise<void>((resolve) => { finishWrite = resolve; }); return ['output']; }, persistProjectDesigns: publish });
  const task = await service.submitImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'edit', image: new Blob(['image']), projectDesign: { sourceTaskId: 'source', width: 10, height: 10, title: 'result' } });
  await vi.waitFor(() => expect(finishWrite).toBeDefined());
  service.cancel(task.id);
  expect(service.getTask(task.id)).toMatchObject({ state: 'running', cancelRequested: true });
  finishWrite();
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('cancelled');
  expect(publish).not.toHaveBeenCalled();
});

it('tracks watermark detection as a cancellable task and rejects late regions', async () => {
  let signal: AbortSignal | undefined;
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), analyzeVision: async (_request, suppliedSignal) => { signal = suppliedSignal; return new Promise(() => undefined); } }), loadSourceImage: async () => new NodeBlob(['source'], { type: 'image/png' }) as unknown as Blob });
  const detection = service.detectWatermarks({ projectId: 'project', connectionId: 'provider', sourceAssetId: 'source', requestId: 'watermark-job' });
  const rejected = expect(detection).rejects.toMatchObject({ name: 'AbortError' });
  await vi.waitFor(() => expect(signal).toBeDefined());
  expect(service.hasActiveWork()).toBe(true);
  service.cancel('watermark-job');
  await rejected;
  await service.flush();
  expect(signal?.aborted).toBe(true);
  expect(service.getTask('watermark-job')?.state).toBe('cancelled');
});

it('registers drawing preparation before loading project context and stops before generation', async () => {
  let loading = false;
  const generateImage = vi.fn();
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage }), resolveDesignContext: async () => { loading = true; return new Promise(() => undefined); } });
  const submission = service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'draw' });
  await vi.waitFor(() => expect(loading).toBe(true));
  const task = service.listTasks()[0];
  expect(task).toBeDefined();
  service.cancel(task!.id);
  await submission;
  await service.flush();
  expect(service.getTask(task!.id)?.state).toBe('cancelled');
  expect(generateImage).not.toHaveBeenCalled();
});

it('registers conversation preparation before loading references and stops before chat', async () => {
  let loading = false;
  const chat = vi.fn();
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat }), loadContextImage: async () => { loading = true; return new Promise(() => undefined); } });
  const submission = service.submitConversation({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'analyze', referencedAssetIds: ['source'] });
  await vi.waitFor(() => expect(loading).toBe(true));
  const task = service.listTasks()[0];
  expect(task).toBeDefined();
  service.cancel(task!.id);
  await submission;
  await service.flush();
  expect(service.getTask(task!.id)?.state).toBe('cancelled');
  expect(chat).not.toHaveBeenCalled();
});

it('waits for an attachment write before acknowledging cancellation and never loads context afterwards', async () => {
  let finishWrite!: (ids: string[]) => void;
  let attachmentSignal: AbortSignal | undefined;
  const context = vi.fn();
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: vi.fn(), resolveDesignContext: context, persistConversationAttachments: (_input, signal) => { attachmentSignal = signal; return new Promise((resolve) => { finishWrite = resolve; }); } });
  const submission = service.submitConversation({ projectId: 'project', connectionId: 'provider', message: 'look', attachments: [{ name: 'source.png', mimeType: 'image/png', bytes: new Uint8Array([1]) }] });
  await vi.waitFor(() => expect(finishWrite).toBeDefined());
  const task = service.listTasks()[0]!;
  service.cancel(task.id);
  expect(attachmentSignal?.aborted).toBe(true);
  expect(service.getTask(task.id)).toMatchObject({ state: 'running', cancelRequested: true });
  finishWrite(['source']);
  await submission;
  await service.flush();
  expect(service.getTask(task.id)?.state).toBe('cancelled');
  expect(context).not.toHaveBeenCalled();
});

it('preserves completed drawing outputs when stopping the remaining slots', async () => {
  const runtime = createTaskRuntime();
  let requests = 0;
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat: vi.fn(), generateImage: async () => { requests++; if (requests === 1) return { images: [{ base64: 'first' }], cost: null }; return new Promise(() => undefined); } }), persistGeneratedImages: async () => ['first-output'], resolveDesignContext: async () => ({ version: 1, libraryId: 'library', projectId: 'project', brief: '', canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: 'draw', baseRevisionId: null }) });
  const task = await service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'draw three', count: 3 });
  await vi.waitFor(() => expect(service.getTask(task.id)?.generationSlots?.[0]?.state).toBe('completed'));
  service.cancel(task.id);
  await service.flush();
  expect(service.getTask(task.id)).toMatchObject({ state: 'completed', cancelRequested: true, result: { assetIds: ['first-output'] }, generationSlots: [{ state: 'completed', assetId: 'first-output' }, { state: 'cancelled' }, { state: 'cancelled' }] });
  expect(service.hasActiveWork()).toBe(false);
});
