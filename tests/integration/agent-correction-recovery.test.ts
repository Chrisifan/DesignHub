// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../../src/features/tasks/runtime';
import { createAgentTaskService } from '../../src/features/agent/task-service';

it('reserves a stable child task identity and rejects a repeated image submission', async () => {
  const generateImage = vi.fn(async () => ({ images: [{ base64: 'b3JpZ2luYWw=', mimeType: 'image/png' }], cost: null }));
  const service = createAgentTaskService({ runtime: createTaskRuntime(), resolveAdapter: async () => ({ chat: vi.fn(), generateImage }), persistGeneratedImages: async () => ['output'] });
  const input = { requestId: 'agent-child-stable', projectId: 'project', connectionId: 'images', prompt: 'blue poster' };
  const child = await service.submitImageGeneration(input);
  await service.flush();
  expect(child.id).toBe(input.requestId);
  await expect(service.submitImageGeneration(input)).rejects.toThrow('TASK_REQUEST_EXISTS');
  expect(generateImage).toHaveBeenCalledTimes(1);
});
