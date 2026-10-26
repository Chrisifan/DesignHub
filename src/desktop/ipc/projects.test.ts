import { expect, it, vi } from 'vitest';

import {
  addProjectDesignsHandler,
  listTrashedProjectsHandler,
  duplicateProjectHandler,
  moveProjectToTrashHandler,
  purgeProjectFromTrashHandler,
  projectListTrashChannel,
  projectDuplicateChannel,
  projectPurgeTrashChannel,
  projectRestoreTrashChannel,
  projectTrashChannel,
  restoreProjectFromTrashHandler,
  saveProjectCanvasLayoutHandler,
  updateProjectMetadataHandler,
} from './projects';

it('accepts reference designs and atomic layout updates, rejecting invalid kinds or layouts before storage', async () => {
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1', openMode: 'writable' } } as never;
  const design = { id: 'reference', projectId: 'project-1', assetId: 'asset-1', sourceTaskId: 'asset-1', title: 'Reference', width: 800, height: 600, kind: 'reference', createdAt: '2026-10-21T00:00:00Z' };
  const canvasLayout = { viewport: { zoom: 1, offsetX: 0, offsetY: 0 }, nodes: { reference: { x: 0, y: 0 } }, selectedDesignIds: ['reference'] };
  const add = vi.fn(async () => [design] as never);
  const handler = addProjectDesignsHandler(window as never, trustedUrl, () => workspace, add);
  const input = { libraryId: 'workspace-1', projectId: 'project-1', designs: [design], canvasLayout };
  await expect(handler(event as never, input)).resolves.toEqual([design]);
  await expect(handler(event as never, { ...input, designs: [{ ...design, kind: 'other' }] })).resolves.toBeNull();
  await expect(handler(event as never, { ...input, canvasLayout: { ...canvasLayout, viewport: { zoom: 0 } } })).resolves.toBeNull();
  expect(add).toHaveBeenCalledOnce();
  expect(add).toHaveBeenCalledWith(workspace, input);
});

const createFixture = () => {
  const mainFrame = { url: 'file:///app/index.html' };
  const window = { webContents: { mainFrame, getURL: () => mainFrame.url } };
  const event = { sender: window.webContents, senderFrame: mainFrame };
  return { window, event, trustedUrl: mainFrame.url };
};

it('exposes trusted trash list, move, restore and purge channels', async () => {
  expect(projectListTrashChannel).toBe('project:list-trash');
  expect(projectTrashChannel).toBe('project:trash');
  expect(projectRestoreTrashChannel).toBe('project:restore-trash');
  expect(projectPurgeTrashChannel).toBe('project:purge-trash');
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1' } } as never;
  const list = vi.fn(async () => [{ projectId: 'project-1', originalRelativePath: 'projects/project-1', deletedAt: '2026-09-12T00:00:00.000Z' }]);
  const move = vi.fn(async () => ({ projectId: 'project-1', originalRelativePath: 'projects/project-1', deletedAt: '2026-09-12T00:00:00.000Z' }));
  const restore = vi.fn(async () => ({ projectId: 'project-1', restoredRelativePath: 'projects/project-1' }));
  const purge = vi.fn(async () => undefined);

  await expect(listTrashedProjectsHandler(window as never, trustedUrl, () => workspace, list)(event as never, 'workspace-1')).resolves.toHaveLength(1);
  await expect(moveProjectToTrashHandler(window as never, trustedUrl, () => workspace, move)(event as never, { libraryId: 'workspace-1', projectId: 'project-1' })).resolves.toMatchObject({ projectId: 'project-1' });
  await expect(restoreProjectFromTrashHandler(window as never, trustedUrl, () => workspace, restore)(event as never, { libraryId: 'workspace-1', projectId: 'project-1' })).resolves.toMatchObject({ projectId: 'project-1' });
  await expect(purgeProjectFromTrashHandler(window as never, trustedUrl, () => workspace, purge)(event as never, { libraryId: 'workspace-1', projectId: 'project-1' })).resolves.toBe(true);
  expect(list).toHaveBeenCalledOnce();
  expect(move).toHaveBeenCalledOnce();
  expect(restore).toHaveBeenCalledOnce();
  expect(purge).toHaveBeenCalledOnce();
});

it('gates project duplication on the active trusted workspace', async () => {
  expect(projectDuplicateChannel).toBe('project:duplicate');
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1' } } as never;
  const duplicate = vi.fn(async () => ({ projectId: 'project-copy' }));
  await expect(duplicateProjectHandler(window as never, trustedUrl, () => workspace, duplicate)(event as never, {
    libraryId: 'workspace-1', sourceProjectId: 'project-1', operationId: 'copy-1', name: 'Copy',
  })).resolves.toEqual({ projectId: 'project-copy' });
  await expect(duplicateProjectHandler(window as never, trustedUrl, () => workspace, duplicate)(event as never, {
    libraryId: 'workspace-1', sourceProjectId: 'project-1', operationId: '',
  })).resolves.toBeNull();
  expect(duplicate).toHaveBeenCalledOnce();
});

it('rejects malformed or untrusted trash requests before storage', async () => {
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1' } } as never;
  const list = vi.fn(async () => []);
  const move = vi.fn(async () => ({ projectId: 'project-1', originalRelativePath: 'projects/project-1', deletedAt: '2026-09-12T00:00:00.000Z' }));
  const untrustedEvent = { ...event, senderFrame: { url: 'file:///app/evil.html' } };

  await expect(listTrashedProjectsHandler(window as never, trustedUrl, () => workspace, list)(event as never, '')).resolves.toBeNull();
  await expect(moveProjectToTrashHandler(window as never, trustedUrl, () => workspace, move)(event as never, { libraryId: 'workspace-1', projectId: '' })).resolves.toBeNull();
  await expect(moveProjectToTrashHandler(window as never, trustedUrl, () => workspace, move)(untrustedEvent as never, { libraryId: 'workspace-1', projectId: 'project-1' })).resolves.toBeNull();
  expect(list).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
});

it('passes a complete canvas layout selection through the trusted save boundary', async () => {
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1', openMode: 'writable' } } as never;
  const layout = {
    viewport: { zoom: 0.75, offsetX: 12, offsetY: 24 },
    nodes: { 'design-1': { x: 40, y: 60 } },
    selectedDesignIds: ['design-1'],
  };
  const save = vi.fn(async () => layout);
  const handler = saveProjectCanvasLayoutHandler(window as never, trustedUrl, () => workspace, save);

  await expect(handler(event as never, { libraryId: 'workspace-1', projectId: 'project-1', layout })).resolves.toEqual(layout);
  await expect(handler(event as never, {
    libraryId: 'workspace-1',
    projectId: 'project-1',
    layout: { ...layout, selectedDesignIds: 'design-1' },
  })).resolves.toBeNull();
  expect(save).toHaveBeenCalledOnce();
});

it('allows bounded category metadata updates and rejects unknown metadata keys', async () => {
  const { window, event, trustedUrl } = createFixture();
  const workspace = { library: { libraryId: 'workspace-1', openMode: 'writable' } } as never;
  const metadata = { projectId: 'project-1', name: 'Project', category: 'Campaign' };
  const update = vi.fn(async () => metadata as never);
  const handler = updateProjectMetadataHandler(window as never, trustedUrl, () => workspace, update);
  await expect(handler(event as never, { libraryId: 'workspace-1', projectId: 'project-1', patch: { category: 'Campaign' } })).resolves.toEqual(metadata);
  await expect(handler(event as never, { libraryId: 'workspace-1', projectId: 'project-1', patch: { archived: true } })).resolves.toBeNull();
  await expect(handler(event as never, { libraryId: 'workspace-1', projectId: 'project-1', patch: { category: 'x'.repeat(81) } })).resolves.toBeNull();
  expect(update).toHaveBeenCalledOnce();
});
