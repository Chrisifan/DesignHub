// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../../src/features/tasks/runtime';
import { createAgentTaskService } from '../../src/features/agent/task-service';

const fixture = (failWrite: number) => {
  const saved = new Map<string, unknown>();
  let writes = 0;
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }], cost: null }));
  const editImage = vi.fn(async () => ({ images: [{ base64: 'Y29ycmVjdGVk', mimeType: 'image/png' }], cost: null }));
  const plan = { action: 'generate', contextMode: 'new', outputCount: 1, outputs: [{ brief: 'blue poster' }], brief: 'blue poster', summary: 'draw blue', checks: ['blue'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] };
  const chat = async () => ({ text: JSON.stringify(plan), cost: null });
  const persistGeneratedImages = vi.fn(async () => ['output']);
  const service = createAgentTaskService({
    runtime: createTaskRuntime(),
    saveCheckpoint: async (id, value) => { if (++writes === failWrite) throw new Error('CHECKPOINT_WRITE_FAILED'); saved.set(id, structuredClone(value)); },
    loadCheckpoint: async (id) => { if (!saved.has(id)) throw new Error('TASK_CHECKPOINT_MISSING'); return saved.get(id); },
    resolveAdapter: async () => ({ chat, generateImage, editImage }),
    resolveDrawingReasoner: async () => ({ chat, analyzeVision: async () => ({ text: JSON.stringify({ verdict: 'needs-review', summary: 'wrong color', issues: ['wrong color'] }), cost: null }) }),
    generatedImageForReview: async (image) => ({ base64: image.base64!, mimeType: 'image/png' }),
    resolveDesignContext: async () => ({ version: 1, libraryId: 'library', projectId: 'project', brief: '', canvas: { width: 100, height: 100, currentImageAssetIds: [] }, attachmentAssetIds: [], userMessage: 'blue poster', baseRevisionId: null }),
    persistGeneratedImages,
  });
  return { service, generateImage, editImage, persistGeneratedImages };
};

it('persists a correction dispatch before charging and never repeats it after checkpoint failure', async () => {
  const f = fixture(4);
  const task = await f.service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: 'blue poster' });
  await f.service.flush();
  expect(f.service.getTask(task.id)?.generationSlots?.[0]).toMatchObject({ state: 'failed', checkpoint: { correctionAttempted: true } });
  await f.service.retryDesignGenerationSlot({ libraryId: 'library', taskId: task.id, slotId: 'primary' });
  await f.service.flush();
  expect(f.generateImage).toHaveBeenCalledTimes(1);
  expect(f.editImage).toHaveBeenCalledTimes(1);
  expect(f.persistGeneratedImages).toHaveBeenLastCalledWith(expect.objectContaining({ images: [expect.objectContaining({ base64: 'Y29ycmVjdGVk' })] }), expect.any(AbortSignal));
});

it('preserves the original without repeating correction when correction output cannot be saved', async () => {
  const f = fixture(3);
  const task = await f.service.submitDrawingTurn({ libraryId: 'library', projectId: 'project', connectionId: 'images', message: 'blue poster' });
  await f.service.flush();
  expect(f.editImage).toHaveBeenCalledTimes(1);
  expect(f.service.getTask(task.id)?.generationSlots?.[0]?.checkpoint?.correctionAttempted).toBe(true);
  expect(f.persistGeneratedImages).toHaveBeenLastCalledWith(expect.objectContaining({ images: [expect.objectContaining({ base64: 'b3JpZ2luYWw=' })] }), expect.any(AbortSignal));
});

it('reserves a stable child task identity and rejects a repeated image submission', async () => {
  const f = fixture(0);
  const input = { requestId: 'agent-child-stable', projectId: 'project', connectionId: 'images', prompt: 'blue poster' };
  const child = await f.service.submitImageGeneration(input);
  await f.service.flush();
  expect(child.id).toBe(input.requestId);
  await expect(f.service.submitImageGeneration(input)).rejects.toThrow('TASK_REQUEST_EXISTS');
  expect(f.generateImage).toHaveBeenCalledTimes(1);
});
