// @vitest-environment node
import { mkdtemp, rm, symlink } from 'node:fs/promises';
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
