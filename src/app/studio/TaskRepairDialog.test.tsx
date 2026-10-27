import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TaskRepairDialog } from './TaskRepairDialog';
import type { TaskHealthReport } from '../../features/tasks/health';

const report: TaskHealthReport = {
  findings: [
    { taskId: 'stale-1', kind: 'stale-active', state: 'running', repairable: true },
    { taskId: 'stale-2', kind: 'stale-active', state: 'queued', repairable: true },
    { taskId: 'failed', kind: 'failed', state: 'failed', errorCode: 'TASK_SUBMISSION_FAILED', repairable: false },
  ], repairedTaskIds: [], skippedTaskIds: [],
};

it('scans on open and only repairs explicitly selected stale tasks', async () => {
  const repairTasks = vi.fn<(_: string, ids?: string[]) => Promise<TaskHealthReport | null>>()
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ findings: report.findings.slice(1), repairedTaskIds: ['stale-1'], skippedTaskIds: [] });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findAllByText('TASK_SUBMISSION_FAILED')).toHaveLength(2);
  expect(repairTasks).toHaveBeenCalledExactlyOnceWith('library');
  expect(screen.getByRole('button', { name: '修复所选任务（0）' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: '修复所选任务（1）' }));
  await waitFor(() => expect(repairTasks).toHaveBeenLastCalledWith('library', ['stale-1']));
  expect(await screen.findByText('已解除 1 个任务的本地阻塞。远端结果仍未知，请到模型任务中决定是否重试。')).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: '选择任务 stale-1' })).not.toBeInTheDocument();
});

it('shows an English empty result and supports rescanning', async () => {
  const repairTasks = vi.fn(async () => ({ findings: [], repairedTaskIds: [], skippedTaskIds: [] }));
  render(<TaskRepairDialog locale="en" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findByText('No task issues found')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
  await waitFor(() => expect(repairTasks).toHaveBeenCalledTimes(2));
});

it('shows a safe error and allows inspection to be retried', async () => {
  const repairTasks = vi.fn().mockRejectedValueOnce(new Error('/private/token')).mockResolvedValueOnce({ findings: [], repairedTaskIds: [], skippedTaskIds: [] });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('检查失败');
  expect(screen.queryByText('/private/token')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '重新检查' }));
  expect(await screen.findByText('未发现任务异常')).toBeVisible();
});

it('keeps repair findings visible when persistence fails', async () => {
  const repairTasks = vi.fn().mockResolvedValueOnce(report).mockRejectedValueOnce(new Error('DISK_FULL'));
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: '修复所选任务（1）' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('修复未能确认保存成功');
  expect(screen.getByRole('checkbox', { name: '选择任务 stale-1' })).toBeVisible();
});

it('allows read-only inspection and explains why repair is unavailable', async () => {
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" readOnly repairTasks={async () => report} onClose={() => undefined} />);
  expect(await screen.findByText('当前项目库为只读模式，仅可检查。')).toBeVisible();
  expect(screen.getByRole('button', { name: '修复所选任务（0）' })).toBeDisabled();
});

it('explains a missing library or unavailable bridge without making up a successful scan', async () => {
  render(<TaskRepairDialog locale="zh-CN" onClose={() => undefined} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('请先打开项目库');
  expect(screen.queryByText('未发现任务异常')).not.toBeInTheDocument();
});

it('reports tasks that changed since inspection as skipped', async () => {
  const repairTasks = vi.fn().mockResolvedValueOnce(report).mockResolvedValueOnce({ findings: [], repairedTaskIds: [], skippedTaskIds: ['stale-1', 'stale-2'] });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 stale-2' }));
  fireEvent.click(screen.getByRole('button', { name: '修复所选任务（2）' }));
  expect(await screen.findByText('2 个任务的状态已变化，已跳过。')).toBeVisible();
});
