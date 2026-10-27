import { describe, expect, it } from 'vitest';

import { inspectTaskHealth } from './health';
import type { TaskRecord } from './state';

const task = (overrides: Partial<TaskRecord>): TaskRecord => ({
  id: 'task-1', requestId: 'request-1', state: 'running', cancelRequested: false, attempt: 1,
  createdAt: '2026-10-27T11:00:00.000Z', updatedAt: '2026-10-27T11:00:00.000Z', ...overrides,
});

describe('inspectTaskHealth', () => {
  it('flags stale queued and running tasks without exposing request content', () => {
    const findings = inspectTaskHealth([
      task({ id: 'queued', state: 'queued', requestText: 'private prompt' }),
      task({ id: 'running', state: 'running' }),
    ], { now: Date.parse('2026-10-27T11:16:00.000Z') });

    expect(findings).toEqual([
      { taskId: 'queued', kind: 'stale-active', state: 'queued', errorCode: undefined, repairable: true, deletable: true },
      { taskId: 'running', kind: 'stale-active', state: 'running', errorCode: undefined, repairable: true, deletable: true },
    ]);
    expect(JSON.stringify(findings)).not.toContain('private prompt');
  });

  it('does not flag an active task at the stale threshold boundary', () => {
    expect(inspectTaskHealth([task({})], { now: Date.parse('2026-10-27T11:15:00.000Z') })).toEqual([]);
  });

  it('falls back to creation time when updatedAt is unavailable', () => {
    expect(inspectTaskHealth([task({ updatedAt: undefined })], { now: Date.parse('2026-10-27T11:16:00.000Z') })[0]).toMatchObject({ taskId: 'task-1', repairable: true });
    expect(inspectTaskHealth([task({ updatedAt: 'invalid-date' })], { now: Date.parse('2026-10-27T11:16:00.000Z') })[0]).toMatchObject({ taskId: 'task-1', repairable: true });
  });

  it('does not report ordinary failed task records for repair', () => {
    expect(inspectTaskHealth([task({ state: 'failed', errorCode: 'TASK_SUBMISSION_FAILED', requestText: 'private prompt' })], { now: Date.parse('2026-10-27T11:16:00.000Z') })).toEqual([]);
  });

  it('makes interrupted active records deletable after startup recovery has marked them unknown', () => {
    expect(inspectTaskHealth([task({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_RESTART' })])).toMatchObject([
      { kind: 'recovered-active', state: 'unknown', repairable: true, deletable: true },
    ]);
  });

  it('reports persisted active records on the initial scan before startup recovery runs', () => {
    expect(inspectTaskHealth([task({ updatedAt: '2026-10-27T11:15:59.000Z' })], { includeActiveAsRecovered: true })).toMatchObject([
      { kind: 'recovered-active', state: 'running', repairable: true, deletable: true },
    ]);
  });

  it('does not report a task again after correcting its state', () => {
    expect(inspectTaskHealth([
      task({ state: 'unknown', errorCode: 'RESULT_UNKNOWN_AFTER_TIMEOUT' }),
      task({ state: 'unknown', errorCode: 'TASK_STATE_REPAIRED' }),
    ])).toEqual([]);
  });

  it('flags active tasks with invalid timestamps and inconsistent generation slots', () => {
    expect(inspectTaskHealth([
      task({ id: 'invalid-time', updatedAt: 'invalid', createdAt: undefined }),
      task({ id: 'settled-slots', generationSlots: [{ id: 'primary', direction: 'primary', state: 'completed', attempt: 1 }] }),
      task({ id: 'active-slots-on-failed-task', state: 'failed', generationSlots: [{ id: 'primary', direction: 'primary', state: 'running', attempt: 1 }] }),
    ])).toMatchObject([
      { taskId: 'invalid-time', kind: 'invalid-active-time', repairable: true, deletable: true },
      { taskId: 'settled-slots', kind: 'inconsistent-state', repairable: true, deletable: true },
      { taskId: 'active-slots-on-failed-task', kind: 'inconsistent-state', repairable: true, deletable: true },
    ]);
  });

  it('ignores terminal tasks without a diagnostic failure', () => {
    expect(inspectTaskHealth([task({ state: 'completed' }), task({ state: 'cancelled' }), task({ state: 'unknown' })], { now: Date.parse('2026-10-27T11:16:00.000Z') })).toEqual([]);
  });
});
