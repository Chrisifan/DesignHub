// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { initializeProjectLibrary } from '../../src/desktop/storage/project-library-store';
import { createWorkspaceBackupStore } from '../../src/desktop/storage/backup-store';
import { createAgentCheckpointStore } from '../../src/desktop/storage/agent-checkpoints';
import { createAgentRunStore } from '../../src/desktop/storage/agent-runs';
import { createAgentRunRuntime } from '../../src/features/agent/run-runtime';
import { createAgentMemoryStore } from '../../src/desktop/storage/agent-memory-store';
import { upsertProjectMemory } from '../../src/features/agent/project-memory';

it('backs up and restores project memory, runs and their recovery files together', async () => {
  const source = await mkdtemp(join(tmpdir(), 'agent-backup-source-'));
  const destination = await mkdtemp(join(tmpdir(), 'agent-backup-target-'));
  const restore = await mkdtemp(join(tmpdir(), 'agent-restore-'));
  const library = await initializeProjectLibrary(source);
  try {
    const scope = { libraryId: library.library.libraryId, projectId: 'project' };
    const store = createAgentRunStore(library);
    const runtime = createAgentRunRuntime({ tools: [], persist: store.save });
    const run = await runtime.submit({ ...scope, goal: 'Keep blue', steps: [] }); await runtime.flush();
    await createAgentMemoryStore(library).save(scope, upsertProjectMemory([], { ...scope, key: 'color', text: 'blue', kind: 'requirement', explicit: true, source: { messageId: run.id, quote: 'Keep blue' } }));
    await createAgentCheckpointStore(library).save('output-image', { base64: 'image' });
    const backup = createWorkspaceBackupStore(library);
    const artifact = await backup.createBackup({ destinationParentDirectory: destination });
    const restored = await backup.restoreBackup({ backupDirectory: artifact.directory, destinationParentDirectory: restore });
    expect(JSON.parse(await readFile(join(restored.directory, '.designhub', 'agent-runs', `${run.id}.json`), 'utf8')).goal).toBe('Keep blue');
    expect(await readFile(join(restored.directory, '.designhub', 'agent-memory', 'project.json'), 'utf8')).toContain('blue');
    expect(await readFile(join(restored.directory, '.designhub', 'agent-checkpoints', 'output-image.json'), 'utf8')).toContain('image');
  } finally { library.close(); await Promise.all([source, destination, restore].map((path) => rm(path, { recursive: true, force: true }))); }
});
