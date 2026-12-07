import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { HealthReport } from '../../features/health/model';
import { EnvironmentRepairDialog } from './EnvironmentRepairDialog';
const report: HealthReport = { checkedAt: '2026-12-06T12:00:00Z', findings: [
  { id: 'index', group: 'projects', code: 'PROJECT_INDEX_CORRUPT', status: 'error', repair: 'rebuild-index' },
  { id: 'key', group: 'providers', code: 'PROVIDER_CREDENTIAL_REQUIRED', status: 'error', subject: 'conversation' },
  { id: 'image', group: 'dependencies', code: 'IMAGE_CODEC_OK', status: 'ok' },
], repairedIds: [], failedIds: [], skippedIds: [], restartRequired: false };
it('shows grouped checks and a repair impact preview before submitting selected repairs', async () => {
  const inspect = vi.fn().mockResolvedValueOnce(report).mockResolvedValueOnce({ ...report, findings: report.findings.slice(1), repairedIds: ['index'], restartRequired: true });
  const changed = vi.fn();
  render(<EnvironmentRepairDialog locale="zh-CN" libraryId="library" inspectEnvironment={inspect} onClose={vi.fn()} onRepaired={changed} />);
  expect(await screen.findByText('项目索引损坏')).toBeVisible();
  expect(screen.getByText('缺少模型密钥')).toBeVisible();
  fireEvent.click(screen.getByRole('checkbox', { name: '选择修复 项目索引损坏' }));
  fireEvent.click(screen.getByRole('button', { name: '修复所选（1）' }));
  expect(inspect).toHaveBeenCalledExactlyOnceWith({ libraryId: 'library' });
  expect(screen.getByText(/保留旧索引.*重建/u)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '确认修复' }));
  await waitFor(() => expect(inspect).toHaveBeenLastCalledWith({ libraryId: 'library', repairIds: ['index'] }));
  expect(await screen.findByText(/已修复 1 项/u)).toBeVisible();
  expect(changed).toHaveBeenCalledOnce();
});
it('keeps unresolved checks visible and distinguishes offline checks from remote verification', async () => {
  const open = vi.fn();
  render(<EnvironmentRepairDialog locale="en" libraryId="library" inspectEnvironment={async () => report} onOpenConnections={open} onClose={vi.fn()} />);
  expect(await screen.findByText('Missing model credential')).toBeVisible();
  expect(screen.getByText(/No model requests/u)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Model connections' }));
  expect(open).toHaveBeenCalledOnce();
});
it('shows a safe failure instead of claiming a healthy environment', async () => {
  render(<EnvironmentRepairDialog locale="zh-CN" libraryId="library" inspectEnvironment={async () => { throw new Error('/private/secret'); }} onClose={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('检查未完成');
  expect(screen.queryByText('/private/secret')).not.toBeInTheDocument();
});
