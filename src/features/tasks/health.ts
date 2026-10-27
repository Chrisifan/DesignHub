import type { TaskRecord } from './state';

export type TaskHealthOptions = { now?: number; staleAfterMs?: number; includeActiveAsRecovered?: boolean };
export type TaskHealthFinding = {
  taskId: string;
  kind: 'stale-active' | 'invalid-active-time' | 'inconsistent-state' | 'recovered-active';
  state: TaskRecord['state'];
  errorCode?: string;
  repairable: boolean;
  deletable: boolean;
};
export type TaskRepairAction = 'mark-unknown' | 'delete';
export type TaskHealthReport = {
  findings: TaskHealthFinding[];
  repairedTaskIds: string[];
  deletedTaskIds: string[];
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
  const active = task.state === 'queued' || task.state === 'running';
  const slots = task.generationSlots ?? [];
  const hasActiveSlots = slots.some((slot) => slot.state === 'queued' || slot.state === 'running');
  const hasSettledSlots = slots.some((slot) => slot.state !== 'queued' && slot.state !== 'running');
  const invalidTime = active && !Number.isFinite(Date.parse(task.updatedAt ?? '')) && !Number.isFinite(Date.parse(task.createdAt ?? ''));
  const stale = isStaleActiveTask(task, options);
  const inconsistent = task.generationSlots !== undefined && ((!active && hasActiveSlots) || (active && slots.length > 0 && !hasActiveSlots && hasSettledSlots));
  const recovered = (task.state === 'unknown' && task.errorCode === 'RESULT_UNKNOWN_AFTER_RESTART')
    || (options.includeActiveAsRecovered === true && active);
  if (!stale && !invalidTime && !inconsistent && !recovered) return [];
  const repairable = stale || invalidTime || inconsistent || recovered;
  return [{
    taskId: task.id,
    kind: recovered ? 'recovered-active' as const : inconsistent ? 'inconsistent-state' as const : invalidTime ? 'invalid-active-time' as const : 'stale-active' as const,
    state: task.state,
    errorCode: safeErrorCodes.has(task.errorCode ?? '') ? task.errorCode : undefined,
    repairable,
    deletable: true,
  }];
});
