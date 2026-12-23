import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { defaultAgentBudgetLimits, type AgentRun } from '../../features/agent/run-model';
import type { TaskRecord } from '../../features/tasks/state';
import { useProjectActivity } from './use-project-activity';

const original = window.designhub;
afterEach(() => { window.designhub = original; vi.useRealTimers(); });
const run = (patch: Partial<AgentRun> = {}): AgentRun => ({ version: 1, id: 'run', libraryId: 'library', projectId: 'poster', goal: 'Create poster', state: 'running', planningComplete: false, revision: 0, steps: [], artifacts: [], approvals: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits }, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, createdAt: '2026-12-07T00:00:00Z', updatedAt: '2026-12-07T00:00:00Z', ...patch });
const task = (id: string, projectId: string, state: TaskRecord['state'] = 'running'): TaskRecord => ({ id, requestId: id, state, cancelRequested: false, attempt: 1, source: { kind: 'project', id: projectId } });

it('finds work across projects, counts a run with its child task once and excludes finished or foreign work', async () => {
  window.designhub = {
    listAgentRuns: async ({ projectId }) => projectId === 'poster' ? [run({ steps: [{ id: 'draw', tool: 'generate-image', state: 'running', params: {}, dependsOn: [], attempt: 1, taskIds: ['child'] }] }), run({ id: 'old', state: 'completed' }), run({ id: 'foreign', libraryId: 'other' })] : [],
    listTasks: async () => [task('child', 'poster'), task('queued', 'other', 'queued'), task('finished', 'idle', 'completed'), task('gone', 'deleted')],
  };
  const { result } = renderHook(() => useProjectActivity('library', ['poster', 'other', 'idle']));
  await waitFor(() => expect(result.current.activities.poster).toEqual({ state: 'running', count: 1 }));
  expect(result.current.activities.other).toEqual({ state: 'queued', count: 1 });
  expect(result.current.activities.idle).toBeUndefined();
  expect(result.current.activities.deleted).toBeUndefined();
});

it('updates unopened projects from events and prevents stale snapshots or events from reviving completed work', async () => {
  let receive!: (run: AgentRun) => void;
  let finish!: (runs: AgentRun[]) => void;
  const unsubscribe = vi.fn();
  window.designhub = { listAgentRuns: () => new Promise((resolve) => { finish = resolve; }), onAgentRunChanged: (listener) => { receive = listener; return unsubscribe; } };
  const view = renderHook(() => useProjectActivity('library', ['poster']));
  act(() => receive(run({ state: 'waiting-approval', updatedAt: '2026-12-07T00:00:02Z' })));
  expect(view.result.current.activities.poster?.state).toBe('waiting-approval');
  await act(async () => finish([run()]));
  expect(view.result.current.activities.poster?.state).toBe('waiting-approval');
  act(() => {
    receive(run({ state: 'completed', updatedAt: '2026-12-07T00:00:03Z' }));
    receive(run());
    receive(run({ libraryId: 'foreign', updatedAt: '2026-12-07T00:00:04Z' }));
  });
  expect(view.result.current.activities.poster).toBeUndefined();
  view.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
});

it('never shows previous library state or late responses after switching libraries', async () => {
  let finish!: (runs: AgentRun[]) => void;
  window.designhub = { listAgentRuns: ({ libraryId }) => libraryId === 'library' ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve([]) };
  const { result, rerender } = renderHook(({ libraryId }) => useProjectActivity(libraryId, ['poster']), { initialProps: { libraryId: 'library' } });
  rerender({ libraryId: 'next' });
  await act(async () => finish([run()]));
  expect(result.current.activities).toEqual({});
});

it('polls even when initially idle, clears completed activity and retains known state on read failure', async () => {
  vi.useFakeTimers();
  let values: TaskRecord[] | null = [];
  window.designhub = { listTasks: async () => values };
  const { result, unmount } = renderHook(() => useProjectActivity('library', ['poster']));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(result.current.activities).toEqual({});
  values = [task('new', 'poster')];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(result.current.activities.poster?.state).toBe('running');
  values = null;
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(result.current.loadFailed).toBe(true);
  expect(result.current.activities.poster?.state).toBe('running');
  values = [task('new', 'poster', 'completed')];
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(result.current.loadFailed).toBe(false);
  expect(result.current.activities.poster).toBeUndefined();
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it('refreshes activity for all projects with one summary request and still deduplicates child tasks', async () => {
  vi.useFakeTimers();
  const activity = {
    id: 'run', libraryId: 'library', projectId: 'poster', state: 'running' as const,
    updatedAt: '2026-12-07T00:00:00Z', revision: 0, childTaskIds: ['child'],
  };
  const listAgentRunActivity = vi.fn(async () => [activity]);
  const listAgentRuns = vi.fn(async () => []);
  window.designhub = {
    listAgentRunActivity, listAgentRuns,
    listTasks: async () => [task('child', 'poster'), task('queued', 'other', 'queued')],
  };
  const { result } = renderHook(() => useProjectActivity('library', ['poster', 'other', 'idle']));
  await act(async () => {});
  expect(result.current).toMatchObject({
    activities: { poster: { state: 'running', count: 1 }, other: { state: 'queued', count: 1 } },
    loadFailed: false,
  });
  expect(listAgentRunActivity).toHaveBeenCalledExactlyOnceWith('library');
  await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
  expect(listAgentRunActivity).toHaveBeenCalledTimes(2);
  expect(listAgentRuns).not.toHaveBeenCalled();
});

it('does not retry unsupported historical project schemas while continuing to refresh supported projects', async () => {
  vi.useFakeTimers();
  const reads: string[] = [];
  window.designhub = { listAgentRuns: async ({ projectId }) => {
    reads.push(projectId);
    if (projectId === 'legacy') throw new Error("Error invoking remote method: DOCUMENT_SCHEMA_REMOVED");
    return [run()];
  } };
  const view = renderHook(() => useProjectActivity('library', ['legacy', 'poster']));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(view.result.current.activities.poster?.state).toBe('running');
  expect(view.result.current.loadFailed).toBe(false);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(reads.filter((id) => id === 'legacy')).toHaveLength(1);
  expect(reads.filter((id) => id === 'poster')).toHaveLength(3);
  view.unmount();
});
