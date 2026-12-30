import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HealthReport } from '../../features/health/model';
import { EnvironmentRepairDialog } from './EnvironmentRepairDialog';
const report: HealthReport = { checkedAt: '2026-12-06T12:00:00Z', findings: [
  { id: 'index', group: 'projects', code: 'PROJECT_INDEX_CORRUPT', status: 'error', repair: 'rebuild-index' },
  { id: 'key', group: 'providers', code: 'PROVIDER_CREDENTIAL_REQUIRED', status: 'error', subject: 'conversation' },
  { id: 'image', group: 'dependencies', code: 'IMAGE_CODEC_OK', status: 'ok' },
  { id: 'asset', group: 'projects', code: 'PROJECT_ASSET_REFERENCE_MISSING', status: 'error', subject: 'project-one' },
  { id: 'trash', group: 'projects', code: 'INVALID_TRASH_PROJECT_METADATA', status: 'error', subject: 'project-two', repair: 'isolate-trash' },
], repairedIds: [], failedIds: [], skippedIds: [], restartRequired: false };
it('shows a repair impact preview before submitting the selected library-wide repair', async () => {
  const taskHistory = { id: 'history', group: 'tasks', code: 'TASK_HISTORY_INVALID', status: 'error', repair: 'recover-tasks' } as const;
  const inspect = vi.fn().mockResolvedValueOnce({ ...report, findings: [...report.findings, taskHistory] })
    .mockResolvedValueOnce({ ...report, repairedIds: ['history'], restartRequired: true });
  const changed = vi.fn();
  render(<EnvironmentRepairDialog locale="zh-CN" libraryId="library" inspectEnvironment={inspect} onClose={vi.fn()} onRepaired={changed} />);
  const checkbox = await screen.findByRole('checkbox', { name: '选择修复 任务历史格式异常' });
  expect(checkbox.closest('label')).toHaveTextContent('整个项目库');
  expect(screen.getByRole('heading', { name: '可修复项' })).toBeVisible();
  const content = screen.getByRole('dialog').querySelector<HTMLElement>('.dialog-content')!;
  content.scrollTop = 120;
  fireEvent.focus(checkbox);
  expect(content.scrollTop).toBe(120);
  fireEvent.click(checkbox);
  fireEvent.click(screen.getByRole('button', { name: '修复所选（1）' }));
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ libraryId: 'library' });
  expect(screen.getByText(/备份完整任务历史/u)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认修复' }));
  await waitFor(() => expect(inspect).toHaveBeenLastCalledWith({ libraryId: 'library', repairIds: ['history'] }));
  expect(await screen.findByText(/已修复 1 项/u)).toBeVisible();
  expect(changed).toHaveBeenCalledOnce();
});
it('identifies affected projects, exposes only supported repairs and keeps model settings off the page', async () => {
  const inspect = vi.fn().mockResolvedValue(report);
  render(<EnvironmentRepairDialog locale="en" libraryId="library" projects={[{ id: 'project-one', name: 'Spring campaign' }]} inspectEnvironment={inspect} onClose={vi.fn()} />);
  expect(await screen.findByRole('heading', { name: 'Needs manual attention' })).toBeVisible();
  expect(screen.getByText('Spring campaign')).toBeVisible();
  expect(screen.getByText('Project asset reference missing')).toBeVisible();
  expect(screen.queryByRole('checkbox', { name: /Project asset reference missing/u })).not.toBeInTheDocument();
  expect(screen.queryByText('Missing model credential')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Model connections' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Conversation and search settings' })).not.toBeInTheDocument();

  fireEvent.click(screen.getByText('Invalid trash metadata'));
  expect(screen.getByRole('checkbox', { name: 'Select repair Invalid trash metadata (Project ID project-two)' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Repair selected (1)' }));
  expect(screen.getByText('Project ID project-two')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Confirm repairs' }));
  await waitFor(() => expect(inspect).toHaveBeenLastCalledWith({ libraryId: 'library', repairIds: ['trash'] }));
});
it('shows a safe failure instead of claiming a healthy environment', async () => {
  render(<EnvironmentRepairDialog locale="zh-CN" libraryId="library" inspectEnvironment={async () => { throw new Error('/private/secret'); }} onClose={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('检查未完成');
  expect(screen.queryByText('/private/secret')).not.toBeInTheDocument();
});
