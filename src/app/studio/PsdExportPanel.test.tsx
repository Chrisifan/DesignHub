import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PsdExportPanel } from './PsdExportPanel';
import { createPsdExportStore } from './psd-export-store';
import type { PsdExportResult } from '../../features/delivery/psd-export';
const original = window.designhub;
afterEach(() => { window.designhub = original; });
const design = { id: 'second', assetId: 'second-asset', sourceTaskId: 'task', title: '图片 2', width: 100, height: 80, createdAt: '' };

it('keeps other controls usable, supports collapsing and preserves completion through remounts', async () => {
  let finish!: (value: PsdExportResult) => void;
  window.designhub = { exportProjectDesign: vi.fn(() => new Promise<PsdExportResult>((resolve) => { finish = resolve; })), getPsdExportProgress: vi.fn(async () => ({ stage: 'layers' as const, completed: 1, total: 3, layerName: '主体' })) };
  const store = createPsdExportStore();
  const id = store.start({ libraryId: 'library', projectId: 'project', design });
  const { unmount } = render(<><input aria-label="设计需求" /><PsdExportPanel locale="zh-CN" libraryId="library" store={store} /></>);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '继续作图' } });
  expect(screen.getByRole('textbox')).toHaveValue('继续作图');
  await screen.findByText('正在制作图层：主体');
  fireEvent.click(screen.getByRole('button', { name: /PSD 导出中/u }));
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  expect(store.getSnapshot()[0]?.requestId).toBe(id);
  unmount();
  await act(async () => finish({ path: '/tmp/second.psd', sha256: 'test', layerCount: 3, warnings: ['字体为近似匹配'] }));
  render(<PsdExportPanel locale="zh-CN" libraryId="library" store={store} />);
  expect(screen.getByText('已导出 3 个可编辑图层')).toBeVisible();
  expect(screen.getByRole('link', { name: 'second.psd' })).toBeVisible();
  fireEvent.click(screen.getByText('检查与调整提示'));
  expect(screen.getByText('字体为近似匹配')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
});

it('cancels explicitly rather than when hiding the panel', async () => {
  let reject!: (error: Error) => void;
  const cancelPsdExport = vi.fn(async () => { reject(new Error('PSD_CANCELLED')); return true; });
  window.designhub = { exportProjectDesign: vi.fn(() => new Promise<PsdExportResult>((_resolve, rejectPromise) => { reject = rejectPromise; })), cancelPsdExport };
  const store = createPsdExportStore(); store.start({ libraryId: 'library', projectId: 'project', design });
  render(<PsdExportPanel locale="zh-CN" libraryId="library" store={store} />);
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByRole('button', { name: /PSD 导出中/u }));
  expect(cancelPsdExport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /PSD 导出中/u }));
  fireEvent.click(screen.getByRole('button', { name: '取消导出' }));
  await waitFor(() => expect(cancelPsdExport).toHaveBeenCalledWith(expect.objectContaining({ libraryId: 'library', projectId: 'project', requestId: expect.any(String) })));
  expect(await screen.findByText('已取消导出')).toBeVisible();
});

it('recovers the failure details from the desktop without resubmitting the export', async () => {
  const exportProjectDesign = vi.fn();
  window.designhub = { exportProjectDesign, listPsdExports: vi.fn(async () => [{ libraryId: 'library', projectId: 'project', requestId: 'job', designId: design.id, title: design.title, progress: { stage: 'failed' as const, completed: 0, total: 1 }, error: 'PSD_TRANSPARENCY_REQUIRED' }]) };
  render(<PsdExportPanel locale="zh-CN" libraryId="library" store={createPsdExportStore()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('有效透明背景');
  expect(exportProjectDesign).not.toHaveBeenCalled();
});

it('lets the user retry when closing the desktop notification fails', async () => {
  const dismissPsdExport = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  window.designhub = {
    listPsdExports: async () => [{ libraryId: 'library', projectId: 'project', requestId: 'job', designId: design.id, title: design.title, progress: { stage: 'cancelled', completed: 0, total: 1 } }],
    dismissPsdExport,
  };
  render(<PsdExportPanel locale="zh-CN" libraryId="library" store={createPsdExportStore()} />);
  fireEvent.click(await screen.findByRole('button', { name: '完成' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('未能关闭，请重试');
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument());
});
