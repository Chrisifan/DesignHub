import type { ProjectDesign } from '../../features/projects/metadata';
import type { TaskRecord } from '../../features/tasks/state';
/** Completion order is unrelated to the user-visible output number. */
export const orderDrawingOutputs = (designs: readonly ProjectDesign[], tasks: readonly TaskRecord[]): ProjectDesign[] => {
  const groups = new Map<string, ProjectDesign[]>();
  for (const task of tasks) {
    if (!task.agentTurn || !task.generationSlots?.length) continue;
    const members = designs.filter((design) => design.sourceTaskId === task.id);
    const rank = (design: ProjectDesign) => {
      const index = task.generationSlots!.findIndex((slot) => slot.assetId === design.assetId);
      // New outputs have stable titles; asset IDs can be shared for identical results.
      const titleNumber = /^图片 ([1-8])$/u.exec(design.title)?.[1];
      return titleNumber ? Number(titleNumber) - 1 : index < 0 ? Number.MAX_SAFE_INTEGER : index;
    };
    groups.set(task.id, [...members].sort((a, b) => rank(a) - rank(b)));
  }
  const indexes = new Map<string, number>();
  return designs.map((design) => {
    const group = groups.get(design.sourceTaskId);
    if (!group?.length) return design;
    const index = indexes.get(design.sourceTaskId) ?? 0;
    indexes.set(design.sourceTaskId, index + 1);
    return group[index]!;
  });
};
