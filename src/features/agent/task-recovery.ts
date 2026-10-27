import type { TaskRuntime } from '../tasks/runtime';
import type { TaskRecord } from '../tasks/state';
import type { TaskHealthOptions } from '../tasks/health';
import { inspectTaskHealth, type TaskRepairAction } from '../tasks/health';

export type TaskRecovery = {
  recoverOnStartup: () => Promise<void>;
  markUnknown: (taskId: string, reason?: string) => Promise<TaskRecord | undefined>;
  retryExplicitly: (taskId: string) => Promise<TaskRecord | undefined>;
  repairAbnormal: (taskIds: readonly string[], options?: TaskHealthOptions, action?: TaskRepairAction) => Promise<{ repairedTaskIds: string[]; deletedTaskIds: string[]; skippedTaskIds: string[] }>;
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

  repairAbnormal: async (taskIds, repairOptions, action = 'mark-unknown') => {
    const repairedTaskIds: string[] = [];
    const deletedTaskIds: string[] = [];
    const skippedTaskIds: string[] = [];
    for (const taskId of taskIds) {
      const before = options.runtime.get(taskId);
      const finding = before ? inspectTaskHealth([before], repairOptions)[0] : undefined;
      if (!finding) {
        skippedTaskIds.push(taskId);
        continue;
      }
      const after = action === 'delete'
        ? options.runtime.remove(taskId)
        : finding?.kind === 'recovered-active'
          ? options.runtime.markUnknown(taskId, 'TASK_STATE_REPAIRED')
          : finding?.repairable ? options.runtime.repairState(taskId, repairOptions) : undefined;
      if (action === 'delete' && finding.deletable && before && after) deletedTaskIds.push(taskId);
      else if (finding?.repairable && before && after && JSON.stringify(before) !== JSON.stringify(after)) repairedTaskIds.push(taskId);
      else skippedTaskIds.push(taskId);
    }
    await options.runtime.flush();
    return { repairedTaskIds, deletedTaskIds, skippedTaskIds };
  },
});
