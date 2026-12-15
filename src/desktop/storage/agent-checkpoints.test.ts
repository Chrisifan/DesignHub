// @vitest-environment node
import { readFile, writeFile, lstat, mkdtemp, readdir, rename, rm, symlink, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeProjectLibrary, openProjectLibrary } from './project-library-store';
import { createAgentCheckpointStore } from './agent-checkpoints';

it('restores binary preparation inputs after reopening and rejects escaped or symlinked recovery files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-checkpoints-'));
  let library = await initializeProjectLibrary(root);
  try {
    const store = createAgentCheckpointStore(library);
    await store.save('input-test', { attachments: [{ bytes: new Uint8Array([1, 2, 3]) }, { bytes: Buffer.from([4, 5, 6]) }], message: 'draw' });
    library.close();
    library = await openProjectLibrary(root);
    const reopened = createAgentCheckpointStore(library);
    expect(await reopened.load('input-test')).toEqual({ attachments: [{ bytes: new Uint8Array([1, 2, 3]) }, { bytes: new Uint8Array([4, 5, 6]) }], message: 'draw' });
    await expect(reopened.load('../input-test')).rejects.toThrow('INVALID_CHECKPOINT_ID');
    await symlink(join(root, '.designhub', 'agent-checkpoints', 'input-test.json'), join(root, '.designhub', 'agent-checkpoints', 'linked.json'));
    await expect(reopened.load('linked')).rejects.toThrow('INVALID_CHECKPOINT_PATH');
    await expect(reopened.load('missing')).rejects.toThrow('TASK_CHECKPOINT_MISSING');
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('retains referenced and recent checkpoints and reports missing references without reading image data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-checkpoint-gc-'));
  const library = await initializeProjectLibrary(root);
  const store = createAgentCheckpointStore(library);
  try {
    const directory = join(root, '.designhub', 'agent-checkpoints');
    const now = Math.floor(Date.now() / 1000) * 1000;
    const cutoff = new Date(now - 7 * 86400000);
    for (const id of ['referenced', 'old-orphan', 'boundary', 'recent']) await store.save(id, { data: id });
    for (const id of ['referenced', 'old-orphan']) await utimes(join(directory, id + '.json'), new Date(0), new Date(0));
    await utimes(join(directory, 'boundary.json'), cutoff, cutoff);
    await symlink(join(directory, 'referenced.json'), join(directory, 'linked.json'));
    expect(await store.reconcile({ referencedIds: ['missing', 'referenced', 'missing', 'linked'], now })).toEqual({
      retainedIds: ['boundary', 'recent', 'referenced'], removedIds: ['old-orphan'], missingIds: ['linked', 'missing'],
    });
    expect((await lstat(join(directory, 'linked.json'))).isSymbolicLink()).toBe(true);
    expect(await store.load('referenced')).toEqual({ data: 'referenced' });
    await expect(store.load('old-orphan')).rejects.toThrow('TASK_CHECKPOINT_MISSING');
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('keeps old orphans when cleanup is disabled and when the library is read-only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-checkpoint-read-'));
  const library = await initializeProjectLibrary(root);
  try {
    const store = createAgentCheckpointStore(library);
    await store.save('old', 'saved');
    await utimes(join(root, '.designhub', 'agent-checkpoints', 'old.json'), new Date(0), new Date(0));
    expect(await store.reconcile({ referencedIds: [], cleanup: false })).toEqual({ retainedIds: ['old'], removedIds: [], missingIds: [] });
    const reader = await openProjectLibrary(root);
    try {
      expect(reader.library.openMode).toBe('read-only');
      expect(await createAgentCheckpointStore(reader).reconcile({ referencedIds: [], cleanup: true })).toEqual({ retainedIds: ['old'], removedIds: [], missingIds: [] });
    } finally { reader.close(); }
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});

it('rejects a linked internal directory before creating any checkpoint files or folders', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-checkpoint-parent-'));
  const outside = await mkdtemp(join(tmpdir(), 'designhub-checkpoint-external-'));
  const library = await initializeProjectLibrary(root);
  try {
    const store = createAgentCheckpointStore(library);
    await rename(join(root, '.designhub'), join(root, 'original'));
    await symlink(outside, join(root, '.designhub'));
    await expect(store.save('output', {})).rejects.toThrow('INVALID_CHECKPOINT_PATH');
    expect(await readdir(outside)).toEqual([]);
    await expect(store.reconcile({ referencedIds: [] })).rejects.toThrow('INVALID_CHECKPOINT_PATH');
  } finally { library.close(); await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});


it('quarantines invalid evidence bytes intact and leaves read-only checkpoints untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-evidence-quarantine-'));
  const writer = await initializeProjectLibrary(root);
  let reader: Awaited<ReturnType<typeof openProjectLibrary>> | undefined;
  try {
    const store = createAgentCheckpointStore(writer);
    await store.save('evidence-test', { invalid: true });
    const directory = join(root, '.designhub', 'agent-checkpoints');
    const path = join(directory, 'evidence-test.json');
    await writeFile(path, '{broken-json');
    reader = await openProjectLibrary(root);
    expect(reader.library.openMode).toBe('read-only');
    expect(await createAgentCheckpointStore(reader).quarantine('evidence-test')).toBe(false);
    expect(await readFile(path, 'utf8')).toBe('{broken-json');
    reader.close(); reader = undefined;
    expect(await store.quarantine('evidence-test')).toBe(true);
    const name = (await readdir(directory)).find(name => name.startsWith('evidence-test.json.corrupt-'))!;
    expect(await readFile(join(directory, name), 'utf8')).toBe('{broken-json');
    await expect(store.load('evidence-test')).rejects.toThrow('TASK_CHECKPOINT_MISSING');
  } finally { reader?.close(); writer.close(); await rm(root, { recursive: true, force: true }); }
});


it('quarantines an invalid checkpoint symlink as an entry without modifying its target', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-evidence-link-'));
  const library = await initializeProjectLibrary(root);
  try {
    const store = createAgentCheckpointStore(library); await store.save('healthy', { source: 'retained' });
    const directory = join(root, '.designhub', 'agent-checkpoints');
    const target = join(directory, 'healthy.json'); await symlink(target, join(directory, 'invalid.json'));
    expect(await store.quarantine('invalid')).toBe(true);
    expect(await store.load('healthy')).toEqual({ source: 'retained' });
    const moved = (await readdir(directory)).find(name => name.startsWith('invalid.json.corrupt-'))!;
    expect((await lstat(join(directory, moved))).isSymbolicLink()).toBe(true);
  } finally { library.close(); await rm(root, { recursive: true, force: true }); }
});
