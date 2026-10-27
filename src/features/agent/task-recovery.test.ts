import { expect, it, vi } from 'vitest';

import { createTaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';
import { createTaskRecovery } from './task-recovery';

it('repairs requested abnormal tasks, flushes persistence, and never retries them', async () => {
  const persisted: (readonly TaskRecord[])[] = [];
  const runtime = createTaskRuntime({ persist: async (tasks) => { persisted.push(structuredClone(tasks)); } });
  runtime.start({ id: 'stale', requestId: 'request-1', createdAt: '2026-10-27T11:00:00.000Z', updatedAt: '2026-10-27T11:00:00.000Z' });
  const executeRetry = vi.fn(async () => undefined);
  const recovery = createTaskRecovery({ runtime, executeRetry });

  const result = await recovery.repairAbnormal(['stale', 'missing'], { now: Date.parse('2026-10-27T11:16:00.000Z') });

  expect(result).toMatchObject({ repairedTaskIds: ['stale'], deletedTaskIds: [], skippedTaskIds: ['missing'] });
  expect(persisted.at(-1)?.find((task) => task.id === 'stale')?.state).toBe('unknown');
  expect(executeRetry).not.toHaveBeenCalled();
});
it('skips already repaired tasks and tasks completed since the scan', async () => {
  const runtime = createTaskRuntime();
  runtime.start({ id: 'done', requestId: 'r', createdAt: '2026-10-27T11:00:00Z' });
  await runtime.complete('done');
  runtime.start({ id: 'unknown', requestId: 'r', createdAt: '2026-10-27T11:00:00Z' });
  runtime.markUnknown('unknown', 'RESULT_UNKNOWN_AFTER_TIMEOUT');
  const result = await createTaskRecovery({ runtime }).repairAbnormal(['done', 'unknown'], { now: Date.parse('2026-10-27T11:16:00Z') });
  expect(result).toEqual({ repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: ['done', 'unknown'] });
});

it('deletes requested task records without invoking retry', async () => {
  const runtime = createTaskRuntime();
  runtime.start({ id: 'failed', requestId: 'r', createdAt: 'invalid' });
  const executeRetry = vi.fn();
  const result = await createTaskRecovery({ runtime, executeRetry }).repairAbnormal(['failed'], undefined, 'delete');
  expect(result).toEqual({ repairedTaskIds: [], deletedTaskIds: ['failed'], skippedTaskIds: [] });
  expect(runtime.get('failed')).toBeUndefined();
  expect(executeRetry).not.toHaveBeenCalled();
});

it('corrects selected interrupted records after lazy startup recovery', async () => {
  const runtime = createTaskRuntime({ initialTasks: [{
    id: 'interrupted', requestId: 'r', state: 'running', attempt: 1, cancelRequested: false,
    createdAt: '2026-10-27T11:00:00.000Z',
  }] });
  const executeRetry = vi.fn();
  const result = await createTaskRecovery({ runtime, executeRetry }).repairAbnormal(['interrupted']);
  expect(result).toEqual({ repairedTaskIds: ['interrupted'], deletedTaskIds: [], skippedTaskIds: [] });
  expect(runtime.get('interrupted')).toMatchObject({ state: 'unknown', errorCode: 'TASK_STATE_REPAIRED' });
  expect(executeRetry).not.toHaveBeenCalled();
});
