import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppUpdateSettings } from './AppUpdateSettings';

afterEach(() => { window.designhub = {}; });
it('shows available release notes and downloads only after the user asks', async () => {
  const download = vi.fn(async () => ({ state: 'downloading' as const, currentVersion: '0.1.0', version: '0.2.0' }));
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'available', currentVersion: '0.1.0', version: '0.2.0', notes: '<script>plain text</script>' }), downloadAppUpdate: download };
  render(<AppUpdateSettings locale="zh-CN" />);
  await screen.findByText('发现新版本 0.2.0');
  expect(screen.getByText('<script>plain text</script>')).not.toBeVisible();
  fireEvent.click(screen.getByText('更新说明', { exact: true }));
  expect(screen.getByText('<script>plain text</script>')).toBeVisible();
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下载更新' }));
  expect(screen.getByRole('dialog')).toBeVisible();
  expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下载并更新' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '正在下载…' })).toBeDisabled());
});
it('keeps a downloaded release visible when restart is blocked by work', async () => {
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'downloaded', currentVersion: '0.1.0', version: '0.2.0' }), installAppUpdate: async () => ({ state: 'downloaded', currentVersion: '0.1.0', version: '0.2.0', error: 'UPDATE_WORK_ACTIVE' }) };
  render(<AppUpdateSettings locale="en" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Restart and install' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: 'Restart and install' })).toBeEnabled();
});
it('disables update actions when the update origin is not configured', async () => {
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'unconfigured', currentVersion: '0.1.0' }) };
  render(<AppUpdateSettings locale="zh-CN" />);
  expect(await screen.findByRole('button', { name: '检查更新' })).toBeDisabled();
});
