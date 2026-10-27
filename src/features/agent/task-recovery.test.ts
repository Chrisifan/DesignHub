import { expect, it, vi } from 'vitest';

import { createTaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';
import { createTaskRecovery } from './task-recovery';

it('releases requested stale tasks, flushes persistence, and never retries them', async () => {
  const persisted: (readonly TaskRecord[])[] = [];
  const runtime = createTaskRuntime({ persist: async (tasks) => { persisted.push(structuredClone(tasks)); } });
  runtime.start({ id: 'stale', requestId: 'request-1', createdAt: '2026-10-27T11:00:00.000Z', updatedAt: '2026-10-27T11:00:00.000Z' });
  const executeRetry = vi.fn(async () => undefined);
  const recovery = createTaskRecovery({ runtime, executeRetry });

  const result = await recovery.repairStale(['stale', 'missing'], { now: Date.parse('2026-10-27T11:16:00.000Z') });

  expect(result).toMatchObject({ repairedTaskIds: ['stale'], skippedTaskIds: ['missing'] });
  expect(persisted.at(-1)?.find((task) => task.id === 'stale')?.state).toBe('unknown');
  expect(executeRetry).not.toHaveBeenCalled();
});

it('skips already repaired tasks and tasks completed since the scan', async () => {
  const runtime = createTaskRuntime();
  runtime.start({ id: 'done', requestId: 'r', createdAt: '2026-10-27T11:00:00Z' });
  await runtime.complete('done');
  runtime.start({ id: 'unknown', requestId: 'r', createdAt: '2026-10-27T11:00:00Z' });
  runtime.markUnknown('unknown', 'RESULT_UNKNOWN_AFTER_TIMEOUT');
  const result = await createTaskRecovery({ runtime }).repairStale(['done', 'unknown'], { now: Date.parse('2026-10-27T11:16:00Z') });
  expect(result).toEqual({ repairedTaskIds: [], skippedTaskIds: ['done', 'unknown'] });
});
