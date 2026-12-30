import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { ProjectDesign } from '../../features/projects/metadata';
import { getDesktopApi } from '../../platform/runtime';

type ProjectScope = { libraryId: string; projectId: string };

export const importCanvasReferences = async (
  scope: ProjectScope,
  images: readonly ConversationImageAttachment[],
  existingDesigns: () => readonly ProjectDesign[],
): Promise<{ designs: readonly ProjectDesign[]; references: ProjectDesign[]; failed: boolean }> => {
  const api = getDesktopApi();
  if (!api.importAssets || !api.addProjectDesigns) throw new Error('IMAGE_IMPORT_FAILED');
  const assets = await api.importAssets({
    ...scope,
    items: images.map(({ name, mimeType, bytes }) => ({
      name, mimeType, data: bytes, metadata: { purpose: 'project-design', origin: 'conversation-import' },
    })),
  });
  if (!assets || assets.length !== images.length) throw new Error('IMAGE_IMPORT_FAILED');

  const additions = new Map<string, ProjectDesign>();
  const references = new Set<string>();
  for (const [index, result] of assets.entries()) {
    if (result.status !== 'success') continue;
    const { asset } = result;
    references.add(asset.id);
    if (additions.has(asset.id) || existingDesigns().some((design) => design.assetId === asset.id)) continue;
    let width = asset.decode?.width ?? 1080;
    let height = asset.decode?.height ?? 1440;
    if ((!asset.decode?.width || !asset.decode.height) && typeof createImageBitmap === 'function') {
      const { bytes, mimeType } = images[index]!;
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: mimeType })).catch(() => undefined);
      if (bitmap) {
        width = bitmap.width;
        height = bitmap.height;
        bitmap.close();
      }
    }
    const id = `reference-${asset.id}`;
    additions.set(asset.id, {
      id, projectId: scope.projectId, assetId: asset.id, sourceTaskId: id, kind: 'reference',
      title: images[index]!.name, width, height, createdAt: new Date().toISOString(),
    });
  }
  const existing = existingDesigns();
  const newDesigns = [...additions.values()].filter((item) => !existing.some((design) => design.assetId === item.assetId));
  const designs = newDesigns.length ? await api.addProjectDesigns({ ...scope, designs: newDesigns }) : existing;
  if (!designs) throw new Error('IMAGE_IMPORT_FAILED');
  const resolved = [...references].flatMap((assetId) => {
    const design = designs.find((item) => item.assetId === assetId);
    return design ? [design] : [];
  });
  return { designs, references: resolved, failed: assets.some((item) => item.status === 'error') || resolved.length !== references.size };
};
