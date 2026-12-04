import type { TaskRecord } from '../../features/tasks/state';

export type TaskPollingScheduler = {
  setInterval: (callback: () => void, delay: number) => number;
  clearInterval: (id: number) => void;
};

const isActiveTask = (task: TaskRecord): boolean => task.state === 'queued' || task.state === 'running';

/** Keeps optimistic active tasks until the persisted snapshot has observed them. */
export const mergePolledTasks = (current: readonly TaskRecord[], persisted: readonly TaskRecord[]): TaskRecord[] => {
  const persistedIds = new Set(persisted.map((task) => task.id));
  return [
    ...persisted,
    ...current.filter((task) => isActiveTask(task) && !persistedIds.has(task.id)),
  ];
};

/**
 * Starts an immediate task refresh followed by a bounded interval refresh.
 * The returned disposer is idempotent and prevents refreshes after cleanup.
 */
export const startTaskPolling = (
  refresh: () => void,
  intervalMs: number,
  scheduler: TaskPollingScheduler,
): (() => void) => {
  let active = true;
  const run = (): void => {
    if (active) refresh();
  };
  run();
  const intervalId = scheduler.setInterval(run, intervalMs);
  return (): void => {
    if (!active) return;
    active = false;
    scheduler.clearInterval(intervalId);
  };
};

/** Canvas refreshes can finish after the smaller live-process request. */
export const mergeLiveTaskSnapshots = (current: readonly TaskRecord[], incoming: readonly TaskRecord[]): TaskRecord[] => {
  const existing = new Map(current.map((task) => [task.id, task]));
  return incoming.map((task) => {
    const previous = existing.get(task.id);
    return previous && Date.parse(previous.updatedAt ?? '') > Date.parse(task.updatedAt ?? '') ? previous : task;
  });
};
