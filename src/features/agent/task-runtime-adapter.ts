import type { TaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';

export type RemoteTaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'unknown';

export type RemoteCancelResult =
  | { status: 'cancelled'; remoteRequestId: string }
  | { status: 'unsupported' }
  | { status: 'failed'; remoteRequestId?: string };

export type RemoteEffectiveCapabilities = { cancellation: boolean; statusQuery: boolean; resultRetrieval: boolean; idempotency: boolean };
export type RemoteRetrieveResult =
  | { status: 'retrieved'; remoteRequestId: string; result: NonNullable<TaskRecord['result']> }
  | { status: 'unsupported' }
  | { status: 'failed'; remoteRequestId: string };

export type TaskRuntimeAdapter = {
  abort: (taskId: string) => boolean;
  cancel: (taskId: string) => ReturnType<TaskRuntime['cancel']>;
  cancelRemote: (task: TaskRecord) => Promise<RemoteCancelResult>;
  queryRemote: (task: TaskRecord) => Promise<RemoteTaskStatus>;
  effectiveCapabilities: (task: TaskRecord) => RemoteEffectiveCapabilities;
  retrieveRemote: (task: TaskRecord) => Promise<RemoteRetrieveResult>;
  idempotencyKey: (task: TaskRecord) => Promise<string | undefined>;
};

export type TaskRuntimeAdapterOptions = {
  runtime: TaskRuntime;
  controllers?: Map<string, AbortController>;
  generationControllers?: Map<string, Map<string, AbortController>>;
  cancelRemote?: (task: TaskRecord) => Promise<void>;
  queryRemote?: (task: TaskRecord) => Promise<RemoteTaskStatus>;
  /** A real provider-specific result retrieval implementation; absent means unsupported. */
  retrieveRemote?: (task: TaskRecord) => Promise<NonNullable<TaskRecord['result']>>;
  /** Supplied only by a provider implementation that actually sends stable idempotency keys. */
  idempotencyKey?: (task: TaskRecord) => Promise<string | undefined>;
};

/** Bridges local task state with provider cancellation/query capabilities. */
export const createTaskRuntimeAdapter = (options: TaskRuntimeAdapterOptions): TaskRuntimeAdapter => {
  const remoteIdentity = (task: TaskRecord): boolean => typeof task.remoteRequestId === 'string' && task.remoteRequestId.trim().length > 0 && task.remoteRequestId.length <= 1000 && !/[\u0000-\u001f]/u.test(task.remoteRequestId);
  const effectiveCapabilities = (task: TaskRecord): RemoteEffectiveCapabilities => ({
    cancellation: remoteIdentity(task) && task.remoteSupportsCancellation === true && Boolean(options.cancelRemote),
    statusQuery: remoteIdentity(task) && task.remoteSupportsStatusQuery === true && Boolean(options.queryRemote),
    resultRetrieval: remoteIdentity(task) && Boolean(options.retrieveRemote),
    idempotency: Boolean(options.idempotencyKey),
  });
  const abort = (taskId: string): boolean => {
    let aborted = false;
    const controller = options.controllers?.get(taskId);
    if (controller) {
      controller.abort();
      aborted = true;
    }
    const generation = options.generationControllers?.get(taskId);
    generation?.forEach((entry) => {
      entry.abort();
      aborted = true;
    });
    return aborted;
  };

  const cancel = (taskId: string): ReturnType<TaskRuntime['cancel']> => {
    abort(taskId);
    return options.runtime.cancel(taskId);
  };

  const cancelRemote = async (task: TaskRecord): Promise<RemoteCancelResult> => {
    if (!effectiveCapabilities(task).cancellation) return { status: 'unsupported' };
    try {
      await options.cancelRemote!(structuredClone(task));
      return { status: 'cancelled', remoteRequestId: task.remoteRequestId! };
    } catch {
      return { status: 'failed', remoteRequestId: task.remoteRequestId };
    }
  };

  const queryRemote = async (task: TaskRecord): Promise<RemoteTaskStatus> => {
    if (!effectiveCapabilities(task).statusQuery) return 'unknown';
    try {
      const status = await options.queryRemote!(structuredClone(task));
      return ['queued', 'running', 'completed', 'failed', 'cancelled', 'unknown'].includes(status) ? status : 'unknown';
    } catch {
      return 'unknown';
    }
  };

  const retrieveRemote = async (task: TaskRecord): Promise<RemoteRetrieveResult> => {
    if (!effectiveCapabilities(task).resultRetrieval) return { status: 'unsupported' };
    try {
      const result = await options.retrieveRemote!(structuredClone(task));
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('REMOTE_RESULT_INVALID');
      return { status: 'retrieved', remoteRequestId: task.remoteRequestId!, result: structuredClone(result) };
    } catch { return { status: 'failed', remoteRequestId: task.remoteRequestId! }; }
  };
  const idempotencyKey = async (task: TaskRecord): Promise<string | undefined> => {
    if (!options.idempotencyKey) return undefined;
    try {
      const key = await options.idempotencyKey(structuredClone(task));
      return typeof key === 'string' && /^[A-Za-z0-9._:-]{1,200}$/u.test(key) ? key : undefined;
    } catch { return undefined; }
  };

  return { abort, cancel, cancelRemote, queryRemote, effectiveCapabilities, retrieveRemote, idempotencyKey };
};
