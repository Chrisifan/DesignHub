import { expect, it } from 'vitest';

import { createTaskRuntime } from './runtime';
import { createDesignGenerationSlots, type TaskRecord } from './state';

const activeTask = (state: 'queued' | 'running'): TaskRecord => ({
  id: 'stale-task', requestId: 'request-1', state, cancelRequested: false, attempt: 1,
  createdAt: '2026-10-27T11:00:00.000Z', updatedAt: '2026-10-27T11:00:00.000Z',
});

it('marks only still-stale active tasks unknown and persists the timeout state', async () => {
  const saved: (readonly TaskRecord[])[] = [];
  const runtime = createTaskRuntime({ persist: async (tasks) => { saved.push(structuredClone(tasks)); } });
  runtime.start(activeTask('running'));
  runtime.start({ ...activeTask('running'), id: 'recent-task', updatedAt: '2026-10-27T11:14:30.000Z' });
  runtime.start({ ...activeTask('running'), id: 'failed-task' });
  await runtime.fail('failed-task', 'PROVIDER_REQUEST_FAILED');

  expect(runtime.markStaleUnknown('stale-task', { now: Date.parse('2026-10-27T11:16:00.000Z') })).toMatchObject({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' });
  expect(runtime.markStaleUnknown('recent-task', { now: Date.parse('2026-10-27T11:16:00.000Z') })?.state).toBe('running');
  expect(runtime.markStaleUnknown('failed-task', { now: Date.parse('2026-10-27T11:16:00.000Z') })?.state).toBe('failed');
  await runtime.flush();

  expect(saved.at(-1)?.find((task) => task.id === 'stale-task')?.errorCode).toBe('RESULT_UNKNOWN_AFTER_TIMEOUT');
});

it('marks pending generation slots failed when a stale batch is released', () => {
  const runtime = createTaskRuntime();
  runtime.start({ ...activeTask('running'), generationSlots: createDesignGenerationSlots(1) });

  expect(runtime.markStaleUnknown('stale-task', { now: Date.parse('2026-10-27T11:16:00.000Z') })?.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' });
});

it('does not allow a late generation result to resurrect an unknown task', () => {
  const runtime = createTaskRuntime();
  runtime.start({ ...activeTask('running'), generationSlots: createDesignGenerationSlots(1) });
  runtime.markStaleUnknown('stale-task', { now: Date.parse('2026-10-27T11:16:00.000Z') });

  expect(runtime.updateGenerationSlot('stale-task', 'primary', { state: 'completed', assetId: 'late-result' })).toMatchObject({ state: 'unknown' });
  expect(runtime.get('stale-task')?.generationSlots?.[0]).toMatchObject({ state: 'failed', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' });
});

it('keeps unknown batches unknown when late execution settles', async () => {
  const runtime = createTaskRuntime();
  runtime.start({ ...activeTask('running'), generationSlots: createDesignGenerationSlots(1) });
  runtime.markUnknown('stale-task', 'RESULT_UNKNOWN_AFTER_TIMEOUT');
  expect(await runtime.settleGenerationBatch('stale-task')).toMatchObject({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' });
});

it('allows subsequent saves after a rejected persistence operation', async () => {
  let unavailable = true;
  let saved: readonly TaskRecord[] = [];
  const runtime = createTaskRuntime({ persist: async (tasks) => {
    if (unavailable) throw new Error('DISK_FULL');
    saved = tasks;
  } });
  runtime.start(activeTask('running'));
  await expect(runtime.flush()).rejects.toThrow('DISK_FULL');
  unavailable = false;
  runtime.markUnknown('stale-task', 'RESULT_UNKNOWN_AFTER_TIMEOUT');
  await runtime.flush();
  expect(saved[0]).toMatchObject({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' });
});
