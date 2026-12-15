import { expect, it, vi } from 'vitest';
import { publishProjectChanged } from './project-events';

it('publishes project invalidations only to the trusted current library renderer', () => {
  const send = vi.fn();
  const sender = { mainFrame: { url: 'http://localhost:5173/' }, isDestroyed: () => false, send };
  const window = { isDestroyed: () => false, webContents: sender };
  const change = { libraryId: 'library', projectId: 'created-from-feishu' };
  publishProjectChanged(window as never, sender.mainFrame.url, 'foreign', change);
  publishProjectChanged(window as never, 'https://untrusted.test/', 'library', change);
  publishProjectChanged(null, sender.mainFrame.url, 'library', change);
  publishProjectChanged({ ...window, isDestroyed: () => true } as never, sender.mainFrame.url, 'library', change);
  publishProjectChanged({ ...window, webContents: { ...sender, isDestroyed: () => true } } as never, sender.mainFrame.url, 'library', change);
  expect(send).not.toHaveBeenCalled();
  publishProjectChanged(window as never, sender.mainFrame.url, 'library', change);
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith('project:changed', change);
});
