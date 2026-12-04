import { expect, it, vi } from 'vitest';

import { exportProjectDesignHandler } from './export';

const makeFixture = (url: string) => {
  const mainFrame = { url };
  const webContents = { mainFrame, getURL: () => url };
  return { event: { sender: webContents, senderFrame: mainFrame }, window: { webContents } };
};

it('exports only from the active trusted workspace and returns the selected path', async () => {
  const fixture = makeFixture('http://localhost:5173/?preview=1');
  const workspace = { library: { libraryId: 'workspace-1' } };
  const exportScene = vi.fn(async () => ({ path: '/tmp/poster.png', sha256: 'abc' }));
  const handler = exportProjectDesignHandler(fixture.window, 'http://localhost:5173/?preview=1', () => workspace as never, exportScene);
  await expect(handler(fixture.event, { libraryId: 'workspace-1', projectId: 'project-1', designId: 'design-1', format: 'png', scene: { id: 'scene-1' }, archiveCopy: true })).resolves.toEqual({ path: '/tmp/poster.png', sha256: 'abc' });
  expect(exportScene).toHaveBeenCalledWith(workspace, expect.objectContaining({ projectId: 'project-1', designId: 'design-1', format: 'png' }));
  expect(exportScene).toHaveBeenCalledWith(workspace, expect.objectContaining({ archiveCopy: true }));
  await expect(handler(fixture.event, { libraryId: 'workspace-2', projectId: 'project-1', designId: 'design-1', format: 'png', scene: { id: 'scene-1' } })).resolves.toBeNull();
});

it('accepts PSD only with a valid scene and progress request identity', async () => {
  const fixture = makeFixture('http://localhost:5173'); const workspace = { library: { libraryId: 'workspace-1' } };
  const exportScene = vi.fn(async () => ({ path: '/tmp/poster.psd', sha256: 'abc' }));
  const handler = exportProjectDesignHandler(fixture.window, 'http://localhost:5173', () => workspace as never, exportScene);
  const input = { libraryId: 'workspace-1', projectId: 'project-1', designId: 'design', format: 'psd', requestId: 'request', scene: { version: 1, id: 'design', width: 100, height: 100, layers: [] } };
  await expect(handler(fixture.event, input)).resolves.toMatchObject({ path: '/tmp/poster.psd' });
  await expect(handler(fixture.event, { ...input, requestId: undefined })).resolves.toBeNull();
  await expect(handler(fixture.event, { ...input, scene: { ...input.scene, width: Infinity } })).resolves.toBeNull();
  expect(exportScene).toHaveBeenCalledOnce();
});
