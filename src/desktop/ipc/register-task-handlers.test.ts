import { expect, it, vi } from 'vitest';
import { registerTaskHandlers } from './register-task-handlers';

it('registers task inspection and repair with the current trusted context', async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const mainFrame = { url: 'http://localhost:5173/' };
  const webContents = { mainFrame, getURL: () => mainFrame.url };
  const repairTasks = vi.fn(async () => ({ findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [] }));
  registerTaskHandlers({
    ipc: { handle: (channel, handler) => handlers.set(channel, handler) },
    getWindow: () => ({ webContents } as never), getTrustedUrl: () => mainFrame.url,
    getLibrary: () => ({ library: { libraryId: 'library', openMode: 'writable' } } as never),
    loadTasks: async () => [], repairTasks,
  });
  expect(handlers.has('task:repair')).toBe(true);
  await expect(handlers.get('task:repair')?.({ sender: webContents, senderFrame: mainFrame }, { libraryId: 'library' })).resolves.toMatchObject({ findings: [] });
  expect(repairTasks).toHaveBeenCalledWith(expect.anything(), undefined, undefined);
});
