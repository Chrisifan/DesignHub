import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AppUpdateNotice } from './AppUpdateNotice';

afterEach(() => { window.designhub = {}; });
it('shows the sidebar icon only for updates and requires confirmation before downloading and automatic installation', async () => {
  const download = vi.fn(async () => ({ state: 'downloading' as const, currentVersion: '0.1.6', version: '0.1.7', progress: 0 }));
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'available', currentVersion: '0.1.6', version: '0.1.7', notes: 'Improved canvas' }), downloadAppUpdate: download };
  render(<AppUpdateNotice locale="zh-CN" />);
  fireEvent.click(await screen.findByRole('button', { name: /发现新版本 0.1.7/u }));
  expect(screen.getByRole('dialog', { name: '发现新版本' })).toBeVisible();
  expect(screen.getByText('Improved canvas')).toBeVisible(); expect(download).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '下载并更新' }));
  await waitFor(() => expect(download).toHaveBeenCalledWith(true));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
it('keeps the update discoverable after dismissing the confirmation', async () => {
  const download = vi.fn();
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'available', currentVersion: '0.1.6', version: '0.1.7' }), downloadAppUpdate: download };
  render(<AppUpdateNotice locale="zh-CN" />);
  fireEvent.click(await screen.findByRole('button', { name: /发现新版本/u }));
  fireEvent.click(screen.getByRole('button', { name: '稍后' }));
  expect(screen.getByRole('button', { name: /发现新版本/u })).toBeVisible(); expect(download).not.toHaveBeenCalled();
});
it('shows exact progress in the icon and distinguishes transfer completion from native verification', async () => {
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'downloading', currentVersion: '0.1.6', version: '0.1.7', progress: 37, transferred: 37, total: 100, downloadStage: 'transfer' }) };
  render(<AppUpdateNotice locale="en" />);
  const progress = await screen.findByRole('progressbar', { name: 'Update download progress' });
  expect(progress).toHaveAttribute('aria-valuenow', '37'); expect(screen.getByText('37%')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: /Downloading update 37%/u }));
  expect(screen.getByRole('dialog', { name: 'Downloading update' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Download and update' })).not.toBeInTheDocument();
});
it('offers a staged update again when work prevented its automatic restart', async () => {
  const install = vi.fn(async () => ({ state: 'installing' as const, currentVersion: '0.1.6', version: '0.1.7' }));
  window.designhub = { getAppUpdateStatus: async () => ({ state: 'downloaded', currentVersion: '0.1.6', version: '0.1.7', error: 'UPDATE_WORK_ACTIVE' }), installAppUpdate: install };
  render(<AppUpdateNotice locale="zh-CN" />);
  fireEvent.click(await screen.findByRole('button', { name: /已就绪/u }));
  expect(screen.getByRole('alert')).toHaveTextContent('等待当前任务');
  fireEvent.click(screen.getByRole('button', { name: '重启并安装' }));
  await waitFor(() => expect(install).toHaveBeenCalledOnce());
});
it('stays hidden when there is no newer version', async () => {
  const status = vi.fn(async () => ({ state: 'up-to-date' as const, currentVersion: '0.1.7', version: '0.1.7' }));
  window.designhub = { getAppUpdateStatus: status }; render(<AppUpdateNotice locale="zh-CN" />);
  await waitFor(() => expect(status).toHaveBeenCalled()); expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
