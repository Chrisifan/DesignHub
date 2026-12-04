import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';
import type { GeneratedImage } from '../providers/adapter';
import type { TaskRecord } from '../tasks/state';

const parentConversation = (): TaskRecord => ({
  id: 'parent', requestId: 'parent-request', state: 'completed', attempt: 1, cancelRequested: false,
  source: { kind: 'project', id: 'project' }, capability: 'conversation', analysisThreadId: 'thread',
  result: { text: 'Create a poster' },
  visualContextPlan: { version: 1, items: [], clarificationRequired: false },
  designContext: { version: 1, libraryId: 'library', projectId: 'project', brief: '',
    canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [],
    userMessage: 'Create a poster', baseRevisionId: null },
});

it.each(['mark-unknown', 'delete'] as const)('does not submit prepared generation work after %s', async (action) => {
  const runtime = createTaskRuntime({ initialTasks: [parentConversation()] });
  const generateImage = vi.fn(async () => ({ images: [], cost: null }));
  let finishPreparation!: (adapter: { chat: () => Promise<{ text: string; cost: null }>; generateImage: typeof generateImage }) => void;
  const resolveAdapter = vi.fn(() => new Promise<{ chat: () => Promise<{ text: string; cost: null }>; generateImage: typeof generateImage }>((resolve) => { finishPreparation = resolve; }));
  const service = createAgentTaskService({ runtime, resolveAdapter });
  const task = await service.submitDesignGeneration({ libraryId: 'library', projectId: 'project', conversationTaskId: 'parent', connectionId: 'provider', count: 1 });
  await vi.waitFor(() => expect(resolveAdapter).toHaveBeenCalledOnce());
  await service.repairTasks([task.id], { now: Date.now() + 16 * 60 * 1000 }, action);
  finishPreparation({ chat: async () => ({ text: '', cost: null }), generateImage });
  await service.flush();
  expect(generateImage).not.toHaveBeenCalled();
  if (action === 'delete') expect(runtime.get(task.id)).toBeUndefined();
  else expect(runtime.get(task.id)?.state).toBe('unknown');
});

it('ignores late generation results after deleting a running batch', async () => {
  const runtime = createTaskRuntime({ initialTasks: [parentConversation()] });
  let finishImage!: (result: { images: GeneratedImage[]; cost: null }) => void;
  const generateImage = vi.fn(() => new Promise<{ images: GeneratedImage[]; cost: null }>((resolve) => { finishImage = resolve; }));
  const persistGeneratedImages = vi.fn(async () => ['late-asset']);
  const service = createAgentTaskService({ runtime, persistGeneratedImages, resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), generateImage }) });
  const task = await service.submitDesignGeneration({ libraryId: 'library', projectId: 'project', conversationTaskId: 'parent', connectionId: 'provider', count: 1 });
  await vi.waitFor(() => expect(generateImage).toHaveBeenCalledOnce());
  await service.repairTasks([task.id], { now: Date.now() + 16 * 60 * 1000 }, 'delete');
  finishImage({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null });
  await service.flush();
  expect(runtime.get(task.id)).toBeUndefined();
  expect(persistGeneratedImages).not.toHaveBeenCalled();
});

it('inspects without mutation and repairs selected tasks without waiting for hung requests', async () => {
  const runtime = createTaskRuntime();
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat: () => new Promise(() => undefined) }) });
  const task = await service.submitConversation({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'private prompt', analysisThreadId: 'thread' });
  const now = Date.now() + 16 * 60 * 1000;
  expect((await service.repairTasks(undefined, { now })).findings).toMatchObject([{ taskId: task.id, repairable: true }]);
  expect(runtime.get(task.id)?.state).toBe('running');
  const report = await service.repairTasks([task.id, 'missing'], { now });
  expect(report).toEqual({ findings: [], repairedTaskIds: [task.id], deletedTaskIds: [], skippedTaskIds: ['missing'] });
  expect(runtime.get(task.id)?.state).toBe('unknown');
  // The original thread can accept another task once the stale local blocker is released.
  const next = await service.submitConversation({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'next', analysisThreadId: 'thread' });
  expect(next.state).toBe('running');
  expect(service.listTasks()).toHaveLength(2);
});

it('does not persist a late image result after the task is repaired', async () => {
  const runtime = createTaskRuntime();
  let resolveImage!: (value: { images: GeneratedImage[]; cost: number | null }) => void;
  const persistGeneratedImages = vi.fn(async () => ['asset-late']);
  const service = createAgentTaskService({
    runtime,
    resolveAdapter: async () => ({ chat: async () => ({ text: 'unused', cost: null }), generateImage: () => new Promise((resolve) => { resolveImage = resolve; }) }),
    persistGeneratedImages,
  });
  const submission = service.submitImageGeneration({ projectId: 'project', connectionId: 'provider', prompt: 'Generate' });
  await vi.waitFor(() => expect(runtime.list()).toHaveLength(1));
  await vi.waitFor(() => expect(resolveImage).toBeDefined());
  const task = runtime.list()[0]!;
  expect(await service.repairTasks([task.id], { now: Date.parse(task.createdAt!) + 16 * 60 * 1000 })).toMatchObject({ repairedTaskIds: [task.id] });
  resolveImage({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null });

  await submission;
  await service.flush();
  expect(persistGeneratedImages).not.toHaveBeenCalled();
  expect(runtime.get(task.id)?.state).toBe('unknown');
});

it('deletes only abnormal tasks, persists removal and never retries', async () => {
  let saved: readonly import('../tasks/state').TaskRecord[] = [];
  const runtime = createTaskRuntime({ persist: async (tasks) => { saved = tasks; } });
  runtime.start({ id: 'stale', requestId: 'r-stale', createdAt: '2026-10-27T11:00:00.000Z' });
  runtime.start({ id: 'failed', requestId: 'r-failed' });
  await runtime.fail('failed', 'TASK_SUBMISSION_FAILED');
  const resolveAdapter = vi.fn();
  const service = createAgentTaskService({ runtime, resolveAdapter });
  const report = await service.repairTasks(['stale', 'failed', 'missing'], { now: Date.parse('2026-10-27T11:16:00.000Z') }, 'delete');
  expect(report).toEqual({ findings: [], repairedTaskIds: [], deletedTaskIds: ['stale'], skippedTaskIds: ['failed', 'missing'] });
  expect(saved.map((task) => task.id)).toEqual(['failed']);
  expect(runtime.get('stale')).toBeUndefined();
  expect(resolveAdapter).not.toHaveBeenCalled();
});

it('deletes a hung conversation, ignores late rejection and accepts a new submission', async () => {
  const runtime = createTaskRuntime();
  let rejectChat!: (reason: Error) => void;
  let signal: AbortSignal | undefined;
  const chat = vi.fn((_request: unknown, nextSignal?: AbortSignal) => {
    signal = nextSignal;
    return new Promise<{ text: string; cost: null }>((_resolve, reject) => { rejectChat = reject; });
  });
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat }) });
  const input = { libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'hello', analysisThreadId: 'thread' };
  const task = await service.submitConversation(input);
  await vi.waitFor(() => expect(chat).toHaveBeenCalledOnce());
  expect(await service.repairTasks([task.id], { now: Date.now() + 16 * 60 * 1000 }, 'delete')).toMatchObject({ deletedTaskIds: [task.id] });
  expect(signal?.aborted).toBe(true);
  rejectChat(new Error('late failure'));
  await service.flush();
  expect(runtime.get(task.id)).toBeUndefined();
  expect(chat).toHaveBeenCalledOnce();
  expect((await service.submitConversation(input)).state).toBe('running');
});
