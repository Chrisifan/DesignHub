// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAgentRunRuntime } from '../../features/agent/run-runtime';
import type { TaskRecord } from '../../features/tasks/state';
import { createAgentCheckpointStore } from './agent-checkpoints';
import { initializeProjectLibrary } from './project-library-store';
import { reconcileAgentRecovery } from './agent-recovery';

it('retains task and run recovery files across states and reports only missing durable references', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'designhub-reconcile-'));
  const workspace = await initializeProjectLibrary(directory);
  const store = createAgentCheckpointStore(workspace);
  const runtime = createAgentRunRuntime({ persist: async () => undefined, tools: [] });
  try {
    const input = { libraryId: workspace.library.libraryId, projectId: 'project', goal: 'Create an image', steps: [] };
    const submitted = await runtime.submit(input);
    await runtime.flush();
    const run = runtime.get(submitted.id)!;
    const empty = { ...run, id: 'empty-run' };
    run.steps.push({ id: 'save', tool: 'export-image', params: {}, dependsOn: [], state: 'running', attempt: 1 });
    const receipt = 'export-' + createHash('sha256').update(run.id).update(Buffer.from([0])).update('save').digest('hex').slice(0, 48);
    const ids = ['drawing-input', 'image-output', 'slot-output', 'evidence-' + run.id, receipt];
    for (const id of [...ids, 'unused-output']) {
      await store.save(id, { id });
      await utimes(join(directory, '.designhub', 'agent-checkpoints', id + '.json'), new Date(0), new Date(0));
    }
    const task: TaskRecord = { id: 'draw', requestId: 'draw', state: 'unknown', attempt: 1, cancelRequested: false,
      preparation: { kind: 'drawing', inputId: 'drawing-input', completed: true },
      imageCheckpoint: { id: 'image-output', stage: 'generated', designIds: [] },
      generationSlots: [{ id: 'image-4', state: 'failed', direction: 'poster', attempt: 1, checkpoint: { id: 'slot-output', designId: 'design', stage: 'ready', cost: null } }],
    };
    const missing = { ...task, id: 'next', state: 'running' as const, preparation: { ...task.preparation!, inputId: 'missing-input' } };
    const report = await reconcileAgentRecovery(workspace, [task, missing], [run, empty]);
    expect(report).toEqual({ retainedIds: ids.sort(), removedIds: ['unused-output'], missingIds: ['missing-input'] });
    expect(task.state).toBe('unknown');
    expect(missing.state).toBe('running');
  } finally { await runtime.shutdown(); workspace.close(); await rm(directory, { recursive: true, force: true }); }
});
