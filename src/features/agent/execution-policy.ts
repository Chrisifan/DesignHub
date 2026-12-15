import { diagnosticError } from './diagnostics';
import { abortable } from '../tasks/cancellation';

/** A child deadline aborts the request, without cancelling its owning task. */
export const withDeadline = async <T>(parent: AbortSignal | undefined, milliseconds: number, code: string, operation: (signal: AbortSignal) => Promise<T>): Promise<T> => {
  const controller = new AbortController();
  const abort = () => controller.abort(parent?.reason);
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error(code)), milliseconds);
  try { return await abortable(controller.signal, () => operation(controller.signal)); }
  finally { clearTimeout(timer); parent?.removeEventListener('abort', abort); }
};

/** Shared by libraries/projects: queued requests can be cancelled before charging a provider. */
export const createProviderQueue = (limit: number) => {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async <T>(signal: AbortSignal | undefined, operation: () => Promise<T>): Promise<T> => {
    signal?.throwIfAborted();
    let admit!: () => void;
    const release = () => { active++; admit(); };
    const admission = new Promise<void>((resolve) => {
      admit = resolve;
      if (active < limit) release(); else waiting.push(release);
    });
    try { await abortable(signal, () => admission); }
    catch (error) {
      const index = waiting.indexOf(release);
      if (index >= 0) waiting.splice(index, 1);
      else { active--; waiting.shift()?.(); }
      throw error;
    }
    try { signal?.throwIfAborted(); return await operation(); }
    finally { active--; waiting.shift()?.(); }
  };
};

export const runImageRequest = createProviderQueue(2);


/** Only planning is retried automatically; paid image dispatch has separate recovery. */
export const plannerRetryDelay = (error: unknown, retries: number): number | undefined => {
  if (retries >= 2) return undefined;
  const failure = diagnosticError(error);
  const transient = failure.code === 'PROVIDER_STAGE_TIMEOUT' || failure.kind === 'rate_limited'
    || failure.kind === 'http' && (failure.status === undefined || [408, 429, 500, 502, 503, 504, 524].includes(failure.status));
  // A long server cooldown needs a visible pause, not a retry before its deadline.
  if (!transient || (failure.retryAfterSeconds ?? 0) > 30) return undefined;
  return Math.max(500 * 3 ** retries, (failure.retryAfterSeconds ?? 0) * 1000);
};

export const waitForProviderRetry = async (signal: AbortSignal, milliseconds: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { await abortable(signal, () => new Promise<void>((resolve) => { timer = setTimeout(resolve, milliseconds); })); }
  finally { if (timer !== undefined) clearTimeout(timer); }
};
