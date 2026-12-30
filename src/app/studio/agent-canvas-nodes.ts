import type { AgentRun } from '../../features/agent/run-model';
import { agentDeliveryOutputs, agentImageInput } from '../../features/agent/run-delivery';
import type { ProjectDesign } from '../../features/projects/metadata';
import type { TaskRecord } from '../../features/tasks/state';
import { imageTools } from '../../features/image-tools/target';
import type { CanvasConnection, DesignDimensions } from './ProjectCanvasStage';

const imageOperations = new Set<string>(['generate-image', 'edit-image', ...imageTools]);
const dimension = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;

const assetIds = (value: unknown): string[] => Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];

export const taskCanvasInputs = (task: TaskRecord | undefined): string[] => {
  if (!task) return [];
  const background = task.tool === 'replace-background' && task.toolParams?.source === 'asset' ? task.toolParams.backgroundAssetId : undefined;
  return [
    ...(task.sourceAssetId ? [task.sourceAssetId] : []),
    ...(task.contextAssetIds ?? []),
    ...(typeof background === 'string' ? [background] : []),
  ];
};

export const canvasInputDesigns = (designs: readonly ProjectDesign[], inputs: readonly string[], target?: string, sourceDesignId?: string): string[] => {
  const ids = inputs.flatMap((assetId) => {
    const source = designs.find((design) => design.id === sourceDesignId && design.assetId === assetId)
      ?? designs.find((design) => design.assetId === assetId && design.id !== target);
    return source && source.id !== target ? [source.id] : [];
  });
  return [...new Set(ids)];
};

/** Run-owned placeholders exist before child task polling and keep a stable result node. */
export const agentCanvasNodes = (runs: readonly AgentRun[], designs: readonly ProjectDesign[], libraryId: string | undefined, projectId: string, tasks: readonly TaskRecord[] = []) => {
  const pending: DesignDimensions[] = [];
  const nodeIds: Record<string, string> = {};
  const anchors: Record<string, string> = {};
  const connections: CanvasConnection[] = [];
  const taskIds = new Set<string>();
  const tasksById = new Map(tasks.map((task) => [task.id, task]));
  for (const run of runs) {
    if (run.libraryId !== libraryId || run.projectId !== projectId) continue;
    const primarySlot = run.delivery?.series ? run.delivery.slots[0] : undefined;
    const seriesAnchor = primarySlot ? agentDeliveryOutputs(run).get(primarySlot.id)?.assetId : undefined;
    for (const step of run.steps) {
      if (!imageOperations.has(step.tool)) continue;
      step.taskIds?.forEach((id) => taskIds.add(id));
      const id = `agent-${run.id}-${step.id}`;
      const artifact = run.artifacts.find((entry) => entry.kind === 'image' && entry.sourceStepId === step.id);
      const result = designs.find((design) => design.kind !== 'reference' && (artifact?.designId === design.id || artifact?.assetId === design.assetId || step.taskIds?.includes(design.sourceTaskId)));
      const unresolved = step.state === 'unknown';
      const active = run.state === 'running' && (step.state === 'running' || step.state === 'pending' && !run.pendingGuidance);
      const publishing = step.state === 'completed' && Boolean(artifact);
      if (!result && !active && !unresolved && !publishing) continue;
      const params = step.params;
      const task = [result?.sourceTaskId, artifact?.sourceTaskId, ...[...(step.taskIds ?? [])].reverse()]
        .map((taskId) => taskId ? tasksById.get(taskId) : undefined).find(Boolean);
      const slot = run.delivery && (step.messageId === run.delivery.messageId || !step.messageId && (run.messages?.length ?? 0) <= 1)
        ? run.delivery.slots.find((item) => item.id === step.deliverySlotId)
        : undefined;
      const sourceAssetId = task?.sourceAssetId ?? agentImageInput(run, step) ?? (step.tool !== 'generate-image' ? slot?.sourceAssetId : undefined);
      const source = designs.find((design) => design.id === task?.sourceDesignId && design.assetId === sourceAssetId)
        ?? designs.find((design) => design.assetId === sourceAssetId);
      const plannedReferences = step.tool === 'generate-image'
        ? [...(seriesAnchor && slot && slot.id !== primarySlot?.id ? [seriesAnchor] : []), ...(slot?.referenceAssetIds ?? [])]
        : params.referenceAssetIds === undefined ? slot?.referenceAssetIds ?? [] : assetIds(params.referenceAssetIds);
      const inputs = task ? taskCanvasInputs(task) : [...(sourceAssetId ? [sourceAssetId] : []), ...plannedReferences];
      const target = result?.id ?? id;
      const fromIds = canvasInputDesigns(designs, inputs, target, task?.sourceDesignId);
      if (result) {
        nodeIds[result.id] = id;
        if (fromIds[0]) anchors[result.id] = fromIds[0];
        fromIds.forEach((from) => connections.push({ from, to: target }));
        continue;
      }
      // A future edit waits for its source so an arbitrary ratio is never reserved.
      if (step.tool !== 'generate-image' && !source) continue;
      let width = dimension(params.width, source?.width ?? 1080);
      let height = dimension(params.height, source?.height ?? 1440);
      const toolParams = params.toolParams && typeof params.toolParams === 'object' ? params.toolParams as Record<string, unknown> : {};
      if (step.tool === 'resize' || step.tool === 'smart-crop') { width = dimension(toolParams.width, width); height = dimension(toolParams.height, height); }
      if (step.tool === 'upscale') { width *= dimension(toolParams.scale, 1); height *= dimension(toolParams.scale, 1); }
      if (step.tool === 'expand') { width += Number(toolParams.left ?? 0) + Number(toolParams.right ?? 0); height += Number(toolParams.top ?? 0) + Number(toolParams.bottom ?? 0); }
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
      pending.push({ id, rowKey: run.id, width, height, ...(fromIds[0] ? { anchorId: fromIds[0] } : {}), status: unresolved ? 'unknown' : step.state === 'pending' ? 'queued' : 'running' });
      fromIds.forEach((from) => connections.push({ from, to: target }));
    }
  }
  return { pending, nodeIds, anchors, connections, taskIds };
};
