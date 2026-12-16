import type { TaskRuntime } from '../tasks/runtime';
import type { TaskRecord, ImageOperationId, ImageOperation } from '../tasks/state';
import { isImageOperation } from '../tasks/state';
import type { ImageResponse } from '../providers/adapter';
import type { ProviderImageCapability } from '../providers/config';
import { validImageRemoteId, type ResolveImageOperations } from '../providers/image-capabilities';
import { runImageRequest, waitForProviderRetry, withDeadline } from './execution-policy';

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
  requestImage: (input: ImageDispatch) => Promise<ImageResponse>;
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
  pending?: Set<Promise<unknown>>;
  timeoutMs?: number;
  pollDelayMs?: number;
  controllers?: Map<string, AbortController>;
  generationControllers?: Map<string, Map<string, AbortController>>;
  cancelRemote?: (task: TaskRecord) => Promise<void>;
  queryRemote?: (task: TaskRecord) => Promise<RemoteTaskStatus>;
  /** A real provider-specific result retrieval implementation; absent means unsupported. */
  retrieveRemote?: (task: TaskRecord) => Promise<NonNullable<TaskRecord['result']>>;
  /** Supplied only by a provider implementation that actually sends stable idempotency keys. */
  idempotencyKey?: (task: TaskRecord) => Promise<string | undefined>;
};

type ImageDispatch = {
  taskId: string;
  operationId?: ImageOperationId;
  capability: ProviderImageCapability;
  model?: string;
  signal: AbortSignal;
  resolve?: ResolveImageOperations;
  send: (metadata: { idempotencyKey?: string }) => Promise<ImageResponse>;
  correction?: boolean;
};

const unknownResult = () => new Error('PROVIDER_RESULT_UNKNOWN');

/** Persist the key before a paid POST and the provider identity before any wait.
 * A recovered identity permits only reads, even if configuration has changed.
 */
const requestImage = async (options: TaskRuntimeAdapterOptions, input: ImageDispatch): Promise<ImageResponse> => {
  const { runtime } = options;
  const { taskId, operationId = 'image', capability, model, signal, resolve, send, correction } = input;
  const task = runtime.get(taskId);
  if (!task) throw new Error('TASK_NOT_FOUND');
  const previous = correction ? undefined : task.imageOperations?.[operationId];
  const boundId = operationId === 'image' ? task.remoteRequestId : task.generationSlots?.find((slot) => slot.id === operationId)?.remoteRequestId;
  if (previous && (!isImageOperation(previous) || previous.queryId && previous.queryId !== boundId)) throw unknownResult();
  signal.throwIfAborted();
  const remote = resolve ? await withDeadline(signal, options.timeoutMs ?? 120_000, 'PROVIDER_STAGE_TIMEOUT', () => resolve(capability, model)) : undefined;
  if (previous && (previous.scope !== remote?.scope || previous.queryId && !remote?.retrieve || previous.idempotencyKey && !remote?.idempotency && !previous.queryId)) throw unknownResult();
  const idempotencyKey = remote?.idempotency ? previous?.idempotencyKey ?? crypto.randomUUID() : undefined;
  let operation: ImageOperation | undefined = previous;
  const save = async (op: ImageOperation | undefined, id?: string): Promise<void> => {
    signal.throwIfAborted();
    const latest = runtime.get(taskId);
    if (!latest || latest.cancelRequested || latest.state !== 'running') throw unknownResult();
    if (op && !isImageOperation(op)) throw new Error('REMOTE_METADATA_INVALID');
    const imageOperations = { ...latest.imageOperations };
    if (op) imageOperations[operationId] = op;
    else delete imageOperations[operationId];
    runtime.updatePreparation(taskId, {
      imageOperations,
      ...(operationId === 'image' ? {
        remoteRequestId: id, remoteSupportsStatusQuery: Boolean(op?.queryId), remoteSupportsCancellation: Boolean(op?.cancellable),
      } : {}),
    });
    if (operationId !== 'image') runtime.updateGenerationSlot(taskId, operationId, { remoteRequestId: id });
    await runtime.flush();
    signal.throwIfAborted();
  };
  if (!previous && idempotencyKey && remote) {
    operation = { scope: remote.scope, idempotencyKey };
    await save(operation);
  }
  const cancel = () => {
    const id = operation?.queryId;
    if (!operation?.cancellable || !id || !remote?.cancel || !runtime.get(taskId)?.cancelRequested) return;
    // The local request is already aborted. Give the separate provider acknowledgement a bounded wait.
    const cancellation = withDeadline(undefined, Math.min(5_000, options.timeoutMs ?? 5_000), 'REMOTE_CANCEL_TIMEOUT', (child) => remote.cancel!(id, child))
      .catch(() => undefined);
    options.pending?.add(cancellation);
    void cancellation.finally(() => options.pending?.delete(cancellation));
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    let result: ImageResponse | undefined;
    if (!operation?.queryId) {
      signal.throwIfAborted();
      result = await send(idempotencyKey ? { idempotencyKey } : {});
      signal.throwIfAborted();
      const id = validImageRemoteId(result.remoteRequestId) ? result.remoteRequestId : undefined;
      if (id && remote?.retrieve && result.supportsStatusQuery === true) {
        operation = {
          scope: remote.scope, queryId: id, ...(idempotencyKey ? { idempotencyKey } : {}),
          ...(remote.cancel && result.supportsRemoteCancellation === true ? { cancellable: true } : {}),
        };
      }
      if (id) await save(operation, id);
    }
    if (!result || result.remoteStatus === 'running' || result.remoteStatus === 'queued') {
      const id = operation?.queryId;
      if (!id || !remote?.retrieve) throw unknownResult();
      const retrieve = remote.retrieve;
      const initialDelay = Boolean(result);
      try {
        result = await withDeadline<ImageResponse>(signal, options.timeoutMs ?? 10 * 60_000, 'PROVIDER_RESULT_UNKNOWN', async (child) => {
          for (let poll = 0; poll < 120; poll++) {
            if (poll > 0 || initialDelay) await waitForProviderRetry(child, options.pollDelayMs ?? 2_000);
            const response: ImageResponse = await runImageRequest(child, () => retrieve(id, child));
            if (response.remoteRequestId !== id) throw unknownResult();
            if (response.remoteStatus !== 'queued' && response.remoteStatus !== 'running') return response;
          }
          throw unknownResult();
        });
      } catch {
        signal.throwIfAborted();
        throw unknownResult();
      }
    }
    if (result.remoteStatus === 'failed' || result.remoteStatus === 'cancelled') {
      await save(undefined, result.remoteRequestId);
      throw new Error(result.remoteStatus === 'failed' ? 'REMOTE_IMAGE_FAILED' : 'REMOTE_IMAGE_CANCELLED');
    }
    if (operation?.queryId && !result.images?.length) throw unknownResult();
    if (operation?.cancellable) await save({ ...operation, cancellable: false }, operation.queryId);
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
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

  return { abort, cancel, cancelRemote, queryRemote, effectiveCapabilities, retrieveRemote, idempotencyKey, requestImage: (input) => requestImage(options, input) };
};
