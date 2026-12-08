import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ExportSettings } from './ExportSettings';

const original = window.designhub;
afterEach(() => { window.designhub = original; });

it('shows the saved directory and saves a changed folder immediately', async () => {
  const chooseExportDirectory = vi.fn(async () => '/Users/me/新导出');
  window.designhub = { loadExportDirectory: async () => '/Users/me/Exports', chooseExportDirectory };
  render(<ExportSettings locale="zh-CN" />);
  expect(await screen.findByText('/Users/me/Exports')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: '更改导出目录' }));
  expect(await screen.findByText('/Users/me/新导出')).toBeVisible();
  expect(screen.getByRole('status')).toHaveTextContent('已保存');
  expect(chooseExportDirectory).toHaveBeenCalledOnce();
});

it('keeps the current directory on cancellation and reports a failed save', async () => {
  const chooseExportDirectory = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('denied'));
  window.designhub = { loadExportDirectory: async () => '/Exports', chooseExportDirectory };
  render(<ExportSettings locale="en" />);
  await screen.findByText('/Exports');
  fireEvent.click(screen.getByRole('button', { name: 'Change export folder' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Change export folder' })).toBeEnabled());
  expect(screen.getByText('/Exports')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Change export folder' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
  expect(screen.getByText('/Exports')).toBeVisible();
});
