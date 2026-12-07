import { expect, it, vi } from 'vitest';
import { createTaskRuntime } from '../tasks/runtime';
import { createTaskRuntimeAdapter } from './task-runtime-adapter';

const task = { id: 'task', requestId: 'request', state: 'running' as const, attempt: 1, cancelRequested: false, remoteRequestId: 'remote-1', remoteSupportsCancellation: true, remoteSupportsStatusQuery: true };

it('does not advertise boolean-only remote capabilities or invent remote results', async () => {
  const adapter = createTaskRuntimeAdapter({ runtime: createTaskRuntime() });
  expect(adapter.effectiveCapabilities(task)).toEqual({ cancellation: false, statusQuery: false, resultRetrieval: false, idempotency: false });
  expect(await adapter.cancelRemote(task)).toEqual({ status: 'unsupported' });
  expect(await adapter.queryRemote(task)).toBe('unknown');
  expect(await adapter.retrieveRemote(task)).toEqual({ status: 'unsupported' });
  expect(await adapter.idempotencyKey(task)).toBeUndefined();
});

it('queries, cancels and retrieves only with a request identity and real callbacks', async () => {
  const adapter = createTaskRuntimeAdapter({ runtime: createTaskRuntime(), cancelRemote: async () => undefined, queryRemote: async () => 'completed', retrieveRemote: async () => ({ assetIds: ['output'] }), idempotencyKey: async (entry) => `stable-${entry.requestId}` });
  expect(adapter.effectiveCapabilities(task)).toEqual({ cancellation: true, statusQuery: true, resultRetrieval: true, idempotency: true });
  expect(await adapter.queryRemote(task)).toBe('completed');
  expect(await adapter.cancelRemote(task)).toEqual({ status: 'cancelled', remoteRequestId: 'remote-1' });
  expect(await adapter.retrieveRemote(task)).toEqual({ status: 'retrieved', remoteRequestId: 'remote-1', result: { assetIds: ['output'] } });
  expect(await adapter.idempotencyKey(task)).toBe('stable-request');
  expect(adapter.effectiveCapabilities({ ...task, remoteRequestId: undefined })).toEqual({ cancellation: false, statusQuery: false, resultRetrieval: false, idempotency: true });
});

it('contains protocol failures and invalid status or idempotency responses', async () => {
  const adapter = createTaskRuntimeAdapter({ runtime: createTaskRuntime(), cancelRemote: async () => { throw new Error('service private-key'); }, queryRemote: async () => 'invalid' as 'completed', retrieveRemote: async () => { throw new Error('private-key'); }, idempotencyKey: async () => '' });
  expect(await adapter.cancelRemote(task)).toEqual({ status: 'failed', remoteRequestId: 'remote-1' });
  expect(await adapter.queryRemote(task)).toBe('unknown');
  expect(await adapter.retrieveRemote(task)).toEqual({ status: 'failed', remoteRequestId: 'remote-1' });
  expect(await adapter.idempotencyKey(task)).toBeUndefined();
});

it('honors explicit negative task capabilities and never calls absent metadata requests', async () => {
  const cancelRemote = vi.fn(); const queryRemote = vi.fn(); const retrieveRemote = vi.fn();
  const adapter = createTaskRuntimeAdapter({ runtime: createTaskRuntime(), cancelRemote, queryRemote, retrieveRemote });
  const unsupported = { ...task, remoteSupportsCancellation: false, remoteSupportsStatusQuery: false };
  expect(await adapter.cancelRemote(unsupported)).toEqual({ status: 'unsupported' });
  expect(await adapter.queryRemote(unsupported)).toBe('unknown');
  expect(await adapter.retrieveRemote({ ...task, remoteRequestId: undefined })).toEqual({ status: 'unsupported' });
  expect(cancelRemote).not.toHaveBeenCalled(); expect(queryRemote).not.toHaveBeenCalled(); expect(retrieveRemote).not.toHaveBeenCalled();
});

it('keeps local cancellation separate from remote cancellation', () => {
  const runtime = createTaskRuntime(); runtime.start({ id: 'task', requestId: 'request' });
  const controller = new AbortController();
  const adapter = createTaskRuntimeAdapter({ runtime, controllers: new Map([['task', controller]]) });
  expect(adapter.cancel('task')?.cancelRequested).toBe(true);
  expect(controller.signal.aborted).toBe(true);
  expect(runtime.get('task')?.state).toBe('running');
});
