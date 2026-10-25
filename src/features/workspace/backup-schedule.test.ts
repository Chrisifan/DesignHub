import { expect, it, vi } from 'vitest';

import { backupIntervalMs, createBackupScheduler, shouldRunScheduledBackup, type BackupSchedule } from './backup-schedule';

it('maps manual, daily and weekly backup schedules to explicit intervals', () => {
  expect(backupIntervalMs('manual')).toBeNull();
  expect(backupIntervalMs('daily')).toBe(24 * 60 * 60 * 1000);
  expect(backupIntervalMs('weekly')).toBe(7 * 24 * 60 * 60 * 1000);
});

it.each(['daily', 'weekly'] as const)('treats missing and malformed %s timestamps as overdue', (schedule) => {
  const now = Date.parse('2026-09-13T12:00:00.000Z');
  expect(shouldRunScheduledBackup({ schedule, lastRunAt: null, now })).toBe(true);
  expect(shouldRunScheduledBackup({ schedule, lastRunAt: 'broken timestamp', now })).toBe(true);
  const interval = backupIntervalMs(schedule)!;
  expect(shouldRunScheduledBackup({ schedule, lastRunAt: new Date(now - interval + 1).toISOString(), now })).toBe(false);
  expect(shouldRunScheduledBackup({ schedule, lastRunAt: new Date(now - interval).toISOString(), now })).toBe(true);
});

it('deduplicates concurrent automatic and manual backups per workspace', async () => {
  let finish!: (success: boolean) => void;
  const scheduler = createBackupScheduler(() => 100_000);
  const run = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  const input = { libraryId: 'workspace', schedule: 'daily' as const, lastRunAt: null, run };
  const first = scheduler.check(input);
  expect(await scheduler.check(input)).toBe(false);
  expect(await scheduler.run('workspace', run)).toBe(false);
  expect(run).toHaveBeenCalledTimes(1);
  finish(true);
  expect(await first).toBe(true);
});

it('does not retry failures on repeated entry or remount until the next minute', async () => {
  let now = 100_000;
  const scheduler = createBackupScheduler(() => now);
  const run = vi.fn(async () => { throw new Error('disk unavailable'); });
  const input = { libraryId: 'workspace', schedule: 'daily' as const, lastRunAt: null, run };
  await scheduler.check(input);
  await scheduler.check({ ...input, run: () => run() });
  now += 59_999;
  await scheduler.check(input);
  expect(run).toHaveBeenCalledTimes(1);
  now += 1;
  await scheduler.check(input);
  expect(run).toHaveBeenCalledTimes(2);
});

it('uses successful runtime completion to deduplicate stale persisted timestamps', async () => {
  let now = Date.parse('2026-09-13T12:00:00.000Z');
  const scheduler = createBackupScheduler(() => now);
  const run = vi.fn(async () => true);
  const input = { libraryId: 'workspace', schedule: 'weekly' as const, lastRunAt: null, run };
  await scheduler.run('workspace', run);
  now += backupIntervalMs('weekly')! - 1;
  await scheduler.check(input);
  expect(run).toHaveBeenCalledTimes(1);
  now += 1;
  await scheduler.check(input);
  expect(run).toHaveBeenCalledTimes(2);
});

it('keeps workspaces independent and never automatically runs manual schedules', async () => {
  const scheduler = createBackupScheduler();
  const run = vi.fn(async () => true);
  expect(await scheduler.check({ libraryId: 'manual', schedule: 'manual', lastRunAt: null, run })).toBe(false);
  await scheduler.check({ libraryId: 'first', schedule: 'daily', lastRunAt: null, run });
  await scheduler.check({ libraryId: 'second', schedule: 'daily', lastRunAt: null, run });
  expect(run).toHaveBeenCalledTimes(2);
});

it('requests checks only from mounted runtime subscribers', () => {
  const scheduler = createBackupScheduler();
  const check = vi.fn();
  const unsubscribe = scheduler.subscribe('workspace', check);
  scheduler.requestCheck('other');
  scheduler.requestCheck('workspace');
  expect(check).toHaveBeenCalledTimes(1);
  unsubscribe();
  scheduler.requestCheck('workspace');
  expect(check).toHaveBeenCalledTimes(1);
});

it('runs a scheduled backup only after its interval has elapsed', () => {
  const now = Date.parse('2026-09-13T12:00:00.000Z');
  expect(shouldRunScheduledBackup({ schedule: 'daily', lastRunAt: null, now })).toBe(true);
  expect(shouldRunScheduledBackup({ schedule: 'daily', lastRunAt: '2026-09-13T11:00:00.000Z', now })).toBe(false);
  expect(shouldRunScheduledBackup({ schedule: 'daily', lastRunAt: '2026-09-12T12:00:00.000Z', now })).toBe(true);
  expect(shouldRunScheduledBackup({ schedule: 'manual' as BackupSchedule, lastRunAt: null, now })).toBe(false);
});
