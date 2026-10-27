import type { TaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';
import type { TaskHealthOptions } from '../tasks/health';
import { isStaleActiveTask } from '../tasks/health';

export type TaskRecovery = {
  recoverOnStartup: () => Promise<void>;
  markUnknown: (taskId: string, reason?: string) => Promise<TaskRecord | undefined>;
  retryExplicitly: (taskId: string) => Promise<TaskRecord | undefined>;
  repairStale: (taskIds: readonly string[], options?: TaskHealthOptions) => Promise<{ repairedTaskIds: string[]; skippedTaskIds: string[] }>;
};

export type TaskRecoveryOptions = {
  runtime: TaskRuntime;
  executeRetry?: (task: TaskRecord) => Promise<TaskRecord | undefined>;
};

/** Startup recovery is owned by TaskRuntime; this facade makes the policy explicit. */
export const createTaskRecovery = (options: TaskRecoveryOptions): TaskRecovery => ({
  recoverOnStartup: async () => {
    await options.runtime.flush();
  },

  markUnknown: async (taskId, reason = 'RESULT_UNKNOWN_AFTER_RESTART') => {
    const marked = options.runtime.markUnknown(taskId, reason);
    await options.runtime.flush();
    return marked;
  },

  retryExplicitly: async (taskId) => {
    const retried = options.runtime.retry(taskId);
    if (!retried) return undefined;
    return options.executeRetry ? options.executeRetry(retried) : retried;
  },

  repairStale: async (taskIds, repairOptions) => {
    const repairedTaskIds: string[] = [];
    const skippedTaskIds: string[] = [];
    for (const taskId of taskIds) {
      const before = options.runtime.get(taskId);
      const after = options.runtime.markStaleUnknown(taskId, repairOptions);
      if (before && isStaleActiveTask(before, repairOptions) && after?.state === 'unknown' && after.errorCode === 'RESULT_UNKNOWN_AFTER_TIMEOUT') repairedTaskIds.push(taskId);
      else skippedTaskIds.push(taskId);
    }
    await options.runtime.flush();
    return { repairedTaskIds, skippedTaskIds };
  },
});
