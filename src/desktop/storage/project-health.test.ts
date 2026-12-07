// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { initializeProjectLibrary } from './project-library-store';
import { createProjectStore, inspectProjectStorage, rebuildProjectIndex } from './project-store';
const directories: string[] = [];
afterEach(async () => { for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true }); });
const fixture = async () => {
  const path = await mkdtemp(join(tmpdir(), 'health-library-')); directories.push(path);
  const library = await initializeProjectLibrary(path);
  return { path, library, store: createProjectStore(library) };
};
it('detects malformed trash without changing files or breaking inspection of the index', async () => {
  const { path, library, store } = await fixture();
  try {
    const project = await store.createProjectContainer({ libraryId: library.library.libraryId, operationId: 'trash-health', name: 'Trash' });
    await store.moveProjectToTrash({ libraryId: library.library.libraryId, projectId: project.projectId });
    const metadata = join(path, 'trash', project.projectId, '.designhub-trash.json');
    await writeFile(metadata, '{broken');
    const report = inspectProjectStorage(library);
    expect(report.findings).toContainEqual(expect.objectContaining({ code: 'INVALID_TRASH_PROJECT_METADATA', subject: project.projectId, repair: 'isolate-trash' }));
    expect(report.findings.some((item) => ['PROJECT_INDEX_OK', 'PROJECT_INDEX_STALE'].includes(item.code))).toBe(true);
    expect(await readFile(metadata, 'utf8')).toBe('{broken');
  } finally { library.close(); }
});
it('rebuilds a corrupt derived index while retaining its original bytes', async () => {
  const { path, library, store } = await fixture();
  try {
    const project = await store.createProjectContainer({ libraryId: library.library.libraryId, operationId: 'index-health', name: 'Healthy' });
    const index = join(path, '.designhub', 'project-index.sqlite');
    await writeFile(index, 'damaged index');
    expect(inspectProjectStorage(library).findings).toContainEqual(expect.objectContaining({ code: 'PROJECT_INDEX_CORRUPT', repair: 'rebuild-index' }));
    const backup = rebuildProjectIndex(library);
    expect(await readFile(backup!, 'utf8')).toBe('damaged index');
    expect(await store.listActiveProjects()).toMatchObject([{ projectId: project.projectId }]);
  } finally { library.close(); }
});
it('detects an operation mapping conflict that blocks ordinary project listing', async () => {
  const { path, library, store } = await fixture();
  const { default: Database } = await import('better-sqlite3');
  try {
    await store.createProjectContainer({ libraryId: library.library.libraryId, operationId: 'mapping-conflict', name: 'Project' });
    const database = new Database(join(path, '.designhub', 'project-index.sqlite'));
    database.prepare('UPDATE project_operations SET project_id = ? WHERE operation_id = ?').run('other', 'mapping-conflict'); database.close();
    await expect(store.listActiveProjects()).rejects.toThrow('INDEX_MANIFEST_CONFLICT');
    const finding = inspectProjectStorage(library).findings.find((item) => item.code === 'PROJECT_INDEX_STALE');
    expect(finding?.repair).toBe('rebuild-index');
    rebuildProjectIndex(library);
    await expect(store.listActiveProjects()).resolves.toHaveLength(1);
  } finally { library.close(); }
});
