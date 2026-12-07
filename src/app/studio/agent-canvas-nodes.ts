import type { AgentRun } from '../../features/agent/run-model';
import type { ProjectDesign } from '../../features/projects/metadata';
import { imageTools } from '../../features/image-tools/target';
import type { DesignDimensions } from './ProjectCanvasStage';

const imageOperations = new Set<string>(['generate-image', 'edit-image', ...imageTools]);
const dimension = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;

/** Run-owned placeholders exist before child task polling and keep a stable result node. */
export const agentCanvasNodes = (runs: readonly AgentRun[], designs: readonly ProjectDesign[], libraryId: string | undefined, projectId: string) => {
  const pending: DesignDimensions[] = [];
  const nodeIds: Record<string, string> = {};
  const taskIds = new Set<string>();
  for (const run of runs) {
    if (run.libraryId !== libraryId || run.projectId !== projectId) continue;
    for (const step of run.steps) {
      if (!imageOperations.has(step.tool)) continue;
      step.taskIds?.forEach((id) => taskIds.add(id));
      const id = `agent-${run.id}-${step.id}`;
      const artifact = run.artifacts.find((entry) => entry.kind === 'image' && entry.sourceStepId === step.id);
      const result = designs.find((design) => design.kind !== 'reference' && (artifact?.assetId === design.assetId || step.taskIds?.includes(design.sourceTaskId)));
      if (result) { nodeIds[result.id] = id; continue; }
      const unresolved = step.state === 'unknown';
      const active = run.state === 'running' && (step.state === 'running' || step.state === 'pending' && !run.pendingGuidance);
      const publishing = step.state === 'completed' && Boolean(artifact);
      if (!active && !unresolved && !publishing) continue;
      const params = step.params;
      const sourceArtifact = run.artifacts.find((entry) => entry.kind === 'image' && (typeof params.sourceArtifactId === 'string' && entry.id === params.sourceArtifactId || typeof params.sourceStepId === 'string' && entry.sourceStepId === params.sourceStepId));
      const source = designs.find((design) => design.assetId === (params.sourceAssetId ?? sourceArtifact?.assetId));
      // A future edit waits for its source so an arbitrary ratio is never reserved.
      if (step.tool !== 'generate-image' && !source) continue;
      let width = dimension(params.width, source?.width ?? 1080);
      let height = dimension(params.height, source?.height ?? 1440);
      const toolParams = params.toolParams && typeof params.toolParams === 'object' ? params.toolParams as Record<string, unknown> : {};
      if (step.tool === 'resize' || step.tool === 'smart-crop') { width = dimension(toolParams.width, width); height = dimension(toolParams.height, height); }
      if (step.tool === 'upscale') { width *= dimension(toolParams.scale, 1); height *= dimension(toolParams.scale, 1); }
      if (step.tool === 'expand') { width += Number(toolParams.left ?? 0) + Number(toolParams.right ?? 0); height += Number(toolParams.top ?? 0) + Number(toolParams.bottom ?? 0); }
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
      pending.push({ id, rowKey: run.id, width, height, ...(source ? { anchorId: source.id } : {}), status: unresolved ? 'unknown' : step.state === 'pending' ? 'queued' : 'running' });
    }
  }
  return { pending, nodeIds, taskIds };
};
