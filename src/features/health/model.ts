export type HealthGroup = 'library' | 'projects' | 'tasks' | 'agent' | 'providers' | 'dependencies';
export type HealthStatus = 'ok' | 'warning' | 'error' | 'unverified';
export type HealthFinding = {
  id: string;
  group: HealthGroup;
  code: string;
  status: HealthStatus;
  subject?: string;
  repair?: 'rebuild-index' | 'isolate-trash' | 'reset-config' | 'isolate-record' | 'pause-run' | 'recover-tasks';
};
export type HealthReport = {
  checkedAt: string;
  findings: HealthFinding[];
  repairedIds: string[];
  failedIds: string[];
  skippedIds: string[];
  restartRequired: boolean;
};
export type HealthRequest = { libraryId: string; repairIds?: string[] };
export type HealthApi = (input: HealthRequest) => Promise<HealthReport | null>;
