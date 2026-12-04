import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { ProviderImageSettings } from './ProviderImageSettings';
import type { WorkspaceSettings } from '../../features/workspace/settings';

const original = window.designhub;
afterEach(() => { window.designhub = original; });
const backup = { destinationParentDirectory: null, schedule: 'weekly' as const, lastRunAt: null, lastArtifactPath: null };

it('shows the 20 MB default, persists a change and restores it on remount without losing backup settings', async () => {
  let stored: WorkspaceSettings = { formatVersion: 1, backup };
  window.designhub = { loadWorkspaceSettings: async () => stored, saveWorkspaceSettings: async (_id, next) => { stored = next; return true; } };
  const view = render(<ProviderImageSettings locale="zh-CN" libraryId="library" />);
  const input = await screen.findByRole('spinbutton', { name: '模型图片压缩阈值（MB）' });
  await waitFor(() => expect(input).toBeEnabled());
  expect(input).toHaveValue(20);
  expect(screen.queryByRole('button', { name: '保存' })).not.toBeInTheDocument();
  fireEvent.change(input, { target: { value: '30' } });
  expect(await screen.findByRole('status')).toHaveTextContent('已保存');
  expect(stored).toEqual({ formatVersion: 1, backup, providerImageCompressionThresholdMb: 30 });
  view.unmount();
  render(<ProviderImageSettings locale="zh-CN" libraryId="library" />);
  await waitFor(() => expect(screen.getByRole('spinbutton')).toHaveValue(30));
});

it('rejects an invalid value and allows retry after saving fails', async () => {
  let succeeds = false;
  window.designhub = { loadWorkspaceSettings: async () => null, saveWorkspaceSettings: async () => succeeds };
  render(<ProviderImageSettings locale="zh-CN" libraryId="library" />);
  const input = screen.getByRole('spinbutton');
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: '0' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('大于 0 的整数');
  fireEvent.change(input, { target: { value: '25' } });
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败');
  succeeds = true;
  fireEvent.blur(input);
  expect(await screen.findByRole('status')).toHaveTextContent('已保存');
});

it('saves rapid edits in order and finishes saving after leaving settings', async () => {
  let stored: WorkspaceSettings = { formatVersion: 1, backup };
  let finish!: () => void;
  let writes = 0;
  window.designhub = {
    loadWorkspaceSettings: async () => stored,
    saveWorkspaceSettings: async (_id, next) => {
      if (++writes === 1) await new Promise<void>((resolve) => { finish = resolve; });
      stored = next;
      return true;
    },
  };
  const view = render(<ProviderImageSettings locale="zh-CN" libraryId="library" />);
  const input = screen.getByRole('spinbutton');
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { value: '3' } });
  await waitFor(() => expect(finish).toBeDefined());
  fireEvent.change(input, { target: { value: '30' } });
  expect(input).toBeEnabled();
  expect(input).toHaveValue(30);
  view.unmount();
  await act(async () => { finish(); });
  await waitFor(() => expect(stored.providerImageCompressionThresholdMb).toBe(30));
  expect(stored.backup).toEqual(backup);
});
