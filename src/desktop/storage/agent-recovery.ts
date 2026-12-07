import { createHash } from 'node:crypto';
import type { AgentRun } from '../../features/agent/run-model';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { TaskRecord } from '../../features/tasks/state';
import { createAgentCheckpointStore, type CheckpointReconciliation } from './agent-checkpoints';

export const reconcileAgentRecovery = async (
  workspace: ProjectLibraryHandle,
  tasks: readonly TaskRecord[],
  runs: readonly AgentRun[],
): Promise<CheckpointReconciliation> => {
  const required = new Set<string>();
  const possible = new Set<string>();
  for (const task of tasks) {
    if (task.preparation) required.add(task.preparation.inputId);
    if (task.imageCheckpoint) required.add(task.imageCheckpoint.id);
    for (const slot of task.generationSlots ?? []) if (slot.checkpoint) required.add(slot.checkpoint.id);
  }
  for (const run of runs) {
    if (run.libraryId !== workspace.library.libraryId) throw new Error('AGENT_RUN_SCOPE_INVALID');
    // A completed side effect may precede the parent run's next persistence boundary.
    const evidence = 'evidence-' + run.id;
    possible.add(evidence);
    for (const artifact of run.artifacts) {
      if (artifact.kind === 'evidence') required.add(evidence);
      if (artifact.kind === 'export' && artifact.exportId) required.add(artifact.exportId);
    }
    for (const step of run.steps) {
      if ((step.tool === 'read-web' || step.tool === 'search-web') && step.state === 'completed') required.add(evidence);
      if (step.tool === 'export-image') {
        const digest = createHash('sha256').update(run.id).update(Buffer.from([0])).update(step.id).digest('hex');
        possible.add('export-' + digest.slice(0, 48));
      }
    }
  }
  const report = await createAgentCheckpointStore(workspace).reconcile({ referencedIds: [...required, ...possible] });
  return { ...report, missingIds: report.missingIds.filter((id) => required.has(id)) };
};
