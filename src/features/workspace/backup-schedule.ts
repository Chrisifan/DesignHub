import type { BackupSchedule } from './settings';

export type { BackupSchedule } from './settings';

const DAY_MS = 24 * 60 * 60 * 1000;
export const BACKUP_CHECK_INTERVAL_MS = 60 * 1000;

export const backupIntervalMs = (schedule: BackupSchedule): number | null => {
  if (schedule === 'daily') return DAY_MS;
  if (schedule === 'weekly') return DAY_MS * 7;
  return null;
};

export const shouldRunScheduledBackup = (input: { schedule: BackupSchedule; lastRunAt: string | null; now: number }): boolean => {
  const interval = backupIntervalMs(input.schedule);
  if (interval === null) return false;
  if (!input.lastRunAt) return true;
  const lastRun = Date.parse(input.lastRunAt);
  return !Number.isFinite(lastRun) || input.now - lastRun >= interval;
};

type ScheduledBackupCheck = {
  libraryId: string;
  schedule: BackupSchedule;
  lastRunAt: string | null;
  run: () => Promise<boolean>;
};

// One coordinator per renderer runtime keeps page changes and remounts from
// starting duplicate work. Nothing runs while the application is closed.
export const createBackupScheduler = (now: () => number = () => Date.now()) => {
  const inFlight = new Set<string>();
  const lastAttempt = new Map<string, number>();
  const lastSuccess = new Map<string, number>();
  const subscribers = new Map<string, Set<() => void>>();

  const run = async (libraryId: string, execute: () => Promise<boolean>): Promise<boolean> => {
    if (inFlight.has(libraryId)) return false;
    inFlight.add(libraryId);
    lastAttempt.set(libraryId, now());
    try {
      const success = await execute();
      if (success) lastSuccess.set(libraryId, now());
      return success;
    } catch {
      return false;
    } finally {
      inFlight.delete(libraryId);
    }
  };

  return {
    run,
    check: async (input: ScheduledBackupCheck): Promise<boolean> => {
      const currentTime = now();
      const attemptedAt = lastAttempt.get(input.libraryId);
      if (attemptedAt !== undefined && currentTime - attemptedAt < BACKUP_CHECK_INTERVAL_MS) return false;
      const completedAt = lastSuccess.get(input.libraryId);
      const persistedAt = input.lastRunAt ? Date.parse(input.lastRunAt) : NaN;
      const lastRunAt = completedAt !== undefined && (!Number.isFinite(persistedAt) || completedAt > persistedAt)
        ? new Date(completedAt).toISOString()
        : input.lastRunAt;
      if (!shouldRunScheduledBackup({ schedule: input.schedule, lastRunAt, now: currentTime })) return false;
      return run(input.libraryId, input.run);
    },
    subscribe: (libraryId: string, check: () => void): (() => void) => {
      const checks = subscribers.get(libraryId) ?? new Set<() => void>();
      checks.add(check);
      subscribers.set(libraryId, checks);
      return () => {
        checks.delete(check);
        if (checks.size === 0) subscribers.delete(libraryId);
      };
    },
    requestCheck: (libraryId: string): void => {
      subscribers.get(libraryId)?.forEach((check) => check());
    },
  };
};

export const runtimeBackupScheduler = createBackupScheduler();
