// @vitest-environment node
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from './project-library-store';
import { createAgentMemoryStore } from './agent-memory-store';
import { upsertProjectMemory } from '../../features/agent/project-memory';

it('persists source-linked memory through reopen and serializes concurrent changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-memory-'));
  let library = await initializeProjectLibrary(root);
  const scope = { libraryId: library.library.libraryId, projectId: 'project' };
  try {
    const store = createAgentMemoryStore(library);
    await Promise.all(['headline', 'palette'].map((key) => store.mutate(scope, (entries) => upsertProjectMemory(entries, { ...scope, key, text: key, kind: 'requirement', explicit: true, source: { messageId: `turn-${key}`, quote: key } }))));
    expect((await store.load(scope)).map((entry) => entry.key)).toEqual(['headline', 'palette']);
    library.close();
    library = await openProjectLibrary(root);
    const reopened = createAgentMemoryStore(library);
    expect((await reopened.load(scope)).map((entry) => entry.key)).toEqual(['headline', 'palette']);
    await expect(reopened.load({ ...scope, libraryId: 'other' })).rejects.toThrow('PROJECT_MEMORY_SCOPE_INVALID');
    await expect(reopened.load({ ...scope, projectId: '../outside' })).rejects.toThrow('PROJECT_MEMORY_SCOPE_INVALID');
    expect(await reopened.load({ ...scope, projectId: 'other' })).toEqual([]);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('rejects corrupted data and symlinked files without rewriting either', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-memory-'));
  const library = await initializeProjectLibrary(root);
  const scope = { libraryId: library.library.libraryId, projectId: 'project' };
  try {
    const store = createAgentMemoryStore(library);
    await store.save(scope, []);
    const path = join(root, '.designhub', 'agent-memory', 'project.json');
    await writeFile(path, '{corrupt');
    await expect(store.load(scope)).rejects.toThrow('PROJECT_MEMORY_STORE_INVALID');
    expect(await readFile(path, 'utf8')).toBe('{corrupt');
    await symlink(path, join(root, '.designhub', 'agent-memory', 'linked.json'));
    await expect(store.load({ ...scope, projectId: 'linked' })).rejects.toThrow('PROJECT_MEMORY_PATH_INVALID');
    await expect(store.save({ ...scope, projectId: 'linked' }, [])).rejects.toThrow('PROJECT_MEMORY_PATH_INVALID');
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});
