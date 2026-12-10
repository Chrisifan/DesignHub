import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RunElapsedTime } from './RunElapsedTime';

afterEach(() => { vi.useRealTimers(); });

it('shows the elapsed run duration and advances once per second', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:00:01Z'));
  render(<RunElapsedTime startedAt="2026-12-08T12:00:00Z" locale="en" active />);

  expect(screen.getByText('Running for 0:01')).toBeVisible();
  act(() => { vi.advanceTimersByTime(1000); });
  expect(screen.getByText('Running for 0:02')).toBeVisible();
});

it('formats long durations and uses localized labels', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T13:02:03Z'));
  render(<RunElapsedTime startedAt="2026-12-08T12:00:00Z" locale="zh-CN" active />);

  expect(screen.getByText('已运行 1小时 2分 3秒')).toBeVisible();
});

it('does not show elapsed time for inactive or invalid task start times', () => {
  const { rerender } = render(<RunElapsedTime startedAt="2026-12-08T12:00:00Z" locale="en" active={false} />);
  expect(screen.queryByRole('timer')).toBeNull();
  rerender(<RunElapsedTime startedAt="unknown" locale="en" active />);
  expect(screen.queryByRole('timer')).toBeNull();
});

it('restarts the elapsed duration when a continuation starts', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-08T12:05:01Z'));
  const { rerender } = render(<RunElapsedTime startedAt="2026-12-08T12:00:00Z" locale="en" active />);
  expect(screen.getByText('Running for 5:01')).toBeVisible();
  rerender(<RunElapsedTime startedAt="2026-12-08T12:05:00Z" locale="en" active />);
  expect(screen.getByText('Running for 0:01')).toBeVisible();
});
