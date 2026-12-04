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
