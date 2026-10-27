import type { TaskRecord } from './state';

export type TaskHealthOptions = { now?: number; staleAfterMs?: number };
export type TaskHealthFinding = {
  taskId: string;
  kind: 'stale-active' | 'failed';
  state: TaskRecord['state'];
  errorCode?: string;
  repairable: boolean;
};
export type TaskHealthReport = {
  findings: TaskHealthFinding[];
  repairedTaskIds: string[];
  skippedTaskIds: string[];
};

const safeErrorCodes = new Set([
  'TASK_SUBMISSION_FAILED', 'PROVIDER_UNAVAILABLE', 'PROVIDER_REQUEST_FAILED',
  'EMPTY_PROVIDER_RESPONSE', 'DESIGN_GENERATION_ALL_FAILED', 'IMAGE_RESULT_EMPTY',
  'IMAGE_ASSET_PERSIST_FAILED', 'PROJECT_DESIGN_PERSIST_FAILED', 'CONVERSATION_ABORTED',
  'RESULT_DIMENSIONS_INVALID', 'RESULT_ASPECT_RATIO_INVALID', 'WATERMARK_REMOVAL_INCOMPLETE',
  'WATERMARK_VERIFICATION_FAILED', 'MASK_DIMENSIONS_INVALID', 'CANCELLED',
]);

export const isStaleActiveTask = (task: TaskRecord, options: TaskHealthOptions = {}): boolean => {
  if (task.state !== 'queued' && task.state !== 'running') return false;
  const updatedAt = Date.parse(task.updatedAt ?? '');
  const lastProgress = Number.isFinite(updatedAt) ? updatedAt : Date.parse(task.createdAt ?? '');
  const now = options.now ?? Date.now();
  const threshold = options.staleAfterMs ?? 15 * 60 * 1000;
  return Number.isFinite(lastProgress) && Number.isFinite(now) && threshold > 0
    && now - lastProgress > threshold;
};

export const inspectTaskHealth = (tasks: readonly TaskRecord[], options: TaskHealthOptions = {}): TaskHealthFinding[] => tasks.flatMap((task) => {
  const repairable = isStaleActiveTask(task, options);
  if (!repairable && !(task.state === 'failed' && task.errorCode)) return [];
  return [{
    taskId: task.id,
    kind: repairable ? 'stale-active' as const : 'failed' as const,
    state: task.state,
    errorCode: safeErrorCodes.has(task.errorCode ?? '') ? task.errorCode : undefined,
    repairable,
  }];
});
