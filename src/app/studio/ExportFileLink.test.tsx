import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ExportFileLink } from './ExportFileLink';

afterEach(() => { window.designhub = {}; });

it('labels exported files by format and offers open, reveal and copy actions', async () => {
  const openExportedFile = vi.fn(async () => true);
  const revealExportedFile = vi.fn(async () => true);
  const copyExportedFile = vi.fn(async () => true);
  window.designhub = { openExportedFile, revealExportedFile, copyExportedFile };
  const scope = { libraryId: 'library', projectId: 'project', path: '/Exports/formelier-image-very-long-identifier.psd' };
  render(<ExportFileLink {...scope} locale="zh-CN" />);
  const link = screen.getByRole('link', { name: '分层 PSD' });
  expect(link).not.toHaveTextContent('very-long-identifier');
  fireEvent.click(link);
  await waitFor(() => expect(openExportedFile).toHaveBeenCalledWith(scope));
  fireEvent.contextMenu(link, { clientX: 50, clientY: 60 });
  fireEvent.click(screen.getByRole('menuitem', { name: '在文件夹中显示' }));
  await waitFor(() => expect(revealExportedFile).toHaveBeenCalledWith(scope));
  fireEvent.contextMenu(link, { clientX: 50, clientY: 60 });
  fireEvent.click(screen.getByRole('menuitem', { name: '复制到剪贴板' }));
  await waitFor(() => expect(copyExportedFile).toHaveBeenCalledWith(scope));
});
