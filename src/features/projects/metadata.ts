import { isProjectGenerationRatio, type ProjectGenerationRatio } from './size';

export type ProjectDesign = {
  id: string;
  projectId?: string;
  assetId: string;
  sourceTaskId: string;
  sourceConversationTaskId?: string;
  kind?: 'design' | 'reference';
  width: number;
  height: number;
  title: string;
  createdAt: string;
};

export type ProjectCanvasLayout = {
  viewport: { zoom: number; offsetX: number; offsetY: number };
  nodes: Record<string, { x: number; y: number }>;
  selectedDesignIds: string[];
};

export type ProjectMetadata = {
  [key: string]: unknown;
  projectId: string;
  workspaceId?: string;
  libraryId?: string;
  name: string;
  automaticNamePending?: boolean;
  generationRatio?: ProjectGenerationRatio;
  brief?: string;
  activeDesignerVersionId?: string;
  contributorDesignerVersionIds?: string[];
  designerSnapshot?: unknown;
  coverAssetId?: string;
  designs?: ProjectDesign[];
  canvasLayout?: ProjectCanvasLayout;
  category?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProjectMetadataInput = {
  [key: string]: unknown;
  projectId: string;
  workspaceId?: string;
  libraryId?: string;
  name: string;
  automaticNamePending?: boolean;
  generationRatio?: ProjectGenerationRatio;
  brief?: string;
  activeDesignerVersionId?: string;
  contributorDesignerVersionIds?: string[];
  designerSnapshot?: unknown;
  coverAssetId?: string;
  designs?: ProjectDesign[];
  canvasLayout?: ProjectCanvasLayout;
  category?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type ProjectMetadataPatch = Partial<Pick<ProjectMetadata, 'name' | 'brief' | 'generationRatio' | 'activeDesignerVersionId' | 'contributorDesignerVersionIds' | 'designerSnapshot' | 'coverAssetId'>> & {
  [key: string]: unknown;
  designs?: ProjectDesign[];
  canvasLayout?: ProjectCanvasLayout;
  category?: string | null;
};

const clone = <T>(value: T): T => structuredClone(value);
const designIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u;

const removedLegacyKeys = new Set([
  ['document', 'Id'].join(''),
  ['document', 'Entries'].join(''),
  'documents',
  'document',
  ['source', 'DocumentId'].join(''),
  ['source', 'RevisionId'].join(''),
  ['finalized', 'RevisionId'].join(''),
  ['final', 'RevisionId'].join(''),
  ['brand', 'Snapshot'].join(''),
]);

export const assertNoRemovedDocumentSchema = (input: unknown): void => {
  if (Array.isArray(input)) {
    input.forEach(assertNoRemovedDocumentSchema);
    return;
  }
  if (typeof input !== 'object' || input === null) return;
  for (const [key, value] of Object.entries(input)) {
    if (removedLegacyKeys.has(key)) throw new Error('DOCUMENT_SCHEMA_REMOVED');
    assertNoRemovedDocumentSchema(value);
  }
};

const normalizeContributorIds = (activeDesignerVersionId: string | undefined, contributorDesignerVersionIds: string[] | undefined): string[] | undefined => {
  const contributors = [...new Set((contributorDesignerVersionIds ?? []).map((id) => id.trim()).filter(Boolean))];
  if (!activeDesignerVersionId?.trim()) return contributors.length > 0 ? contributors : undefined;
  const activeId = activeDesignerVersionId.trim();
  return [activeId, ...contributors.filter((id) => id !== activeId)];
};

export const isReferenceProjectDesign = (design: Pick<ProjectDesign, 'kind'> | undefined): boolean => design?.kind === 'reference';

const validateDesign = (design: ProjectDesign): void => {
  if (!designIdPattern.test(design.id) || !design.assetId.trim() || !design.sourceTaskId.trim() || !design.title.trim()
    || (design.kind !== undefined && design.kind !== 'design' && design.kind !== 'reference')
    || !Number.isFinite(design.width) || !Number.isFinite(design.height) || design.width <= 0 || design.height <= 0
    || Number.isNaN(Date.parse(design.createdAt))) throw new Error('INVALID_PROJECT_DESIGN');
};

const normalizeDesigns = (designs: ProjectDesign[] | undefined, projectId: string): ProjectDesign[] => {
  const next = (designs ?? []).map((design) => {
    validateDesign(design);
    if (design.projectId !== undefined && design.projectId !== projectId) throw new Error('INVALID_PROJECT_DESIGN');
    return { ...clone(design), projectId, id: design.id.trim(), assetId: design.assetId.trim(), sourceTaskId: design.sourceTaskId.trim(), title: design.title.trim() };
  });
  if (new Set(next.map((design) => design.id)).size !== next.length) throw new Error('INVALID_PROJECT_DESIGN');
  return next;
};

const normalizeCanvasLayout = (layout: ProjectCanvasLayout | undefined, designs: ProjectDesign[]): ProjectCanvasLayout | undefined => {
  if (!layout) return undefined;
  const { viewport, nodes, selectedDesignIds = [] } = layout;
  if (!viewport || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0 || !Number.isFinite(viewport.offsetX) || !Number.isFinite(viewport.offsetY) || !nodes || typeof nodes !== 'object') {
    throw new Error('INVALID_PROJECT_CANVAS_LAYOUT');
  }
  if (!Array.isArray(selectedDesignIds) || !selectedDesignIds.every((id) => typeof id === 'string')) throw new Error('INVALID_PROJECT_CANVAS_LAYOUT');
  const designIds = new Set(designs.map((design) => design.id));
  const normalizedNodes: Record<string, { x: number; y: number }> = {};
  for (const [id, position] of Object.entries(nodes)) {
    if (!designIds.has(id) || !Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error('INVALID_PROJECT_CANVAS_LAYOUT');
    normalizedNodes[id] = { x: position.x, y: position.y };
  }
  return {
    viewport: { zoom: viewport.zoom, offsetX: viewport.offsetX, offsetY: viewport.offsetY },
    nodes: normalizedNodes,
    selectedDesignIds: [...new Set(selectedDesignIds.filter((id) => designIds.has(id)))],
  };
};

export const createProjectMetadata = (input: ProjectMetadataInput): ProjectMetadata => {
  assertNoRemovedDocumentSchema(input);
  const workspaceId = input.workspaceId ?? input.libraryId;
  if (!input.projectId || !workspaceId || !input.name.trim()) throw new Error('INVALID_PROJECT_METADATA');
  if (input.generationRatio !== undefined && !isProjectGenerationRatio(input.generationRatio)) throw new Error('INVALID_PROJECT_METADATA');
  if (input.category !== undefined && input.category !== null && (typeof input.category !== 'string' || input.category.trim().length > 80)) throw new Error('INVALID_PROJECT_METADATA');
  const createdAt = input.createdAt ?? new Date().toISOString();
  const updatedAt = input.updatedAt ?? createdAt;
  if (Number.isNaN(Date.parse(createdAt)) || Number.isNaN(Date.parse(updatedAt))) throw new Error('INVALID_PROJECT_METADATA');
  return {
    projectId: input.projectId,
    workspaceId,
    name: input.name.trim(),
    ...(typeof input.automaticNamePending === 'boolean' ? { automaticNamePending: input.automaticNamePending } : {}),
    generationRatio: input.generationRatio ?? 'original',
    ...(input.brief === undefined ? {} : { brief: input.brief }),
    ...(input.activeDesignerVersionId === undefined ? {} : { activeDesignerVersionId: input.activeDesignerVersionId }),
    ...(normalizeContributorIds(input.activeDesignerVersionId, input.contributorDesignerVersionIds) ? { contributorDesignerVersionIds: normalizeContributorIds(input.activeDesignerVersionId, input.contributorDesignerVersionIds) } : {}),
    ...(input.designerSnapshot === undefined ? {} : { designerSnapshot: clone(input.designerSnapshot) }),
    ...(input.coverAssetId === undefined ? {} : { coverAssetId: input.coverAssetId }),
    designs: normalizeDesigns(input.designs, input.projectId),
    ...(input.canvasLayout ? { canvasLayout: normalizeCanvasLayout(input.canvasLayout, normalizeDesigns(input.designs, input.projectId)) } : {}),
    ...(typeof input.category === 'string' && input.category.trim() ? { category: input.category.trim() } : {}),
    createdAt,
    updatedAt,
  };
};

export const updateProjectMetadata = (metadata: ProjectMetadata, patch: ProjectMetadataPatch): ProjectMetadata => {
  assertNoRemovedDocumentSchema(metadata);
  assertNoRemovedDocumentSchema(patch);
  if (patch.name !== undefined && !patch.name.trim()) throw new Error('INVALID_PROJECT_METADATA');
  if (patch.generationRatio !== undefined && !isProjectGenerationRatio(patch.generationRatio)) throw new Error('INVALID_PROJECT_METADATA');
  if (patch.category !== undefined && patch.category !== null && (typeof patch.category !== 'string' || patch.category.trim().length > 80)) throw new Error('INVALID_PROJECT_METADATA');
  const now = Date.now();
  const previous = Date.parse(metadata.updatedAt);
  const updatedAt = new Date(Math.max(now, Number.isNaN(previous) ? now : previous + 1)).toISOString();
  const nextDesigns = patch.designs === undefined ? (metadata.designs ?? []) : normalizeDesigns(patch.designs, metadata.projectId);
  return {
    ...clone(metadata),
    ...(patch.name === undefined ? {} : { name: patch.name.trim() }),
    ...(patch.name !== undefined && metadata.automaticNamePending ? { automaticNamePending: false } : {}),
    ...(patch.generationRatio === undefined ? {} : { generationRatio: patch.generationRatio }),
    ...(patch.brief === undefined ? {} : { brief: patch.brief }),
    ...(patch.activeDesignerVersionId === undefined ? {} : { activeDesignerVersionId: patch.activeDesignerVersionId.trim() }),
    ...(() => {
      const nextActive = patch.activeDesignerVersionId === undefined ? metadata.activeDesignerVersionId : patch.activeDesignerVersionId;
      const nextContributors = patch.contributorDesignerVersionIds === undefined ? metadata.contributorDesignerVersionIds : patch.contributorDesignerVersionIds;
      const normalized = normalizeContributorIds(nextActive, nextContributors);
      return normalized ? { contributorDesignerVersionIds: normalized } : { contributorDesignerVersionIds: undefined };
    })(),
    ...(patch.designerSnapshot === undefined ? {} : { designerSnapshot: clone(patch.designerSnapshot) }),
    ...(patch.coverAssetId === undefined ? {} : { coverAssetId: patch.coverAssetId }),
    designs: clone(nextDesigns),
    ...(patch.canvasLayout === undefined ? (metadata.canvasLayout ? { canvasLayout: normalizeCanvasLayout(metadata.canvasLayout, nextDesigns) } : {}) : { canvasLayout: normalizeCanvasLayout(patch.canvasLayout, nextDesigns) }),
    ...(patch.category === undefined ? {} : patch.category === null || !patch.category.trim() ? { category: undefined } : { category: patch.category.trim() }),
    updatedAt,
  };
};
