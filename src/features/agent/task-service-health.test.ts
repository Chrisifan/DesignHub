import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createAgentTaskService } from './task-service';
import type { GeneratedImage } from '../providers/adapter';

it('inspects without mutation and repairs selected tasks without waiting for hung requests', async () => {
  const runtime = createTaskRuntime();
  const service = createAgentTaskService({ runtime, resolveAdapter: async () => ({ chat: () => new Promise(() => undefined) }) });
  const task = await service.submitConversation({ libraryId: 'library', projectId: 'project', connectionId: 'provider', message: 'private prompt', analysisThreadId: 'thread' });
  const now = Date.now() + 16 * 60 * 1000;
  expect((await service.repairTasks(undefined, { now })).findings).toMatchObject([{ taskId: task.id, repairable: true }]);
  expect(runtime.get(task.id)?.state).toBe('running');
  const report = await service.repairTasks([task.id, 'missing'], { now });
  expect(report).toEqual({ findings: [], repairedTaskIds: [task.id], skippedTaskIds: ['missing'] });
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
  const task = runtime.list()[0]!;
  expect(await service.repairTasks([task.id], { now: Date.parse(task.createdAt!) + 16 * 60 * 1000 })).toMatchObject({ repairedTaskIds: [task.id] });
  resolveImage({ images: [{ base64: 'aW1hZ2U=', mimeType: 'image/png' }], cost: null });

  await submission;
  await service.flush();
  expect(persistGeneratedImages).not.toHaveBeenCalled();
  expect(runtime.get(task.id)?.state).toBe('unknown');
});
