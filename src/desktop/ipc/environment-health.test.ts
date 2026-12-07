import { expect, it, vi } from 'vitest';
import { registerEnvironmentHealthHandlers } from './environment-health';
it('rejects untrusted, cross-library and malformed requests before reaching health services', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const mainFrame = { url: 'file:///app/index.html' };
  const window = { webContents: { mainFrame, getURL: () => mainFrame.url } };
  const event = { sender: window.webContents, senderFrame: mainFrame };
  const run = vi.fn(async () => ({ findings: [] }));
  registerEnvironmentHealthHandlers({ ipc: { handle: (channel, handler) => handlers.set(channel, handler) }, getWindow: () => window as never, getTrustedUrl: () => mainFrame.url, getLibrary: () => ({ library: { libraryId: 'library', openMode: 'writable' } }) as never, run: run as never });
  const handle = handlers.get('environment:health')!;
  for (const input of [null, { libraryId: 'foreign' }, { libraryId: 'library', path: '/private' }, { libraryId: 'library', repairIds: [''] }, { libraryId: 'library', repairIds: new Array(501).fill('a') }]) await expect(handle(event, input)).resolves.toBeNull();
  await expect(handle({ ...event, senderFrame: { url: 'file:///evil.html' } }, { libraryId: 'library' })).resolves.toBeNull();
  expect(run).not.toHaveBeenCalled();
  await handle(event, { libraryId: 'library' });
  expect(run).toHaveBeenLastCalledWith({ libraryId: 'library' });
  await handle(event, { libraryId: 'library', repairIds: ['index', 'index'] });
  expect(run).toHaveBeenLastCalledWith({ libraryId: 'library', repairIds: ['index'] });
});
