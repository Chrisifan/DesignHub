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
      { taskId: 'queued', kind: 'stale-active', state: 'queued', errorCode: undefined, repairable: true },
      { taskId: 'running', kind: 'stale-active', state: 'running', errorCode: undefined, repairable: true },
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

  it('reports failed task error codes as informational findings', () => {
    expect(inspectTaskHealth([task({ state: 'failed', errorCode: 'TASK_SUBMISSION_FAILED', requestText: 'private prompt' })], { now: Date.parse('2026-10-27T11:16:00.000Z') })).toEqual([
      { taskId: 'task-1', kind: 'failed', state: 'failed', errorCode: 'TASK_SUBMISSION_FAILED', repairable: false },
    ]);
  });

  it('ignores terminal tasks without a diagnostic failure', () => {
    expect(inspectTaskHealth([task({ state: 'completed' }), task({ state: 'cancelled' }), task({ state: 'unknown' })], { now: Date.parse('2026-10-27T11:16:00.000Z') })).toEqual([]);
  });
});
