import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TaskRepairDialog } from './TaskRepairDialog';
import type { TaskHealthReport } from '../../features/tasks/health';

const report: TaskHealthReport = {
  findings: [
    { taskId: 'stale-1', kind: 'stale-active', state: 'running', repairable: true, deletable: true },
    { taskId: 'stale-2', kind: 'stale-active', state: 'queued', repairable: true, deletable: true },
  ], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [],
};

it('scans on open and only repairs explicitly selected stale tasks', async () => {
  const repairTasks = vi.fn<(_: string, ids?: string[]) => Promise<TaskHealthReport | null>>()
    .mockResolvedValueOnce(report)
    .mockResolvedValueOnce({ findings: report.findings.slice(1), repairedTaskIds: ['stale-1'], deletedTaskIds: [], skippedTaskIds: [] });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findByText('stale-1')).toBeVisible();
  expect(repairTasks).toHaveBeenCalledExactlyOnceWith('library');
  expect(screen.getByRole('button', { name: '校正状态（0）' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: '校正状态（1）' }));
  await waitFor(() => expect(repairTasks).toHaveBeenLastCalledWith('library', ['stale-1'], 'mark-unknown'));
  expect(await screen.findByText('已校正 1 个异常任务状态，阻塞已解除。')).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: '选择任务 stale-1' })).not.toBeInTheDocument();
});

it('shows an English empty result and supports rescanning', async () => {
  const repairTasks = vi.fn(async () => ({ findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [] }));
  render(<TaskRepairDialog locale="en" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findByText('No task issues found')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Scan again' }));
  await waitFor(() => expect(repairTasks).toHaveBeenCalledTimes(2));
});

it('shows a safe error and allows inspection to be retried', async () => {
  const repairTasks = vi.fn().mockRejectedValueOnce(new Error('/private/token')).mockResolvedValueOnce({ findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [] });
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
  fireEvent.click(screen.getByRole('button', { name: '校正状态（1）' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('修复未能确认保存成功');
  expect(screen.getByRole('checkbox', { name: '选择任务 stale-1' })).toBeVisible();
});

it('allows read-only inspection and explains why repair is unavailable', async () => {
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" readOnly repairTasks={async () => report} onClose={() => undefined} />);
  expect(await screen.findByText('当前项目库为只读模式，仅可检查。')).toBeVisible();
  expect(screen.getByRole('button', { name: '校正状态（0）' })).toBeDisabled();
});

it('explains a missing library or unavailable bridge without making up a successful scan', async () => {
  render(<TaskRepairDialog locale="zh-CN" onClose={() => undefined} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('请先打开项目库');
  expect(screen.queryByText('未发现任务异常')).not.toBeInTheDocument();
});

it('reports tasks that changed since inspection as skipped', async () => {
  const repairTasks = vi.fn().mockResolvedValueOnce(report).mockResolvedValueOnce({ findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: ['stale-1', 'stale-2'] });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 stale-2' }));
  fireEvent.click(screen.getByRole('button', { name: '校正状态（2）' }));
  expect(await screen.findByText('2 个任务的状态已变化，已跳过。')).toBeVisible();
});


it('deletes only selected anomalies after explaining the effect', async () => {
  const repairTasks = vi.fn().mockResolvedValueOnce(report).mockResolvedValueOnce({ findings: [], repairedTaskIds: [], deletedTaskIds: ['stale-1'], skippedTaskIds: [] });
  const onRepaired = vi.fn();
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} onRepaired={onRepaired} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: '删除记录（1）' }));
  expect(repairTasks).toHaveBeenCalledExactlyOnceWith('library');
  expect(screen.getByText('仅删除所选异常任务记录，不删除项目、图片或已生成的设计。此操作无法撤销。')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  await waitFor(() => expect(repairTasks).toHaveBeenLastCalledWith('library', ['stale-1'], 'delete'));
  expect(await screen.findByText('已删除 1 条异常任务记录。')).toBeVisible();
  expect(onRepaired).toHaveBeenCalledOnce();
});

it('does not submit deletion when confirmation is cancelled', async () => {
  const repairTasks = vi.fn(async () => report);
  render(<TaskRepairDialog locale="en" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select task stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: 'Delete records (1)' }));
  fireEvent.click(screen.getByRole('button', { name: 'Keep records' }));
  expect(repairTasks).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Confirm deletion' })).not.toBeInTheDocument();
});

it('labels recovered tasks separately and offers correction or deletion', async () => {
  const repairTasks = vi.fn().mockResolvedValue({
    findings: [{ taskId: 'interrupted', kind: 'recovered-active', state: 'unknown', repairable: true, deletable: true }],
    repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [],
  });
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  expect(await screen.findByText('重启后遗留的任务')).toBeVisible();
  expect(screen.queryByText('长时间无进展')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 interrupted' }));
  expect(screen.getByRole('button', { name: '校正状态（1）' })).toBeEnabled();
  expect(screen.getByRole('button', { name: '删除记录（1）' })).toBeEnabled();
});

it('lets users scan again after a failed deletion', async () => {
  const repairTasks = vi.fn().mockResolvedValueOnce(report).mockRejectedValueOnce(new Error('DISK_FULL'));
  render(<TaskRepairDialog locale="zh-CN" libraryId="library" repairTasks={repairTasks} onClose={() => undefined} />);
  fireEvent.click(await screen.findByRole('checkbox', { name: '选择任务 stale-1' }));
  fireEvent.click(screen.getByRole('button', { name: '删除记录（1）' }));
  fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('修复未能确认保存成功');
  await waitFor(() => expect(screen.getByRole('button', { name: '重新检查' })).toBeEnabled());
});
