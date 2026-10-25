import type { ManagedAsset } from '../../features/assets/import-assets';
import { createProjectMetadata, type ProjectCanvasLayout, type ProjectDesign } from '../../features/projects/metadata';

export type AssetCanvasActionMode = 'place' | 'reference' | 'replace';

/** Build and validate the whole canvas change before sending a persistence request. */
export const buildAssetCanvasAction = (input: {
  projectId: string;
  designs: ProjectDesign[];
  canvasLayout?: ProjectCanvasLayout;
  asset: ManagedAsset;
  mode: AssetCanvasActionMode;
  newId: string;
  now: string;
}): { designs: ProjectDesign[]; canvasLayout: ProjectCanvasLayout; designId: string } => {
  const { projectId, asset, mode, now } = input;
  if (!asset.managed || !asset.mimeType.startsWith('image/')) throw new Error('ASSET_UNAVAILABLE');
  const width = Number(asset.decode?.width ?? asset.metadata?.width);
  const height = Number(asset.decode?.height ?? asset.metadata?.height);
  const dimensions = { width: Number.isFinite(width) && width > 0 ? width : 1080, height: Number.isFinite(height) && height > 0 ? height : 1440 };
  const layout = input.canvasLayout ?? { viewport: { zoom: 0.65, offsetX: 40, offsetY: 40 }, nodes: {}, selectedDesignIds: [] };
  const target = layout.selectedDesignIds.length === 1 ? input.designs.find((design) => design.id === layout.selectedDesignIds[0] && design.kind !== 'reference') : undefined;
  if (mode === 'replace' && !target) throw new Error('SELECT_ONE_IMAGE');
  const designId = target && mode === 'replace' ? target.id : input.newId;
  const designs = mode === 'replace'
    ? input.designs.map((design) => design.id === designId ? { ...design, assetId: asset.id, ...dimensions } : design)
    : [...input.designs, { id: designId, projectId, assetId: asset.id, sourceTaskId: `asset-${designId}`, title: asset.name, createdAt: now, ...dimensions, ...(mode === 'reference' ? { kind: 'reference' as const } : {}) }];
  const nodes = { ...layout.nodes };
  if (mode !== 'replace') {
    const occupied = input.designs.map((design) => ({ ...design, ...(layout.nodes[design.id] ?? { x: 0, y: 0 }) }));
    nodes[designId] = occupied.length ? { x: Math.max(...occupied.map((design) => design.x + design.width)) + 24, y: Math.min(...occupied.map((design) => design.y)) } : { x: 0, y: 0 };
  }
  const canvasLayout = { ...layout, nodes, selectedDesignIds: [designId] };
  createProjectMetadata({ projectId, libraryId: 'validation', name: 'Canvas', designs, canvasLayout, createdAt: now });
  return { designs, canvasLayout, designId };
};
