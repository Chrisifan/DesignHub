import { expect, it, vi } from 'vitest';
import { repairTasksHandler } from './tasks';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';

const fixture = (openMode: 'writable' | 'read-only' = 'writable') => {
  const url = 'http://localhost:5173/';
  const mainFrame = { url };
  const webContents = { mainFrame, getURL: () => url };
  const workspace: ProjectLibraryHandle = { library: { libraryId: 'library', directory: '/library', formatVersion: 1, openMode }, close: () => undefined };
  const report = { findings: [], repairedTaskIds: [], deletedTaskIds: [], skippedTaskIds: [] };
  const repair = vi.fn(async () => report);
  const handler = repairTasksHandler({ webContents }, url, () => workspace, repair);
  return { handler, repair, report, event: { sender: webContents, senderFrame: mainFrame } };
};

it('allows a trusted inspection and selected repair in the active library', async () => {
  const { handler, repair, report, event } = fixture();
  await expect(handler(event, { libraryId: 'library' })).resolves.toEqual(report);
  expect(repair).toHaveBeenLastCalledWith(expect.objectContaining({ library: expect.objectContaining({ libraryId: 'library' }) }), undefined, undefined);
  await expect(handler(event, { libraryId: 'library', repairTaskIds: ['task'] })).resolves.toEqual(report);
  expect(repair).toHaveBeenLastCalledWith(expect.anything(), ['task'], undefined);
  await handler(event, { libraryId: 'library', repairTaskIds: ['task', 'task'] });
  expect(repair).toHaveBeenLastCalledWith(expect.anything(), ['task'], undefined);
});

it('rejects untrusted frames, foreign libraries, and malformed repair requests', async () => {
  const { handler, repair, event } = fixture();
  for (const input of [null, { libraryId: 'other' }, { libraryId: 'library', repairTaskIds: 'task' }, { libraryId: 'library', repairTaskIds: [''] }, { libraryId: 'library', repairTaskIds: new Array(501).fill('task') }, { libraryId: 'library', now: 0 }]) {
    await expect(handler(event, input)).resolves.toBeNull();
  }
  await expect(handler({ ...event, senderFrame: { url: 'http://evil.invalid' } }, { libraryId: 'library' })).resolves.toBeNull();
  expect(repair).not.toHaveBeenCalled();
});

it('allows inspection but rejects mutations for a read-only library', async () => {
  const { handler, repair, report, event } = fixture('read-only');
  await expect(handler(event, { libraryId: 'library' })).resolves.toEqual(report);
  await expect(handler(event, { libraryId: 'library', repairTaskIds: ['task'] })).resolves.toBeNull();
  expect(repair).toHaveBeenCalledTimes(1);
});

it('propagates a persistence failure without reporting repair success', async () => {
  const { handler, repair, event } = fixture();
  repair.mockRejectedValueOnce(new Error('DISK_FULL'));
  await expect(handler(event, { libraryId: 'library', repairTaskIds: ['task'] })).rejects.toThrow('DISK_FULL');
});


it('accepts explicit deletion and rejects unsupported actions', async () => {
  const { handler, repair, event } = fixture();
  await handler(event, { libraryId: 'library', repairTaskIds: ['stale'], action: 'delete' });
  expect(repair).toHaveBeenCalledExactlyOnceWith(expect.anything(), ['stale'], 'delete');
  for (const input of [{ libraryId: 'library', action: 'delete' }, { libraryId: 'library', repairTaskIds: ['stale'], action: 'retry' }]) {
    await expect(handler(event, input)).resolves.toBeNull();
  }
  expect(repair).toHaveBeenCalledOnce();
});
