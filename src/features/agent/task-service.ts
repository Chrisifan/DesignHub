import { extractDrawingSummary } from './drawing-progress';
import { drawingPlanningInstruction, hasHistoricalImageInstruction, parseDrawingPlan, parseDrawingReview, type DrawingReview } from './drawing-quality';
import type { ChatRequest, ChatResponse, GeneratedImage, ImageResponse, VisionRequest } from '../providers/adapter';
import type { ResolveImageOperations } from '../providers/image-capabilities';
import {
  createDesignGenerationSlots,
  type DesignGenerationSlotId,
  type TaskCandidate,
  type TaskRecord,
} from '../tasks/state';
import type { TaskSource } from '../tasks/state';
import type { TaskRuntime } from '../tasks/runtime';
import { abortable } from '../tasks/cancellation';
import { runImageRequest, withDeadline } from './execution-policy';
import { inspectTaskHealth, type TaskHealthOptions, type TaskHealthReport, type TaskRepairAction } from '../tasks/health';
import type { Region } from '../canvas/selection';
import type { DesignScene } from '../canvas/scene';
import { createScene } from '../canvas/scene';
import { getToolDefinition, type ImageTool, type ToolParams } from '../image-tools/target';
import { defaultProviderToolCapabilities, validateProviderToolCapability, type ProviderToolCapability } from '../providers/config';
import { analyzePortfolio, type PortfolioImageSource } from './analyze-portfolio';
import { parseWatermarkDetectionResponse, watermarkDetectionPrompt, type NormalizedWatermarkRegion } from '../image-tools/watermark-detection';
import { buildDesignContextPrompt, type DesignGenerationContext } from './context';
import {
  buildGenerationVisualManifest,
  buildVisualContextAnalysisInstruction,
  deriveConservativeVisualContextPlan,
  extractAnalysisBrief,
  imageContextLabel,
  mergeVisualContextPlan,
  orderedVisualContextItems,
  parseVisualContextEnvelope,
  type VisualContextItem,
  type VisualContextPlan,
  type VisualContextRole,
} from './visual-context';
import type { ProjectDesign } from '../projects/metadata';
import { resolveGenerationRatioSize, type ProjectGenerationRatio } from '../projects/size';
import { classifyTaskErrorCode, failTask, providerFailure, isAmbiguousImageFailure } from './task-policy';
import { createImageTaskRecord } from './task-record-factory';
import { createTaskRecovery } from './task-recovery';
import { createTaskRuntimeAdapter } from './task-runtime-adapter';
import { resizeScene } from '../image-tools/local-transform';
import { prepareDrawingTurn, drawingTurnPrompt, drawingIntentPrompt, drawingAncestors, type DrawingTurnInput } from './drawing-turn';

export type ConversationInput = {
  execution?: 'drawing-agent';
  libraryId?: string;
  projectId?: string;
  analysisThreadId?: string;
  conversationParentTaskId?: string;
  referencedAssetIds?: string[];
  source?: TaskSource;
  designerVersionId?: string;
  baseRevisionId?: string | null;
  connectionId: string;
  model?: string;
  message: string;
  attachments?: ConversationImageAttachment[];
};

export type DesignGenerationInput = {
  libraryId: string;
  projectId: string;
  conversationTaskId: string;
  baseRevisionId?: string | null;
  connectionId: string;
  model?: string;
  generationRatio?: ProjectGenerationRatio;
  count?: 1 | 3;
};

export type DesignGenerationSlotRetryInput = {
  libraryId: string;
  taskId: string;
  slotId: DesignGenerationSlotId;
};

export type ConversationImageAttachment = {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
};

export type ImageGenerationInput = {
  requestId?: string;
  referenceAssetIds?: string[];
  projectId: string;
  baseRevisionId?: string | null;
  designerVersionId?: string;
  connectionId: string;
  prompt: string;
  model?: string;
  size?: string;
  count?: number;
};

export type DesignerArtworkGenerationInput = {
  source: { kind: 'designer-draft'; id: string };
  connectionId: string;
  prompt: string;
  model?: string;
  size?: string;
  count?: number;
};

export type ImageEditInput = {
  requestId?: string;
  projectId: string;
  baseRevisionId?: string | null;
  designerVersionId?: string;
  connectionId: string;
  prompt: string;
  image: Blob;
  referenceImages?: Blob[];
  referenceAssetIds?: string[];
  sourceAssetId?: string;
  sourceDesignId?: string;
  maskAssetId?: string;
  mask?: Blob;
  originalImage?: Blob;
  originalMask?: Blob;
  providerCanvas?: {
    width: number;
    height: number;
    left: number;
    top: number;
    contentWidth: number;
    contentHeight: number;
  };
  model?: string;
  size?: string;
  tool?: ImageTool;
  toolParams?: ToolParams;
  region?: Region;
  beforeScene?: DesignScene;
  targetLayerId?: string;
  projectDesign?: {
    sourceTaskId: string;
    sourceConversationTaskId?: string;
    width: number;
    height: number;
    title: string;
  };
};

export type ImageEditSubmissionInput = Omit<ImageEditInput, 'image' | 'mask'> & {
  image?: Blob;
  mask?: Blob;
};

export type PortfolioAnalysisInput = {
  source: { kind: 'designer-draft'; id: string };
  connectionId: string;
  sources: PortfolioImageSource[];
  rightsConfirmed: boolean;
};

export type WatermarkDetectionInput = { projectId: string; sourceAssetId: string; connectionId: string; model?: string; requestId?: string };

export type ImageGenerationTestInput = {
  connectionId: string;
  prompt: string;
  model?: string;
  size?: string;
  timeoutMs?: number;
};

export type ConversationTestInput = {
  connectionId: string;
  model?: string;
  timeoutMs?: number;
};

export type ConversationTestResult = {
  cost: number | null;
};

export type ImageGenerationTestResult = {
  image: GeneratedImage;
  cost: number | null;
};

type ConversationAdapter = {
  resolveImageOperations?: ResolveImageOperations;
  chat: (request: ChatRequest, signal?: AbortSignal) => Promise<ChatResponse>;
  streamChat?: (request: ChatRequest, signal?: AbortSignal) => AsyncIterable<{ text: string; finishReason?: string | null }>;
  analyzeVision?: (request: VisionRequest, signal?: AbortSignal) => Promise<ChatResponse>;
  generateImage?: (request: import('../providers/adapter').ImageRequest, signal?: AbortSignal) => Promise<ImageResponse>;
  editImage?: (request: import('../providers/adapter').ImageEditRequest, signal?: AbortSignal) => Promise<ImageResponse>;
  toolCapabilities?: readonly ProviderToolCapability[];
};

type LocalImageToolExecutor = (input: ImageEditInput, signal: AbortSignal) => Promise<ImageResponse>;

const runConnectionTest = async <T>(
  timeoutMs: number | undefined,
  request: (signal?: AbortSignal) => Promise<T>,
): Promise<T> => {
  if (timeoutMs === undefined) return request();
  const controller = new AbortController();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      controller.abort();
      reject(new Error('PROVIDER_TEST_TIMEOUT'));
    }, timeoutMs);
    void request(controller.signal).then(resolve, reject).finally(() => clearTimeout(timer));
  });
};

const buildToolCandidateScene = (scene: DesignScene, sourceAssetId: string, resultAssetId: string, targetLayerId?: string, tool?: ImageTool, toolParams?: ToolParams, resultSize?: { width: number; height: number }): DesignScene => {
  const candidate = createScene({
    ...scene,
    id: `${scene.id}-candidate-${resultAssetId}`,
    layers: scene.layers.map((layer) => layer.type === 'image' && (targetLayerId ? layer.id === targetLayerId : layer.assetId === sourceAssetId)
      ? { ...layer, assetId: resultAssetId }
      : layer),
  });
  if (tool === 'resize' && typeof toolParams?.width === 'number' && typeof toolParams?.height === 'number') {
    return resizeScene(candidate, { width: toolParams.width, height: toolParams.height });
  }
  if (tool === 'smart-crop' && typeof toolParams?.width === 'number' && typeof toolParams?.height === 'number') {
    return resizeScene(candidate, { width: toolParams.width, height: toolParams.height });
  }
  if (tool === 'upscale' && typeof toolParams?.scale === 'number') {
    return resizeScene(candidate, { width: Math.round(scene.width * toolParams.scale), height: Math.round(scene.height * toolParams.scale) });
  }
  if (tool === 'expand') {
    const top = typeof toolParams?.top === 'number' ? toolParams.top : 0;
    const right = typeof toolParams?.right === 'number' ? toolParams.right : 0;
    const bottom = typeof toolParams?.bottom === 'number' ? toolParams.bottom : 0;
    const left = typeof toolParams?.left === 'number' ? toolParams.left : 0;
    const width = resultSize?.width ?? scene.width + left + right;
    const height = resultSize?.height ?? scene.height + top + bottom;
    return createScene({
      ...candidate,
      width,
      height,
      layers: candidate.layers.map((layer) => {
        const isTarget = layer.type === 'image' && (targetLayerId ? layer.id === targetLayerId : layer.assetId === resultAssetId);
        return isTarget
          ? { ...layer, x: 0, y: 0, width, height }
          : { ...layer, x: layer.x + left, y: layer.y + top };
      }),
    });
  }
  return candidate;
};

export type AgentTaskService = {
  hasActiveWork: () => boolean;
  shutdown: () => Promise<void>;
  submitDrawingTurn: (input: DrawingTurnInput) => Promise<TaskRecord>;
  getTask: (taskId: string) => TaskRecord | undefined;
  listTasks: () => TaskRecord[];
  repairTasks: (taskIds?: readonly string[], options?: TaskHealthOptions, action?: TaskRepairAction) => Promise<TaskHealthReport>;
  submitConversation: (input: ConversationInput) => Promise<TaskRecord>;
  submitDesignGeneration: (input: DesignGenerationInput) => Promise<TaskRecord>;
  retryDesignGenerationSlot: (input: DesignGenerationSlotRetryInput) => Promise<TaskRecord>;
  submitPortfolioAnalysis: (input: PortfolioAnalysisInput) => Promise<TaskRecord>;
  submitImageGeneration: (input: ImageGenerationInput) => Promise<TaskRecord>;
  submitDesignerArtworkGeneration: (input: DesignerArtworkGenerationInput) => Promise<TaskRecord>;
  submitImageEdit: (input: ImageEditSubmissionInput) => Promise<TaskRecord>;
  detectWatermarks: (input: WatermarkDetectionInput) => Promise<NormalizedWatermarkRegion[]>;
  testConversation: (input: ConversationTestInput) => Promise<ConversationTestResult>;
  testImageGeneration: (input: ImageGenerationTestInput) => Promise<ImageGenerationTestResult>;
  retry: (taskId: string) => Promise<TaskRecord | undefined>;
  cancel: (taskId: string) => TaskRecord | undefined;
  flush: () => Promise<void>;
};

export type AgentTaskServiceOptions = {
  runtime: TaskRuntime;
  saveCheckpoint?: (id: string, value: unknown) => Promise<void>;
  loadCheckpoint?: (id: string) => Promise<unknown>;
  providerTimeoutMs?: number;
  reviewTimeoutMs?: number;
  resolveAdapter: (connectionId: string) => Promise<ConversationAdapter>;
  resolveDrawingReasoner?: (connectionId: string) => Promise<Pick<ConversationAdapter, 'chat' | 'streamChat' | 'analyzeVision'>>;
  generatedImageForReview?: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ base64: string; mimeType: string }>;
  imageRetryDelayMs?: number;
  persistGeneratedImages?: (input: { projectId: string; images: GeneratedImage[] }, signal?: AbortSignal) => Promise<string[]>;
  persistProjectDesigns?: (input: { projectId: string; designs: ProjectDesign[] }, signal?: AbortSignal) => Promise<void>;
  persistDesignerArtwork?: (input: { designerDraftId: string; images: GeneratedImage[] }, signal?: AbortSignal) => Promise<string[]>;
  prepareVisionImage?: (image: Blob, signal?: AbortSignal) => Promise<Blob>;
  loadSourceImage?: (input: { projectId: string; assetId: string }, signal?: AbortSignal) => Promise<Blob | null>;
  loadMaskImage?: (input: { projectId: string; assetId: string }, signal?: AbortSignal) => Promise<Blob | null>;
  executeLocalImageTool?: LocalImageToolExecutor;
  prepareImageEdit?: (input: ImageEditInput, signal?: AbortSignal) => Promise<ImageEditInput>;
  normalizeImageResult?: (input: ImageEditInput | ImageGenerationInput | DesignerArtworkGenerationInput, images: readonly GeneratedImage[], signal?: AbortSignal) => Promise<GeneratedImage[]>;
  normalizeDesignGenerationResult?: (size: { width: number; height: number }, image: GeneratedImage, providerCanvas?: ImageEditInput['providerCanvas'], signal?: AbortSignal) => Promise<GeneratedImage>;
  validateImageResult?: (input: ImageEditInput | ImageGenerationInput | DesignerArtworkGenerationInput, images: readonly GeneratedImage[], signal?: AbortSignal) => Promise<void>;
  resolveDesignContext?: (input: { input: ConversationInput; attachmentAssetIds: string[] }, signal?: AbortSignal) => Promise<DesignGenerationContext>;
  persistConversationAttachments?: (input: { projectId: string; attachments: ConversationImageAttachment[] }, signal?: AbortSignal) => Promise<string[]>;
  loadContextImage?: (input: { projectId: string; assetId: string }, signal?: AbortSignal) => Promise<ConversationImageAttachment | null>;
  loadImageDimensions?: (input: { projectId: string; assetId: string }, signal?: AbortSignal) => Promise<{ width: number; height: number } | null>;
};

const taskId = (): string => `conversation-${crypto.randomUUID()}`;
const requestId = (): string => `request-${crypto.randomUUID()}`;
const designTaskId = (): string => `design-generation-${crypto.randomUUID()}`;
const streamedProgressIntervalMs = 80;

const sourceDataValues = (sources: readonly PortfolioImageSource[]): string[] => sources.flatMap((source) => [
  source.description,
  'base64' in source.image ? source.image.base64 : source.image.url,
]).filter((value): value is string => typeof value === 'string' && value.length > 0);

const containsSourceData = (value: unknown, sources: readonly string[]): boolean => {
  if (typeof value === 'string') return sources.some((source) => value.includes(source));
  if (Array.isArray(value)) return value.some((item) => containsSourceData(item, sources));
  return Boolean(value && typeof value === 'object' && Object.values(value).some((item) => containsSourceData(item, sources)));
};

const generationPrompt = (context: DesignGenerationContext, assistantBrief?: string): string => [
  'Generate a polished design draft for the current Formelier canvas.',
  buildDesignContextPrompt({ ...context, ...(assistantBrief ? { assistantBrief } : {}) }),
  context.designerSnapshot && Object.keys(context.designerSnapshot).length > 0 ? 'The result must follow the designer profile and avoid every negative rule.' : '',
  `Required output: ${context.canvas.width}x${context.canvas.height}px. This is the authoritative output size and overrides any conflicting dimensions or orientation in the earlier brief or reference images. Preserve this aspect ratio; do not stretch the composition.`,
].filter(Boolean).join('\n\n');

const latestGeneratedAssetIds = (tasks: readonly TaskRecord[], input: ConversationInput, analysisThreadId: string): string[] => {
  const latest = tasks
    .filter((candidate) => candidate.capability === 'design-generation'
      && candidate.state === 'completed'
      && candidate.analysisThreadId === analysisThreadId
      && candidate.source?.kind === 'project'
      && candidate.source.id === input.projectId
      )
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id))[0];
  if (!latest) return [];
  const candidateAssetIds = latest.result?.candidates?.flatMap((candidate) => candidate.assetIds) ?? [];
  return [...new Set(candidateAssetIds.length > 0 ? candidateAssetIds : latest.result?.assetIds ?? [])];
};

const latestConversationTask = (tasks: readonly TaskRecord[]): TaskRecord | undefined => {
  const parentIds = new Set(tasks.flatMap((task) => task.conversationParentTaskId ? [task.conversationParentTaskId] : []));
  return tasks
    .filter((task) => !parentIds.has(task.id))
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || b.id.localeCompare(a.id))[0];
};

export const createAgentTaskService = (options: AgentTaskServiceOptions): AgentTaskService => {
  const checkpoints = new Map<string, unknown>();
  options = {
    ...options,
    saveCheckpoint: options.saveCheckpoint ?? (async (id, value) => { checkpoints.set(id, structuredClone(value)); }),
    loadCheckpoint: options.loadCheckpoint ?? (async (id) => { if (!checkpoints.has(id)) throw new Error('TASK_CHECKPOINT_MISSING'); return structuredClone(checkpoints.get(id)); }),
  };
  let closing = false;
  const accepting = () => { if (closing) throw new Error('TASK_SERVICE_CLOSING'); };
  const providerWait = <T>(signal: AbortSignal | undefined, operation: (child: AbortSignal) => Promise<T>, image = false): Promise<T> => {
    const execute = () => withDeadline(signal, options.providerTimeoutMs ?? (image ? 10 * 60_000 : 120_000), image ? 'PROVIDER_RESULT_UNKNOWN' : 'PROVIDER_STAGE_TIMEOUT', operation);
    return image ? runImageRequest(signal, execute) : execute();
  };
  const controllers = new Map<string, AbortController>();
  const generationControllers = new Map<string, Map<DesignGenerationSlotId, AbortController>>();
  const pending = new Set<Promise<unknown>>();
  const drawingWrites = new Map<string, Promise<unknown>>();
  const persistDrawingOutput = async <T>(projectId: string, operation: () => Promise<T>): Promise<T> => {
    const write = (drawingWrites.get(projectId) ?? Promise.resolve()).catch(() => undefined).then(operation);
    drawingWrites.set(projectId, write);
    try { return await write; }
    finally { if (drawingWrites.get(projectId) === write) drawingWrites.delete(projectId); }
  };
  const runtimeAdapter = createTaskRuntimeAdapter({
    runtime: options.runtime, controllers, generationControllers, pending,
    timeoutMs: options.providerTimeoutMs, pollDelayMs: options.imageRetryDelayMs,
  });
  const recovery = createTaskRecovery({ runtime: options.runtime });
  const isTaskActive = (id: string): boolean => {
    const task = options.runtime.get(id);
    return Boolean(task && !task.cancelRequested && (task.state === 'queued' || task.state === 'running'));
  };
  const controllerFor = (task: TaskRecord): AbortController => {
    const controller = controllers.get(task.id) ?? new AbortController();
    controllers.set(task.id, controller);
    if (options.runtime.get(task.id)?.cancelRequested) controller.abort();
    return controller;
  };
  const finishCancellation = async (id: string): Promise<void> => {
    const task = options.runtime.get(id);
    if (!task?.cancelRequested || !['running', 'queued'].includes(task.state)) return;
    if (task.generationSlots?.length) {
      for (const slot of task.generationSlots) if (['running', 'queued'].includes(slot.state)) options.runtime.updateGenerationSlot(id, slot.id, { state: 'cancelled', errorCode: 'CANCELLED' });
      await options.runtime.settleGenerationBatch(id);
    } else await options.runtime.complete(id);
    if (task.agentTurn) options.runtime.appendAgentEvent(id, { kind: 'cancelled' });
  };
  const resolveAdapter = async (connectionId: string, signal?: AbortSignal): Promise<ConversationAdapter> => {
    const adapter = await abortable(signal, () => options.resolveAdapter(connectionId));
    return {
      ...adapter,
      chat: (request, signal) => providerWait(signal, (child) => adapter.chat(request, child)),
      ...(adapter.generateImage ? { generateImage: (request: Parameters<NonNullable<ConversationAdapter['generateImage']>>[0], signal?: AbortSignal) => providerWait(signal, (child) => adapter.generateImage!(request, child), true) } : {}),
      ...(adapter.editImage ? { editImage: (request: Parameters<NonNullable<ConversationAdapter['editImage']>>[0], signal?: AbortSignal) => providerWait(signal, (child) => adapter.editImage!(request, child), true) } : {}),
      ...(adapter.analyzeVision ? { analyzeVision: (request: VisionRequest, signal?: AbortSignal) => providerWait(signal, (child) => adapter.analyzeVision!(request, child)) } : {}),
      ...(adapter.streamChat ? { streamChat: (request: ChatRequest, signal?: AbortSignal) => ({ [Symbol.asyncIterator]: () => {
        const streamController = new AbortController();
        const abortStream = () => streamController.abort(signal?.reason);
        if (signal?.aborted) abortStream();
        else signal?.addEventListener('abort', abortStream, { once: true });
        const iterator = adapter.streamChat!(request, streamController.signal)[Symbol.asyncIterator]();
        let closed = false;
        const close = () => { if (!closed) { closed = true; streamController.abort(); signal?.removeEventListener('abort', abortStream); void Promise.resolve().then(() => iterator.return?.()).catch(() => undefined); } };
        return {
          next: async () => { try { const entry = await withDeadline(signal, options.providerTimeoutMs ?? 120_000, 'PROVIDER_STAGE_TIMEOUT', () => iterator.next()); if (entry.done) close(); return entry; } catch (error) { close(); throw error; } },
          return: async () => { close(); return { done: true as const, value: undefined }; },
        };
      } }) } : {}),
    };
  };
  const resolveDesignSize = async (
    context: DesignGenerationContext,
    plan: VisualContextPlan,
    ratio: ProjectGenerationRatio,
    signal?: AbortSignal,
  ): Promise<{ width: number; height: number }> => {
    if (ratio !== 'original' || !options.loadImageDimensions) return resolveGenerationRatioSize(ratio, context.canvas);
    const layoutItems = plan.items.filter((item) => item.roles.some((role) => role === 'visual-reference' || role === 'visual-anchor'));
    const sourceId = plan.sizeReferenceAssetId
      ?? plan.items.find((item) => item.roles.includes('edit-target'))?.assetId
      ?? context.attachmentAssetIds.find((id) => layoutItems.some((item) => item.assetId === id))
      ?? layoutItems[0]?.assetId
      ?? plan.items[0]?.assetId;
    if (!sourceId) return { width: context.canvas.width, height: context.canvas.height };
    const dimensions = await abortable(signal, () => options.loadImageDimensions!({ projectId: context.projectId, assetId: sourceId }, signal));
    if (!dimensions) throw new Error('CONTEXT_ASSET_MISSING');
    if (!Number.isInteger(dimensions.width) || dimensions.width <= 0 || !Number.isInteger(dimensions.height) || dimensions.height <= 0) throw new Error('RESULT_DIMENSIONS_INVALID');
    return dimensions;
  };
  const loadVisualBlob = async (projectId: string, item: VisualContextItem, signal?: AbortSignal): Promise<Blob | null> => {
    const attachment = await abortable(signal, async () => options.loadContextImage?.({ projectId, assetId: item.assetId }, signal));
    if (attachment) {
      return new Blob([new Uint8Array(attachment.bytes).buffer as ArrayBuffer], { type: attachment.mimeType });
    }
    if (item.roles.includes('edit-target') && options.loadSourceImage) {
      return abortable(signal, () => options.loadSourceImage!({ projectId, assetId: item.assetId }, signal));
    }
    return null;
  };
  const executeTask = async (task: TaskRecord, input: ConversationInput): Promise<void> => {
    const controller = controllerFor(task);
    const execution = (async (): Promise<void> => {
      try {
        const adapter = await resolveAdapter(input.connectionId, controller.signal);
        const loadAssets = async (assetIds: readonly string[]): Promise<Array<{ assetId: string; attachment: ConversationImageAttachment }>> => {
          if (assetIds.length === 0 || task.source?.kind !== 'project' || !options.loadContextImage) return [];
          const loaded = await Promise.all(assetIds.map(async (assetId) => ({
            assetId,
            attachment: await abortable(controller.signal, () => options.loadContextImage!({ projectId: task.source!.id, assetId }, controller.signal)),
          })));
          return loaded.filter((entry): entry is { assetId: string; attachment: ConversationImageAttachment } => Boolean(entry.attachment));
        };
        const imagePart = (attachment: ConversationImageAttachment) => ({
          type: 'image_url' as const,
          image_url: { url: `data:${attachment.mimeType};base64,${Buffer.from(attachment.bytes).toString('base64')}` },
        });
        const imageParts = (
          assetId: string,
          attachment: ConversationImageAttachment,
          roles: VisualContextRole[],
          origin: string,
        ) => [
          { type: 'text' as const, text: imageContextLabel({ assetId, roles: roles.length ? roles : ['visual-reference'], confidence: 0 }, origin) },
          imagePart(attachment),
        ];
        const threadTasks = task.analysisThreadId
          ? options.runtime.list().filter((candidate) => candidate.capability === 'conversation' && candidate.analysisThreadId === task.analysisThreadId && candidate.source?.id === task.source?.id && candidate.id !== task.id).sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
          : [];
        const currentAssetIds = [...new Set(
          task.contextAssetIds?.length
            ? task.contextAssetIds
            : task.conversationParentTaskId
              ? []
              : task.designContext?.canvas.currentImageAssetIds ?? [],
        )];
        const parent = task.conversationParentTaskId
          ? options.runtime.get(task.conversationParentTaskId)
          : undefined;
        const knownAssetIds = [...new Set([
          ...(task.designContext?.attachmentAssetIds ?? []),
          ...(task.designContext?.canvas.currentImageAssetIds ?? []),
          ...threadTasks.flatMap((historicalTask) => historicalTask.contextAssetIds ?? []),
          ...threadTasks.flatMap((historicalTask) => historicalTask.visualContextPlan?.items.map((item) => item.assetId) ?? []),
          ...(parent?.visualContextPlan?.items.map((item) => item.assetId) ?? []),
          ...currentAssetIds,
        ])];
        const originalDimensions = task.source?.kind === 'project' && options.loadImageDimensions
          ? await Promise.all(knownAssetIds.map(async (assetId) => ({ assetId, size: await abortable(controller.signal, () => options.loadImageDimensions!({ projectId: task.source!.id, assetId }, controller.signal)) })))
          : [];
        const messages: ChatRequest['messages'] = [{
          role: 'system',
          content: [
            task.designContext ? buildDesignContextPrompt(task.designContext) : '',
            buildVisualContextAnalysisInstruction({
              knownAssetIds,
              previousPlan: parent?.visualContextPlan,
            }),
            ...originalDimensions.flatMap(({ assetId, size }) => size ? [`Original image dimensions: assetId=${assetId}; ${size.width}x${size.height}px`] : []),
          ].filter(Boolean).join('\n\n'),
        }];
        for (const historicalTask of threadTasks) {
          const historicalAttachments = await loadAssets(historicalTask.contextAssetIds ?? []);
          const historicalParts = historicalAttachments.flatMap(({ assetId, attachment }) => imageParts(
            assetId,
            attachment,
            historicalTask.visualContextPlan?.items.find((item) => item.assetId === assetId)?.roles ?? [],
            'conversation-history',
          ));
          messages.push({
            role: 'user',
            content: [{ type: 'text', text: historicalTask.requestText ?? '' }, ...historicalParts],
          });
        }
        const storedAttachments = currentAssetIds.length ? await loadAssets(currentAssetIds) : [];
        const rawAttachments = input.attachments?.length ? input.attachments : [];
        const currentImageParts = storedAttachments.length
          ? storedAttachments.flatMap(({ assetId, attachment }) => imageParts(
              assetId,
              attachment,
              parent?.visualContextPlan?.items.find((item) => item.assetId === assetId)?.roles ?? [],
              'current-turn',
            ))
          : rawAttachments.map(imagePart);
        messages.push({ role: 'user', content: [{ type: 'text', text: input.message }, ...currentImageParts] });
        const request = { messages, ...(task.model ? { model: task.model } : {}) };
        let text = '';
        let cost: number | null = null;
        let streamed = false;
        let lastStreamProgressAt = 0;
        const publishStreamProgress = (force = false): void => {
          if (!text.trim()) return;
          const now = Date.now();
          if (!force && lastStreamProgressAt !== 0 && now - lastStreamProgressAt < streamedProgressIntervalMs) return;
          options.runtime.updateProgress(task.id, text);
          lastStreamProgressAt = now;
        };
        if (adapter.streamChat) {
          streamed = true;
          for await (const event of adapter.streamChat(request, controller.signal)) {
            controller.signal.throwIfAborted();
            if (event.text) {
              text += event.text;
              publishStreamProgress();
            }
          }
          publishStreamProgress(true);
        } else {
          const response = await adapter.chat(request, controller.signal);
          text = response.text;
          cost = response.cost;
        }
        controller.signal.throwIfAborted();
        if (!text.trim()) throw new Error('EMPTY_PROVIDER_RESPONSE');
        let parsed = parseVisualContextEnvelope(text);
        if (!parsed && knownAssetIds.length > 0) {
          // A readable brief is not evidence that the image roles were understood.
          // Repair once with the original images before asking the user to clarify.
          try {
            controller.signal.throwIfAborted();
            const repaired = await adapter.chat({
              ...request,
              messages: [
                ...messages,
                { role: 'assistant', content: text },
                { role: 'user', content: 'The previous response did not match the required JSON schema. Return the complete JSON envelope with brief, visualContext, and releasedAssetIds. Re-evaluate the image roles using the original request and images. A new composition using multiple references does not need an edit-target. If the user must clarify an editing target, ask the question in brief and set clarificationRequired true. Return JSON only.' },
              ],
            }, controller.signal);
            controller.signal.throwIfAborted();
            parsed = parseVisualContextEnvelope(repaired.text);
            cost = cost !== null && repaired.cost !== null ? cost + repaired.cost : null;
          } catch (error) {
            if (controller.signal.aborted) throw error;
            // Keep the useful brief and conservative plan if repair is unavailable.
          }
        }
        const conservative = deriveConservativeVisualContextPlan({
          previous: parent?.visualContextPlan,
          initialAttachmentAssetIds: task.designContext?.attachmentAssetIds ?? [],
          currentAssetIds,
          canvasAssetIds: task.designContext?.canvas.currentImageAssetIds ?? [],
        });
        const visualContextPlan: VisualContextPlan = parsed
          ? mergeVisualContextPlan({
              previous: parent?.visualContextPlan,
              proposed: parsed.visualContextPlan,
              releasedAssetIds: parsed.releasedAssetIds,
              requiredAssetIds: currentAssetIds,
              knownAssetIds,
            })
          : conservative;
        const brief = parsed?.brief ?? extractAnalysisBrief(text) ?? text.trim();
        options.runtime.updateVisualContextPlan(task.id, visualContextPlan);
        if (task.designContext) {
          const size = await resolveDesignSize(task.designContext, visualContextPlan, task.designContext.generationRatio ?? 'original', controller.signal);
          options.runtime.updateDesignContext(task.id, {
            ...task.designContext,
            canvas: { ...task.designContext.canvas, ...size },
          });
        }
        if (!streamed || brief !== text) options.runtime.updateProgress(task.id, brief);
        await options.runtime.complete(task.id, { text: brief, cost });
      } catch (error) {
        if (!options.runtime.get(task.id)) return;
        if (controller.signal.aborted) {
          if (options.runtime.get(task.id)?.cancelRequested) await options.runtime.complete(task.id);
          else await failTask(options.runtime, task.id, new Error('CONVERSATION_ABORTED'));
        } else {
          await failTask(options.runtime, task.id, error);
        }
      } finally {
        await finishCancellation(task.id);
        controllers.delete(task.id);
      }
    })();
    pending.add(execution);
    void execution.then(() => pending.delete(execution), () => pending.delete(execution));
  };
  const executePortfolioTask = async (task: TaskRecord, input: PortfolioAnalysisInput): Promise<void> => {
    const controller = controllerFor(task);
    const execution = (async (): Promise<void> => {
      try {
        const adapter = await resolveAdapter(input.connectionId, controller.signal);
        const analysis = await abortable(controller.signal, () => analyzePortfolio({
          designerDraftId: input.source.id,
          connectionId: input.connectionId,
          sources: input.sources,
          adapter: adapter.analyzeVision ? { analyzeVision: adapter.analyzeVision } : undefined,
          signal: controller.signal,
        }));
        if (containsSourceData(analysis.candidates, sourceDataValues(input.sources))) throw new Error('PORTFOLIO_RESPONSE_SOURCE_DATA');
        await options.runtime.complete(task.id, {
          text: JSON.stringify({ candidates: analysis.candidates }),
          cost: analysis.cost,
        });
      } catch (error) {
        if (!options.runtime.get(task.id)) return;
        if (controller.signal.aborted) await options.runtime.complete(task.id);
        else await failTask(options.runtime, task.id, error);
      } finally {
        await finishCancellation(task.id);
        controllers.delete(task.id);
      }
    })();
    pending.add(execution);
    void execution.then(() => pending.delete(execution), () => pending.delete(execution));
  };
  const createImageTask = (input: ImageGenerationInput | ImageEditSubmissionInput | DesignerArtworkGenerationInput, capability: 'image-generation' | 'image-editing' | 'local-transform'): TaskRecord => {
    const stableId = 'requestId' in input ? input.requestId : undefined;
    if (stableId !== undefined && (typeof stableId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/u.test(stableId))) throw new Error('TASK_REQUEST_INVALID');
    if (stableId && options.runtime.get(stableId)) throw new Error('TASK_REQUEST_EXISTS');
    const source = 'source' in input ? input.source : { kind: 'project' as const, id: input.projectId };
    const sourceDesignId = 'sourceDesignId' in input && input.sourceDesignId
      ? input.sourceDesignId
      : 'targetLayerId' in input ? input.targetLayerId : undefined;
    const task = createImageTaskRecord({
      id: stableId ?? taskId(),
      requestId: stableId ?? requestId(),
      requestText: input.prompt,
      source,
      ...('baseRevisionId' in input ? { baseRevisionId: input.baseRevisionId } : {}),
      ...('designerVersionId' in input ? { designerVersionId: input.designerVersionId } : {}),
      connectionId: input.connectionId,
      ...('model' in input ? { model: input.model } : {}),
      ...('size' in input ? { size: input.size } : {}),
      ...('count' in input ? { count: input.count } : {}),
      ...('tool' in input ? { tool: input.tool } : {}),
      ...('toolParams' in input ? { toolParams: input.toolParams } : {}),
      ...('projectDesign' in input && input.projectDesign ? {
        projectDesignOutput: {
          ...(input.projectDesign.sourceConversationTaskId ? { sourceConversationTaskId: input.projectDesign.sourceConversationTaskId } : {}),
          width: input.projectDesign.width,
          height: input.projectDesign.height,
          title: input.projectDesign.title,
        },
      } : {}),
      ...('region' in input ? { region: input.region } : {}),
      ...('sourceAssetId' in input ? { sourceAssetId: input.sourceAssetId } : {}),
      ...('referenceAssetIds' in input && input.referenceAssetIds?.length ? { contextAssetIds: input.referenceAssetIds } : {}),
      ...(sourceDesignId ? { sourceDesignId } : {}),
      ...('maskAssetId' in input ? { maskAssetId: input.maskAssetId } : {}),
      ...(capability === 'image-editing' ? {
        hasMask: 'mask' in input ? Boolean(input.mask) || Boolean(input.maskAssetId) : Boolean('maskAssetId' in input && input.maskAssetId),
      } : {}),
      capability,
    });
    return options.runtime.start(task);
  };
  const loadReferences = async (input: ImageEditSubmissionInput | ImageGenerationInput, signal: AbortSignal): Promise<Blob[]> => {
    const ids = input.referenceAssetIds ?? [];
    if (!Array.isArray(ids) || ids.length > 8 || new Set(ids).size !== ids.length
      || ids.some((id) => typeof id !== 'string' || !id.trim() || 'sourceAssetId' in input && id === input.sourceAssetId)) throw new Error('REFERENCE_ASSETS_INVALID');
    return Promise.all(ids.map(async (assetId) => {
      const reference = await abortable(signal, async () => options.loadSourceImage?.({ projectId: input.projectId, assetId }, signal));
      if (!reference) throw new Error('REFERENCE_ASSET_MISSING');
      return reference;
    }));
  };
  const prepareImageSubmission = async (input: ImageEditSubmissionInput, signal: AbortSignal): Promise<ImageEditInput> => {
    const image = input.image ?? (input.sourceAssetId && options.loadSourceImage
      ? await abortable(signal, () => options.loadSourceImage!({ projectId: input.projectId, assetId: input.sourceAssetId! }, signal))
      : undefined);
    if (!image) throw new Error('SOURCE_ASSET_MISSING');
    const mask = input.mask ?? (input.maskAssetId && options.loadMaskImage
      ? await abortable(signal, () => options.loadMaskImage!({ projectId: input.projectId, assetId: input.maskAssetId! }, signal))
      : undefined);
    if (input.maskAssetId && !mask) throw new Error('MASK_ASSET_MISSING');
    const backgroundAssetId = input.tool === 'replace-background' && input.toolParams?.source === 'asset'
      ? String(input.toolParams.backgroundAssetId ?? '').trim()
      : '';
    const background = backgroundAssetId && options.loadSourceImage
      ? await abortable(signal, () => options.loadSourceImage!({ projectId: input.projectId, assetId: backgroundAssetId }, signal))
      : undefined;
    if (backgroundAssetId && !background) throw new Error('BACKGROUND_ASSET_MISSING');
    const references = await loadReferences(input, signal);
    const referenceImages = [...(input.referenceImages ?? []), ...references, ...(background ? [background] : [])];
    const loadedInput: ImageEditInput = {
      ...input,
      image,
      ...(referenceImages.length ? { referenceImages } : {}),
      ...(mask ? { mask } : {}),
    };
    const resolvedInput = options.prepareImageEdit ? await abortable(signal, () => options.prepareImageEdit!(loadedInput, signal)) : loadedInput;
    signal.throwIfAborted();
    return resolvedInput;
  };
  const executeImageTask = async (task: TaskRecord, submittedInput: ImageGenerationInput | ImageEditSubmissionInput | DesignerArtworkGenerationInput, operation: 'generate' | 'edit'): Promise<void> => {
    const controller = controllerFor(task);
    const execution = (async (): Promise<void> => {
      let providerRequested = false;
      try {
        controller.signal.throwIfAborted();
        const input = operation === 'edit' ? await prepareImageSubmission(submittedInput as ImageEditSubmissionInput, controller.signal) : submittedInput as ImageGenerationInput | DesignerArtworkGenerationInput;
        const adapter = task.capability === 'local-transform' || task.imageCheckpoint ? undefined : await resolveAdapter(input.connectionId, controller.signal);
        if (adapter && operation === 'edit' && 'tool' in input && input.tool) {
          const imageInput = input as ImageEditInput;
          const definition = getToolDefinition(input.tool);
          if (definition.requiresMask && !imageInput.mask && !imageInput.maskAssetId) throw new Error('MASK_REQUIRED');
          if (input.tool === 'remove-watermark' && input.toolParams?.rightsConfirmed !== 'confirmed') throw new Error('RIGHTS_CONFIRMATION_REQUIRED');
          const validation = validateProviderToolCapability({
            tool: input.tool,
            hasMask: Boolean(imageInput.mask || imageInput.maskAssetId),
            requiresTransparency: definition.requiresTransparency,
            bytes: imageInput.image.size,
            width: input.tool === 'expand' ? input.projectDesign?.width : typeof input.toolParams?.width === 'number' ? input.toolParams.width : undefined,
            height: input.tool === 'expand' ? input.projectDesign?.height : typeof input.toolParams?.height === 'number' ? input.toolParams.height : undefined,
            params: input.toolParams,
          }, adapter.toolCapabilities ?? defaultProviderToolCapabilities);
          if (!validation.ok) throw new Error(`PROVIDER_${validation.reason}`);
        }
        let checkpoint = task.imageCheckpoint;
        providerRequested = !checkpoint && task.capability !== 'local-transform';
        const response: ImageResponse | undefined = checkpoint ? await options.loadCheckpoint!(checkpoint.id) as ImageResponse : task.capability === 'local-transform'
          ? (options.executeLocalImageTool ? await abortable(controller.signal, () => options.executeLocalImageTool!(input as ImageEditInput, controller.signal)) : undefined)
          : await runtimeAdapter.requestImage({
            taskId: task.id, model: input.model, signal: controller.signal, resolve: adapter?.resolveImageOperations,
            capability: operation === 'generate' ? 'image-generation' : 'image-editing',
            send: async (metadata) => {
              if (operation === 'generate' && adapter?.generateImage) {
                const references = 'referenceAssetIds' in input ? await loadReferences(input, controller.signal) : [];
                return adapter.generateImage({
                  prompt: input.prompt.trim(), ...(input.model ? { model: input.model } : {}), ...(input.size ? { size: input.size } : {}),
                  ...('count' in input && input.count !== undefined ? { count: input.count } : {}),
                  ...(references.length ? { referenceImages: references } : {}), ...metadata,
                }, controller.signal);
              }
              if (operation !== 'edit' || !adapter?.editImage) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
              const edit = input as ImageEditInput;
              return adapter.editImage({
                ...metadata,
                prompt: edit.prompt.trim(),
                image: edit.image,
                ...(edit.referenceImages?.length ? { referenceImages: [...edit.referenceImages] } : {}),
                ...(edit.mask ? { mask: edit.mask } : {}),
                ...(edit.model ? { model: edit.model } : {}),
                ...(edit.size ? { size: edit.size } : {}),
                ...(edit.tool ? { tool: edit.tool } : {}),
                ...(edit.toolParams ? { toolParams: { ...edit.toolParams } } : {}),
                ...(edit.region ? { region: edit.region } : {}),
                ...(edit.tool === 'remove-background' ? { requiresTransparency: true } : {}),
                ...(edit.toolParams?.width ? { width: Number(edit.toolParams.width) } : {}),
                ...(edit.toolParams?.height ? { height: Number(edit.toolParams.height) } : {}),
                bytes: edit.image.size,
              }, controller.signal);
            },
          });
        if (!response) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
        if (!isTaskActive(task.id)) return;
        if (response.images.length === 0) throw new Error('IMAGE_RESULT_EMPTY');
        if (!checkpoint) {
          checkpoint = { id: `output-${crypto.randomUUID()}`, stage: 'generated', designIds: response.images.map(() => `design-${crypto.randomUUID()}`) };
          await options.saveCheckpoint!(checkpoint.id, response);
          options.runtime.updatePreparation(task.id, { imageCheckpoint: checkpoint });
          await options.runtime.flush();
        }
        const normalizedImages = checkpoint.stage === 'generated' && options.normalizeImageResult
          ? await abortable(controller.signal, () => options.normalizeImageResult!(input, response.images, controller.signal))
          : response.images;
        if (normalizedImages.length === 0) throw new Error('IMAGE_RESULT_EMPTY');
        if (checkpoint.stage === 'generated' && options.validateImageResult) await abortable(controller.signal, () => options.validateImageResult!(input, normalizedImages, controller.signal));
        controller.signal.throwIfAborted();
        if (checkpoint.stage === 'generated') {
          const id = `output-${crypto.randomUUID()}`;
          await options.saveCheckpoint!(id, { ...response, images: normalizedImages });
          checkpoint = { ...checkpoint, id, stage: 'ready' };
          options.runtime.updatePreparation(task.id, { imageCheckpoint: checkpoint });
          await options.runtime.flush();
        }
        const projectDesign = operation === 'edit' && 'projectDesign' in input ? input.projectDesign : undefined;
        if (!isTaskActive(task.id)) return;
        const projectId = 'projectId' in input ? input.projectId : undefined;
        const outputImages = projectDesign ? normalizedImages.slice(0, 1) : normalizedImages;
        const assetIds = checkpoint.assetIds ?? (task.source?.kind === 'designer-draft'
          ? (options.persistDesignerArtwork
            ? await options.persistDesignerArtwork({ designerDraftId: task.source.id, images: outputImages }, controller.signal)
            : (() => { throw new Error('DESIGNER_ARTWORK_PERSISTENCE_UNAVAILABLE'); })())
          : (options.persistGeneratedImages && 'projectId' in input
            ? await options.persistGeneratedImages({ projectId: input.projectId, images: outputImages }, controller.signal)
            : []));
        checkpoint = { ...checkpoint, stage: 'imported', assetIds };
        options.runtime.updatePreparation(task.id, { imageCheckpoint: checkpoint });
        await options.runtime.flush();
        if (!isTaskActive(task.id)) return;
        if (projectDesign) {
          if (!options.persistProjectDesigns || !projectId) throw new Error('PROJECT_DESIGN_PERSISTENCE_UNAVAILABLE');
          await options.persistProjectDesigns({
            projectId,
            designs: assetIds.map((assetId, index) => ({
              id: checkpoint!.designIds[index]!,
              projectId,
              assetId,
              sourceTaskId: task.id,
              ...(projectDesign.sourceConversationTaskId ? { sourceConversationTaskId: projectDesign.sourceConversationTaskId } : {}),
              width: projectDesign.width,
              height: projectDesign.height,
              title: projectDesign.title,
              createdAt: new Date().toISOString(),
            })),
          }, controller.signal);
        }
        controller.signal.throwIfAborted();
        const editInput = operation === 'edit' ? input as ImageEditInput : undefined;
        const currentTask = options.runtime.get(task.id) ?? task;
        await options.runtime.complete(task.id, {
          assetIds,
          imageCount: outputImages.length,
          cost: response.cost,
          ...(editInput && task.source?.kind === 'project' && editInput.tool && editInput.sourceAssetId && editInput.beforeScene && assetIds[0]
            ? {
              toolCandidate: {
                taskId: task.id,
                tool: editInput.tool,
                sourceAssetId: editInput.sourceAssetId,
                baseRevisionId: task.baseRevisionId ?? null,
                resultAssetId: assetIds[0],
                beforeScene: editInput.beforeScene,
                candidateScene: buildToolCandidateScene(editInput.beforeScene, editInput.sourceAssetId, assetIds[0], editInput.targetLayerId, editInput.tool, editInput.toolParams, editInput.projectDesign),
                toolParams: editInput.toolParams,
                providerId: currentTask.providerId,
                model: currentTask.model,
                remoteRequestId: currentTask.remoteRequestId,
              },
            }
            : {}),
          ...(task.source?.kind === 'project' ? {
            candidate: {
              id: `candidate-${task.id}`,
              baseRevisionId: currentTask.baseRevisionId ?? null,
              assetIds: [...assetIds],
              ...(assetIds[0] ? { sceneAssetId: assetIds[0] } : {}),
              ...(task.parentConversationTaskId ? { parentConversationTaskId: task.parentConversationTaskId } : {}),
              ...(task.designerVersionId ? { designerVersionId: task.designerVersionId } : {}),
              createdAt: new Date().toISOString(),
            },
          } : {}),
        });
      } catch (error) {
        if (!options.runtime.get(task.id)) return;
        if (controller.signal.aborted) await options.runtime.complete(task.id);
        else if (providerRequested && isAmbiguousImageFailure(error)) { options.runtime.markUnknown(task.id, 'PROVIDER_RESULT_UNKNOWN', providerFailure(error)); await options.runtime.flush(); }
        else await failTask(options.runtime, task.id, error);
      } finally { await finishCancellation(task.id); controllers.delete(task.id); }
    })();
    pending.add(execution);
    void execution.then(() => pending.delete(execution), () => pending.delete(execution));
  };
  const submitConversation = async (input: ConversationInput): Promise<TaskRecord> => {
    accepting();
    const source = input.source ?? (input.projectId?.trim() ? { kind: 'project' as const, id: input.projectId.trim() } : undefined);
    if (!source?.id.trim() || !input.connectionId.trim() || !input.message.trim()) throw new Error('CONVERSATION_BINDING_REQUIRED');
    const existingThreadTasks = input.analysisThreadId
      ? options.runtime.list().filter((candidate) => candidate.capability === 'conversation' && candidate.analysisThreadId === input.analysisThreadId)
      : [];
    const parent = input.conversationParentTaskId
      ? options.runtime.get(input.conversationParentTaskId)
      : latestConversationTask(existingThreadTasks.filter((candidate) => candidate.state === 'completed'));
    if (parent && (parent.source?.kind !== source.kind || parent.source.id !== source.id)) throw new Error('CONVERSATION_CONTEXT_MISMATCH');
    if (parent?.analysisThreadId && input.analysisThreadId && parent.analysisThreadId !== input.analysisThreadId) throw new Error('CONVERSATION_CONTEXT_MISMATCH');
    const analysisThreadId = input.analysisThreadId ?? parent?.analysisThreadId ?? `analysis-${crypto.randomUUID()}`;
    if (options.runtime.list().some((candidate) => candidate.capability === 'conversation' && candidate.analysisThreadId === analysisThreadId && (candidate.state === 'queued' || candidate.state === 'running'))) throw new Error('CONVERSATION_THREAD_BUSY');
    const preparationId = `input-${crypto.randomUUID()}`;
    const initial = options.runtime.start({ id: taskId(), requestId: requestId(), preparation: { kind: 'conversation', inputId: preparationId, completed: false }, requestText: input.message.trim(), source, analysisThreadId, providerId: input.connectionId, capability: 'conversation', createdAt: new Date().toISOString() });
    const controller = controllerFor(initial);
    const { signal } = controller;
    const preparation = (async () => {
      try {
        await options.saveCheckpoint!(preparationId, { ...input, analysisThreadId, ...(parent ? { conversationParentTaskId: parent.id } : {}) });
        signal.throwIfAborted();
        const attachmentAssetIds = source.kind === 'project' && options.persistConversationAttachments && input.attachments?.length
          ? await options.persistConversationAttachments({ projectId: source.id, attachments: input.attachments }, signal)
          : [];
        const referencedAssetIds = [...new Set(input.referencedAssetIds ?? [])];
        if (referencedAssetIds.length && options.loadContextImage) {
          const referenced = await abortable(signal, () => Promise.all(referencedAssetIds.map((assetId) => options.loadContextImage!({ projectId: source.id, assetId }, signal))));
          if (referenced.some((asset) => !asset)) throw new Error('CONTEXT_ASSET_MISSING');
        }
        const designContext = parent?.designContext
          ? structuredClone(parent.designContext)
          : source.kind === 'project' && options.resolveDesignContext
            ? await abortable(signal, () => options.resolveDesignContext!({ input, attachmentAssetIds }, signal))
            : undefined;
        const explicitAssetIds = [...new Set([...attachmentAssetIds, ...referencedAssetIds])];
        const inheritedGeneratedAssetIds = parent && explicitAssetIds.length === 0
          ? latestGeneratedAssetIds(options.runtime.list(), input, analysisThreadId)
          : [];
        const contextAssetIds = [...new Set([...explicitAssetIds, ...inheritedGeneratedAssetIds])];
        signal.throwIfAborted();
        const task = options.runtime.updatePreparation(initial.id, {
          preparation: { kind: 'conversation', inputId: preparationId, completed: true },
          requestText: input.message.trim(),
          source,
          ...(input.baseRevisionId === undefined ? {} : { baseRevisionId: input.baseRevisionId }),
          ...(input.model?.trim() ? { model: input.model.trim() } : {}),
          analysisThreadId,
          ...(parent ? { conversationParentTaskId: parent.id } : {}),
          ...((input.designerVersionId ?? (designContext?.designerSnapshot?.id as string | undefined)) ? { designerVersionId: input.designerVersionId ?? designContext?.designerSnapshot?.id as string } : {}),
          ...(contextAssetIds.length ? { contextAssetIds } : {}),
          ...(designContext ? { contextVersion: designContext.version, designContext } : {}),
          providerId: input.connectionId,
          capability: 'conversation',
        })!;
        await options.runtime.flush();
        await executeTask(task, input);
        return task;
      } catch (error) {
        if (signal.aborted) { await finishCancellation(initial.id); return options.runtime.get(initial.id)!; }
        await failTask(options.runtime, initial.id, error);
        throw error;
      }
    })();
    pending.add(preparation);
    try { return await preparation; }
    finally {
      pending.delete(preparation);
      if (!isTaskActive(initial.id)) controllers.delete(initial.id);
    }
  };
  const prepareDesignGeneration = async (task: TaskRecord, signal?: AbortSignal, onlySlots?: readonly DesignGenerationSlotId[]) => {
    const context = task.designContext;
    if (!context || task.source?.kind !== 'project' || !task.providerId) throw new Error('DESIGN_CONTEXT_UNAVAILABLE');
    const resumable = task.generationSlots?.filter((slot) => !onlySlots || onlySlots.includes(slot.id));
    const localOnly = Boolean(resumable?.length && resumable.every((slot) => slot.checkpoint && slot.checkpoint.stage !== 'generated'));
    const adapter: ConversationAdapter = localOnly ? { chat: async () => { throw new Error('LOCAL_RESUME_ONLY'); } } : await resolveAdapter(task.providerId, signal);
    const plan = task.visualContextPlan ?? deriveConservativeVisualContextPlan({
      previous: undefined,
      initialAttachmentAssetIds: context.attachmentAssetIds,
      currentAssetIds: task.contextAssetIds ?? [],
      canvasAssetIds: context.canvas.currentImageAssetIds,
    });
    if (plan.clarificationRequired) throw new Error('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
    const items = localOnly ? [] : orderedVisualContextItems(plan);
    const loaded = await Promise.all(items.map(async (item) => ({
      item,
      image: await loadVisualBlob(task.source!.id, item, signal),
    })));
    if (loaded.some(({ image }) => !image)) throw new Error('CONTEXT_ASSET_MISSING');
    const visualInputs = loaded as Array<{ item: VisualContextItem; image: Blob }>;
    const editTarget = visualInputs.find(({ item }) => item.roles.includes('edit-target'));
    if (!localOnly && task.agentPlan?.action === 'edit' && !adapter.editImage) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
    return {
      context,
      adapter,
      editTarget,
      referenceImages: visualInputs.filter((entry) => entry !== editTarget).map(({ image }) => image),
      generationReferenceImages: visualInputs.map(({ image }) => image),
      visualManifest: buildGenerationVisualManifest(items),
    };
  };
  const requestDrawingPlan = async (task: TaskRecord, reasoner: Pick<ConversationAdapter, 'chat' | 'streamChat'>, request: ChatRequest, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted();
    options.runtime.appendAgentEvent(task.id, { kind: 'planning' });
    const eventIndex = options.runtime.get(task.id)!.agentEvents!.length - 1;
    let text = '';
    let lastPublishedAt = 0;
    let published = '';
    const publish = (force = false) => {
      signal.throwIfAborted();
      const summary = extractDrawingSummary(text);
      if (!summary || summary === published || !force && lastPublishedAt && Date.now() - lastPublishedAt < streamedProgressIntervalMs) return;
      options.runtime.updateAgentEventDetail(task.id, eventIndex, summary);
      lastPublishedAt = Date.now(); published = summary;
    };
    if (reasoner.streamChat) {
      const iterator = reasoner.streamChat(request, signal)[Symbol.asyncIterator]();
      try {
        while (true) {
          const entry = await abortable(signal, () => iterator.next());
          if (entry.done) break;
          const chunk = entry.value;
          signal.throwIfAborted();
          text += chunk.text;
          if (text.length > 256_000) throw new Error('DRAWING_PLAN_INVALID');
          publish();
        }
      } finally { void iterator.return?.().catch(() => undefined); }
    } else {
      text = (await abortable(signal, () => reasoner.chat(request, signal))).text;
    }
    publish(true);
    return text;
  };
  const planDrawing = async (task: TaskRecord, signal: AbortSignal): Promise<TaskRecord> => {
    if (!options.resolveDrawingReasoner || task.agentPlan) return task;
    const reasoner = await abortable(signal, () => options.resolveDrawingReasoner!(task.providerId!));
    signal.throwIfAborted();
    const knownIds = task.intentAssetIds ?? task.contextAssetIds ?? [];
    const intentPrompt = drawingIntentPrompt(task, options.runtime.list());
    const response = await requestDrawingPlan(task, reasoner, { messages: [{ role: 'system', content: drawingPlanningInstruction }, { role: 'user', content: intentPrompt }] }, signal);
    signal.throwIfAborted();
    let plan = parseDrawingPlan(response, knownIds, true);
    const ancestors = drawingAncestors(options.runtime.get(task.conversationParentTaskId ?? ''), options.runtime.list(), task.source!.id, task.designContext?.libraryId);
    const explicitIds = task.explicitAssetIds ?? task.contextAssetIds ?? [];
    const parent = ancestors[0];
    const clarificationIds = parent?.agentPlan?.action === 'clarify' && task.conversationParentTaskId === parent.id ? parent.contextAssetIds ?? [] : [];
    const currentIds = new Set([...explicitIds, ...clarificationIds]);
    const permittedReferences = (proposed: typeof plan): boolean => proposed.visualContext.items.every((item) => currentIds.has(item.assetId)) || hasHistoricalImageInstruction(proposed, task.requestText ?? '');
    if (!permittedReferences(plan)) {
      options.runtime.appendAgentEvent(task.id, { kind: 'context', detail: '本轮未要求引用历史图片，重新整理为独立作图。' });
      const revised = await requestDrawingPlan(task, reasoner, { messages: [
        { role: 'system', content: drawingPlanningInstruction },
        { role: 'user', content: `${intentPrompt}\nCorrection: The current user did not request historical image reuse. Rebuild the complete plan, brief, outputs and public summary from the user intent without importing old image appearance, style or layout. Allowed visualContext image IDs: ${JSON.stringify([...currentIds])}. If empty, visualContext.items must be [] and omit sizeReferenceAssetId. Do not claim any image was selected by the user.` },
      ] }, signal);
      signal.throwIfAborted();
      plan = parseDrawingPlan(revised, knownIds, true);
      if (!plan.visualContext.items.every((item) => currentIds.has(item.assetId))) throw new Error('DRAWING_PLAN_INVALID');
    }
    if (plan.relatedTaskId && !ancestors.some((entry) => entry.id === plan.relatedTaskId)) throw new Error('DRAWING_PLAN_INVALID');
    const resolvePlan = (proposed: typeof plan) => {
      const outputCount = proposed.outputCount ?? task.defaultImageCount ?? 1;
      const contextMode = proposed.contextMode ?? (proposed.action === 'edit' ? 'continue' : 'new');
      return { ...proposed, contextMode, outputCount, outputs: proposed.outputs ?? Array.from({ length: outputCount }, () => ({ brief: proposed.brief })) };
    };
    plan = resolvePlan(plan);
    if (plan.visualContext.items.length && plan.action !== 'clarify') {
      options.runtime.appendAgentEvent(task.id, { kind: 'context', detail: `读取本轮选定的 ${plan.visualContext.items.length} 张图片，确认用途。` });
      const selectedIds = plan.visualContext.items.map((item) => item.assetId);
      const parts: import('../providers/adapter').ChatContentPart[] = [{ type: 'text', text: `Visual planning pass. Confirm the selected images against the current intent. Keep output count and contextMode. Do not add assets outside this selected set. Return the same JSON plan schema.\n${intentPrompt}\nInitial plan: ${JSON.stringify(plan)}` }];
      for (const item of plan.visualContext.items) {
        const image = await abortable(signal, async () => options.loadContextImage?.({ projectId: task.source!.id, assetId: item.assetId }, signal));
        if (!image) throw new Error('CONTEXT_ASSET_MISSING');
        const dimensions = await abortable(signal, async () => options.loadImageDimensions?.({ projectId: task.source!.id, assetId: item.assetId }, signal));
        signal.throwIfAborted();
        parts.push({ type: 'text', text: `Image assetId=${item.assetId}; roles=${item.roles.join(',')}; original pixels=${dimensions ? `${dimensions.width}x${dimensions.height}` : 'unknown'}` }, { type: 'image_url', image_url: { url: `data:${image.mimeType};base64,${Buffer.from(image.bytes).toString('base64')}` } });
      }
      const visualResponse = await requestDrawingPlan(task, reasoner, { messages: [{ role: 'system', content: drawingPlanningInstruction }, { role: 'user', content: parts }] }, signal);
      signal.throwIfAborted();
      const visualPlan = parseDrawingPlan(visualResponse, selectedIds, true);
      if (!permittedReferences(visualPlan)) throw new Error('DRAWING_PLAN_INVALID');
      if (visualPlan.outputCount !== undefined && visualPlan.outputCount !== plan.outputCount || visualPlan.contextMode !== undefined && visualPlan.contextMode !== plan.contextMode) throw new Error('DRAWING_PLAN_INVALID');
      plan = resolvePlan({ ...visualPlan, outputCount: plan.outputCount, contextMode: plan.contextMode, relatedTaskId: plan.relatedTaskId, outputs: visualPlan.outputs ?? plan.outputs });
    }
    let context = task.designContext!;
    if (['generate', 'edit'].includes(plan.action) && context.generationRatio === 'original' && plan.visualContext.items.length && !plan.visualContext.sizeReferenceAssetId) throw new Error('SIZE_REFERENCE_UNRESOLVED');
    if (['generate', 'edit'].includes(plan.action) && context.generationRatio === 'original' && plan.visualContext.sizeReferenceAssetId) {
      const dimensions = await abortable(signal, async () => options.loadImageDimensions?.({ projectId: task.source!.id, assetId: plan.visualContext.sizeReferenceAssetId! }, signal));
      if (!dimensions) throw new Error('SIZE_REFERENCE_UNRESOLVED');
      context = { ...context, canvas: { ...context.canvas, ...resolveGenerationRatioSize('original', dimensions) } };
    }
    signal.throwIfAborted();
    options.runtime.updateAgentPlan(task.id, plan);
    options.runtime.updateVisualContextPlan(task.id, plan.visualContext);
    options.runtime.updateDesignContext(task.id, { ...context, assistantBrief: plan.brief });
    if (['generate', 'edit'].includes(plan.action)) options.runtime.appendAgentEvent(task.id, { kind: 'context', detail: `${context.generationRatio === 'original' && plan.visualContext.sizeReferenceAssetId ? '沿用原图尺寸' : '输出尺寸'}：${context.canvas.width} × ${context.canvas.height}` });
    options.runtime.appendAgentEvent(task.id, { kind: plan.action === 'clarify' ? 'clarification' : plan.action === 'discuss' ? 'discussion' : 'planning', detail: `${plan.action === 'generate' ? '新建图片' : plan.action === 'edit' ? '修改指定图片' : plan.action === 'discuss' ? '文字回复' : '等待澄清'}${['generate', 'edit'].includes(plan.action) ? ` · ${plan.outputCount} 张独立图片 · 使用 ${plan.visualContext.items.length} 张参考图片` : ''}` });
    if (plan.action === 'clarify' || plan.action === 'discuss') await options.runtime.complete(task.id, { text: plan.message! });
    await options.runtime.flush();
    return options.runtime.get(task.id)!;
  };
  const inspectDrawing = async (task: TaskRecord, image: GeneratedImage, signal: AbortSignal, outputBrief?: string): Promise<DrawingReview> => {
    try {
      const reasoner = await abortable(signal, () => options.resolveDrawingReasoner!(task.providerId!));
      if (!reasoner.analyzeVision || !options.generatedImageForReview) throw new Error('DRAWING_REVIEW_UNAVAILABLE');
      const generated = await abortable(signal, () => options.generatedImageForReview!(image, signal));
      signal.throwIfAborted();
      const references = await Promise.all((task.visualContextPlan?.items ?? []).slice(0, 8).map(async (item) => {
        const image = await abortable(signal, async () => options.loadContextImage?.({ projectId: task.source!.id, assetId: item.assetId }, signal));
        if (!image) throw new Error('CONTEXT_ASSET_MISSING');
        return { base64: Buffer.from(image.bytes).toString('base64'), mimeType: image.mimeType };
      }));
      signal.throwIfAborted();
      options.runtime.appendAgentEvent(task.id, { kind: 'checking' });
      const response = await reasoner.analyzeVision({ images: [generated, ...references], prompt: `Review one independent image file only, not the entire batch. This output must implement: ${outputBrief ?? task.agentPlan!.brief}. Do not demand that it contain the other requested output files. Image 1 is the generated output; subsequent images are references in manifest order: ${JSON.stringify(task.visualContextPlan?.items.slice(0, 8) ?? [])}. Check the actual generated image against the user's request and acceptance checks. Return JSON only: {verdict:"passed"|"needs-review"|"unverified",summary:string,resultDescription:string,issues:string[]}. resultDescription is the final user-facing description of this actual output, separate from the quality check summary. In 1-2 concise sentences (at most 240 characters), describe the visible subject, composition and styling; for edits describe the observable change versus the supplied edit-target and what was retained. Describe only what is visible, including imperfections; do not repeat plans, process, checklists, asset IDs or claim the request is fully satisfied. Do not expose private reasoning. Report visible concrete mismatches; never claim certainty about identity or facts you cannot verify. Use unverified if uncertain. Match the user's language.\nUser request: ${task.requestText}\nBrief: ${task.agentPlan!.brief}\nChecks: ${task.agentPlan!.checks.join('; ')}` }, signal);
      signal.throwIfAborted();
      return parseDrawingReview(response.text);
    } catch {
      signal.throwIfAborted();
      return { verdict: 'unverified', summary: '图片已生成，但视觉检查未能完成。', issues: [] };
    }
  };
  const reviewDrawing = async (task: TaskRecord, image: GeneratedImage, signal: AbortSignal, outputBrief?: string): Promise<DrawingReview> => {
    try { return await withDeadline(signal, options.reviewTimeoutMs ?? 90_000, 'REVIEW_TIMEOUT', (child) => inspectDrawing(task, image, child, outputBrief)); }
    catch (error) { signal.throwIfAborted(); return { verdict: 'unverified', summary: error instanceof Error && error.message === 'REVIEW_TIMEOUT' ? '视觉检查超时，已保留生成图片。' : '视觉检查未完成，已保留生成图片。', issues: [] }; }
  };
  const executeDesignGeneration = async (task: TaskRecord, onlySlots?: readonly DesignGenerationSlotId[]): Promise<void> => {
    const controllersForTask = new Map<DesignGenerationSlotId, AbortController>();
    const planningController = controllerFor(task);
    const executionAttempt = task.attempt;
    const currentAttempt = (): boolean => {
      const current = options.runtime.get(task.id);
      return Boolean(current && current.attempt === executionAttempt && (!task.generationSlots || task.generationSlots.every((slot) => (!onlySlots || onlySlots.includes(slot.id)) ? current.generationSlots?.find((entry) => entry.id === slot.id)?.attempt === slot.attempt : true)));
    };
    const execution = (async (): Promise<void> => {
      if (!isTaskActive(task.id)) return;
      let slotIds = onlySlots ?? task.generationSlots?.map((slot) => slot.id) ?? [];
      let prepared: Awaited<ReturnType<typeof prepareDesignGeneration>>;
      try {
        if (task.agentTurn) task = await withDeadline(planningController.signal, options.providerTimeoutMs ?? 120_000, 'PROVIDER_STAGE_TIMEOUT', (signal) => planDrawing(task, signal));
        if (!currentAttempt() || !isTaskActive(task.id)) return;
        slotIds = onlySlots ?? task.generationSlots?.map((slot) => slot.id) ?? [];
        prepared = await abortable(planningController.signal, () => prepareDesignGeneration(task, planningController.signal, slotIds));
      } catch (error) {
        if (!currentAttempt() || !isTaskActive(task.id)) return;
        const failure = providerFailure(error);
        if (!slotIds.length) {
          await options.runtime.fail(task.id, classifyTaskErrorCode(error), failure);
          if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'failed' });
          return;
        }
        for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, {
          state: 'failed',
          errorCode: classifyTaskErrorCode(error),
          ...(failure ? { providerFailure: failure } : {}),
        });
        await options.runtime.settleGenerationBatch(task.id);
        if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'failed' });
        return;
      }
      if (!currentAttempt() || !isTaskActive(task.id)) return;
      if (options.runtime.get(task.id)?.cancelRequested) {
        for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, {
          state: 'cancelled',
          errorCode: 'CANCELLED',
          providerFailure: { kind: 'cancelled' },
        });
        await options.runtime.settleGenerationBatch(task.id);
        if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'cancelled' });
        return;
      }
      generationControllers.set(task.id, controllersForTask);
      for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, { state: 'running' });
      if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'generation' });
      const requests = slotIds.map(async (slotId) => {
        if (!isTaskActive(task.id)) return;
        const slot = options.runtime.get(task.id)?.generationSlots?.find((candidate) => candidate.id === slotId);
        if (!slot) throw new Error('GENERATION_SLOT_NOT_FOUND');
        const controller = new AbortController();
        controllersForTask.set(slotId, controller);
        const failureStage: { value: 'provider' | 'asset-persistence' | 'design-persistence' } = { value: 'provider' };
        let remoteRequestId: string | undefined;
        try {
          const prompt = `${task.agentTurn ? drawingTurnPrompt(task, options.runtime.list()) : task.requestText ?? generationPrompt(prepared.context, prepared.context.assistantBrief)}\n\n${prepared.visualManifest}\n\n${task.agentTurn ? `Independent output ${(task.generationSlots?.findIndex((entry) => entry.id === slot.id) ?? 0) + 1} of ${task.count}. Return only this one file, not a collage.\nOutput-specific brief` : 'Candidate direction'}\n${slot.direction}`;
          const size = `${prepared.context.canvas.width}x${prepared.context.canvas.height}`;
          const editInput: ImageEditInput | undefined = prepared.editTarget ? {
            projectId: task.source!.id, connectionId: task.providerId!, prompt, image: prepared.editTarget.image,
            ...(task.model ? { model: task.model } : {}), ...(prepared.referenceImages.length ? { referenceImages: prepared.referenceImages } : {}), size,
          } : undefined;
          const providerEdit = !slot.checkpoint || slot.checkpoint.stage === 'generated' ? editInput && options.prepareImageEdit ? await abortable(controller.signal, () => options.prepareImageEdit!(editInput, controller.signal)) : editInput : undefined;
          controller.signal.throwIfAborted();
          if (!currentAttempt() || !isTaskActive(task.id)) return;
          let checkpoint = slot.checkpoint;
          let review = checkpoint?.review;
          let cost = checkpoint?.cost ?? null;
          if (!checkpoint) {
            const edit = Boolean(prepared.editTarget && prepared.adapter.editImage);
            const response = await runtimeAdapter.requestImage({
              taskId: task.id, operationId: slotId, model: task.model, signal: controller.signal, resolve: prepared.adapter.resolveImageOperations,
              capability: edit ? 'image-editing' : 'image-generation',
              send: async (metadata) => {
                if (edit) return prepared.adapter.editImage!({ ...providerEdit!, ...metadata }, controller.signal);
                if (!prepared.adapter.generateImage) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
                return prepared.adapter.generateImage({ prompt, ...(task.model ? { model: task.model } : {}), ...(prepared.generationReferenceImages.length ? { referenceImages: prepared.generationReferenceImages } : {}), size, count: 1, ...metadata }, controller.signal);
              },
            });
            if (!currentAttempt() || !isTaskActive(task.id)) return;
            if (!response) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
            if (!response.images[0]) throw new Error('IMAGE_RESULT_EMPTY');
            remoteRequestId = response.remoteRequestId;
            checkpoint = { id: `output-${crypto.randomUUID()}`, designId: `design-${crypto.randomUUID()}`, stage: 'generated', cost: response.cost };
            await options.saveCheckpoint!(checkpoint.id, response.images[0]);
            options.runtime.updateGenerationSlot(task.id, slotId, { checkpoint, ...(remoteRequestId ? { remoteRequestId } : {}) });
            await options.runtime.flush();
          }
          cost = checkpoint.cost;
          if (checkpoint.stage === 'generated') {
            const image = await options.loadCheckpoint!(checkpoint.id) as GeneratedImage;
            let normalizedImage = options.normalizeDesignGenerationResult
              ? await abortable(controller.signal, () => options.normalizeDesignGenerationResult!(prepared.context.canvas, image, providerEdit?.providerCanvas, controller.signal))
              : image;
            controller.signal.throwIfAborted();
            if (!currentAttempt() || !isTaskActive(task.id)) return;
            if (task.agentPlan && options.resolveDrawingReasoner) {
              review = await abortable(controller.signal, () => reviewDrawing(task, normalizedImage, controller.signal, slot.direction));
              if (!checkpoint.correctionAttempted && review.verdict === 'needs-review' && prepared.adapter.editImage && options.generatedImageForReview) {
                options.runtime.appendAgentEvent(task.id, { kind: 'correcting', detail: `修正图片 ${(task.generationSlots?.findIndex((entry) => entry.id === slot.id) ?? 0) + 1} 的检查问题` });
                try {
                  const source = await abortable(controller.signal, () => options.generatedImageForReview!(normalizedImage, controller.signal));
                  controller.signal.throwIfAborted();
                  const correctionInput: ImageEditInput = { projectId: task.source!.id, connectionId: task.providerId!, prompt: `${prompt}\nCorrect these visible issues only, preserving all correct details: ${review.issues.join('; ')}`, image: new Blob([Uint8Array.from(atob(source.base64), (char) => char.charCodeAt(0))], { type: source.mimeType }), ...(prepared.generationReferenceImages.length ? { referenceImages: prepared.generationReferenceImages } : {}), size, ...(task.model ? { model: task.model } : {}) };
                  const providerCorrection = options.prepareImageEdit ? await abortable(controller.signal, () => options.prepareImageEdit!(correctionInput, controller.signal)) : correctionInput;
                  controller.signal.throwIfAborted();
                  checkpoint = { ...checkpoint, correctionAttempted: true, review };
                  options.runtime.updateGenerationSlot(task.id, slotId, { checkpoint });
                  await options.runtime.flush();
                  const corrected = await runtimeAdapter.requestImage({
                    taskId: task.id, operationId: slotId, model: task.model, signal: controller.signal, resolve: prepared.adapter.resolveImageOperations,
                    capability: 'image-editing', correction: true,
                    send: (metadata) => prepared.adapter.editImage!({ ...providerCorrection, ...metadata }, controller.signal),
                  });
                  remoteRequestId = corrected.remoteRequestId ?? remoteRequestId;
                  cost = cost === null || corrected.cost === null ? null : cost + corrected.cost;
                  if (!corrected.images[0]) throw new Error('IMAGE_RESULT_EMPTY');
                  const correctionId = `output-${crypto.randomUUID()}`;
                  await options.saveCheckpoint!(correctionId, corrected.images[0]);
                  checkpoint = { ...checkpoint, id: correctionId, cost };
                  options.runtime.updateGenerationSlot(task.id, slotId, { checkpoint });
                  await options.runtime.flush();
                  const correctedImage = options.normalizeDesignGenerationResult ? await abortable(controller.signal, () => options.normalizeDesignGenerationResult!(prepared.context.canvas, corrected.images[0]!, providerCorrection.providerCanvas, controller.signal)) : corrected.images[0];
                  controller.signal.throwIfAborted();
                  normalizedImage = correctedImage;
                  review = await abortable(controller.signal, () => reviewDrawing(task, normalizedImage, controller.signal, slot.direction));
                } catch {
                  controller.signal.throwIfAborted();
                  cost = null;
                  review = { ...review, summary: `${review.summary} 自动修正未完成，保留当前图片。` };
                }
              }
              if (!currentAttempt() || !isTaskActive(task.id)) return;
              options.runtime.appendAgentEvent(task.id, { kind: 'checking', detail: `图片 ${(task.generationSlots?.findIndex((entry) => entry.id === slot.id) ?? 0) + 1} · ${review.verdict === 'passed' ? '已检查' : review.verdict === 'needs-review' ? '需留意' : '未验证'}` });
            }
            const readyId = `output-${crypto.randomUUID()}`;
            await options.saveCheckpoint!(readyId, normalizedImage);
            checkpoint = { ...checkpoint, id: readyId, stage: 'ready', cost, ...(review ? { review } : {}) };
            options.runtime.updateGenerationSlot(task.id, slotId, { checkpoint });
            await options.runtime.flush();
          }
          const assetId = await persistDrawingOutput(task.source!.id, async () => {
            controller.signal.throwIfAborted();
            if (!currentAttempt() || !isTaskActive(task.id)) return undefined;
            if (!checkpoint!.assetId) {
              failureStage.value = 'asset-persistence';
              if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'persistence' });
              const image = await options.loadCheckpoint!(checkpoint!.id) as GeneratedImage;
              const ids = options.persistGeneratedImages ? await options.persistGeneratedImages({ projectId: task.source!.id, images: [image] }, controller.signal) : [];
              if (!ids[0]) throw new Error('IMAGE_ASSET_PERSIST_FAILED');
              checkpoint = { ...checkpoint!, stage: 'imported', assetId: ids[0] };
              options.runtime.updateGenerationSlot(task.id, slotId, { checkpoint });
              await options.runtime.flush();
            }
            controller.signal.throwIfAborted();
            if (!currentAttempt() || !isTaskActive(task.id)) return undefined;
            if (options.persistProjectDesigns) {
              failureStage.value = 'design-persistence';
              await options.persistProjectDesigns({ projectId: task.source!.id, designs: [{
                id: checkpoint!.designId, projectId: task.source!.id, assetId: checkpoint!.assetId!, sourceTaskId: task.id,
                ...(task.agentTurn ? { sourceConversationTaskId: task.id } : task.parentConversationTaskId ? { sourceConversationTaskId: task.parentConversationTaskId } : {}),
                width: prepared.context.canvas.width, height: prepared.context.canvas.height,
                title: task.agentTurn ? `图片 ${(task.generationSlots?.findIndex((entry) => entry.id === slotId) ?? 0) + 1}` : `Design ${new Date().toLocaleString()}`,
                createdAt: task.createdAt ?? new Date().toISOString(),
              }] }, controller.signal);
            }
            return checkpoint!.assetId;
          });
          if (!assetId || !currentAttempt() || !isTaskActive(task.id)) return;
          const candidate: TaskCandidate = {
            id: `candidate-${task.id}-${slotId}`,
            baseRevisionId: task.baseRevisionId ?? null,
            assetIds: [assetId],
            sceneAssetId: assetId,
            ...(task.agentTurn ? { parentConversationTaskId: task.id } : task.parentConversationTaskId ? { parentConversationTaskId: task.parentConversationTaskId } : {}),
            ...(task.analysisThreadId ? { analysisThreadId: task.analysisThreadId } : {}),
            ...(task.designerVersionId ? { designerVersionId: task.designerVersionId } : {}),
            createdAt: new Date().toISOString(),
          };
          options.runtime.updateGenerationSlot(task.id, slotId, {
            state: 'completed',
            assetId,
            candidateId: candidate.id,
            cost,
            ...(review ? { review } : {}),
            ...(remoteRequestId ? { remoteRequestId } : {}),
          }, candidate);
        } catch (error) {
          if (!currentAttempt() || !isTaskActive(task.id)) return;
          const failure = providerFailure(error);
          const diagnostic = error && typeof error === 'object' && 'diagnostic' in error
            ? (error as { diagnostic?: unknown }).diagnostic
            : undefined;
          const classifiedErrorCode = classifyTaskErrorCode(error);
          const errorCode = isAmbiguousImageFailure(error) ? 'PROVIDER_RESULT_UNKNOWN' : classifiedErrorCode !== 'PROVIDER_REQUEST_FAILED'
            ? classifiedErrorCode
            : failureStage.value === 'asset-persistence'
              ? 'IMAGE_ASSET_PERSIST_FAILED'
              : failureStage.value === 'design-persistence'
                ? 'PROJECT_DESIGN_PERSIST_FAILED'
                : classifiedErrorCode;
          options.runtime.updateGenerationSlot(task.id, slotId, controller.signal.aborted
            ? { state: 'cancelled', errorCode: 'CANCELLED', providerFailure: { kind: 'cancelled' } }
            : { state: 'failed', errorCode, ...(failure ? { providerFailure: failure } : {}), ...(diagnostic ? { diagnostic: diagnostic as NonNullable<typeof slot.diagnostic> } : {}), ...(remoteRequestId ? { remoteRequestId } : {}) });
        } finally {
          controllersForTask.delete(slotId);
        }
      });
      await Promise.allSettled(requests);
      if (!currentAttempt() || !isTaskActive(task.id)) return;
      await options.runtime.settleGenerationBatch(task.id);
      if (task.agentTurn) {
        const settled = options.runtime.get(task.id);
        options.runtime.appendAgentEvent(task.id, { kind: settled?.state === 'completed' ? 'completed' : settled?.state === 'cancelled' ? 'cancelled' : 'failed' });
        await options.runtime.flush();
      }
    })().finally(async () => { if (currentAttempt()) await finishCancellation(task.id); if (generationControllers.get(task.id) === controllersForTask) generationControllers.delete(task.id); if (controllers.get(task.id) === planningController) controllers.delete(task.id); });
    pending.add(execution);
    void execution.then(() => pending.delete(execution), () => pending.delete(execution));
  };
  const preparingProjects = new Set<string>();
  const submitDrawingTurn = async (input: DrawingTurnInput, retryOf?: TaskRecord): Promise<TaskRecord> => {
    accepting();
    if (preparingProjects.has(input.projectId)) throw new Error('CONVERSATION_THREAD_BUSY');
    preparingProjects.add(input.projectId);
    const id = `agent-${crypto.randomUUID()}`;
    const controller = new AbortController();
    controllers.set(id, controller);
    const preparation = (async () => {
      try {
        const task = await prepareDrawingTurn(options, input, { id, signal: controller.signal, ...(retryOf ? { replay: true, parentTaskId: retryOf.conversationParentTaskId } : {}) });
        controller.signal.throwIfAborted();
        await options.runtime.flush();
        await executeDesignGeneration(task);
        return task;
      } catch (error) {
        if (controller.signal.aborted) { await finishCancellation(id); return options.runtime.get(id)!; }
        if (options.runtime.get(id)) await failTask(options.runtime, id, error);
        throw error;
      } finally { preparingProjects.delete(input.projectId); }
    })();
    pending.add(preparation);
    try { return await preparation; }
    finally { pending.delete(preparation); if (!options.runtime.get(id) || !['queued', 'running'].includes(options.runtime.get(id)!.state)) { if (controllers.get(id) === controller) controllers.delete(id); } }
  };
  const submitDesignGeneration = async (input: DesignGenerationInput): Promise<TaskRecord> => {
    accepting();
    if (!input.projectId.trim() || !input.conversationTaskId.trim() || !input.connectionId.trim()) throw new Error('DESIGN_GENERATION_BINDING_REQUIRED');
    const parent = options.runtime.get(input.conversationTaskId);
    if (!parent || parent.state !== 'completed' || parent.capability !== 'conversation' || parent.source?.kind !== 'project' || parent.source.id !== input.projectId) throw new Error('CONVERSATION_CONTEXT_REQUIRED');
    if (parent.analysisThreadId) {
      const latest = latestConversationTask(options.runtime.list().filter((candidate) => candidate.capability === 'conversation' && candidate.analysisThreadId === parent.analysisThreadId && candidate.source?.id === input.projectId && candidate.state === 'completed'));
      if (!latest || latest.id !== parent.id) throw new Error('CONVERSATION_CONTEXT_STALE');
    }
    if (!parent.designContext) throw new Error('DESIGN_CONTEXT_UNAVAILABLE');
    if (parent.designContext.libraryId !== input.libraryId) throw new Error('WORKSPACE_CONTEXT_MISMATCH');
    let visualContextPlan = parent.visualContextPlan ?? deriveConservativeVisualContextPlan({
      previous: undefined,
      initialAttachmentAssetIds: parent.designContext.attachmentAssetIds,
      currentAssetIds: parent.contextAssetIds ?? [],
      canvasAssetIds: parent.designContext.canvas.currentImageAssetIds,
    });
    if (visualContextPlan.clarificationRequired) throw new Error('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
    const preparationId = `input-${crypto.randomUUID()}`;
    const initial = options.runtime.start({ id: designTaskId(), requestId: requestId(), preparation: { kind: 'design-generation', inputId: preparationId, completed: false }, requestText: parent.requestText ?? 'Design generation', source: { kind: 'project', id: input.projectId }, capability: 'design-generation', providerId: input.connectionId, parentConversationTaskId: input.conversationTaskId, designContext: parent.designContext, createdAt: new Date().toISOString() });
    const controller = controllerFor(initial);
    const { signal } = controller;
    const preparation = (async () => {
      try {
        await options.saveCheckpoint!(preparationId, input);
        signal.throwIfAborted();
        const orderedItems = orderedVisualContextItems(visualContextPlan);
        const plannedAssets = await Promise.all(orderedItems.map((item) => loadVisualBlob(input.projectId, item, signal)));
        if (plannedAssets.some((asset) => !asset)) throw new Error('CONTEXT_ASSET_MISSING');
        const threadCandidates = parent.analysisThreadId
          ? options.runtime.list().filter((candidate) => candidate.capability === 'conversation' && candidate.analysisThreadId === parent.analysisThreadId && candidate.source?.id === input.projectId)
          : [parent];
        const threadAssetIds = orderedItems.map((item) => item.assetId);
        const threadUserMessage = threadCandidates
          .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '') || a.id.localeCompare(b.id))
          .map((candidate) => candidate.requestText?.trim())
          .filter((message): message is string => Boolean(message))
          .join('\n');
        const generationRatio = input.generationRatio ?? 'original';
        if (generationRatio === 'original' && !visualContextPlan.sizeReferenceAssetId && visualContextPlan.items.length > 1 && options.loadImageDimensions) {
          // Older analyses did not record which reference supplies the output dimensions.
          // Recover that decision from the conversation instead of treating the edit target as size evidence.
          const assetIds = [...new Set([
            ...parent.designContext!.attachmentAssetIds,
            ...threadCandidates.flatMap((candidate) => candidate.contextAssetIds ?? []),
            ...visualContextPlan.items.map((item) => item.assetId),
          ])].filter((id) => visualContextPlan.items.some((item) => item.assetId === id));
          const dimensions = await Promise.all(assetIds.map(async (assetId, index) => ({
            imageNumber: index + 1, assetId,
            roles: visualContextPlan.items.find((item) => item.assetId === assetId)!.roles,
            originalSize: await abortable(signal, () => options.loadImageDimensions!({ projectId: input.projectId, assetId }, signal)),
          })));
          const adapter = await resolveAdapter(parent.providerId ?? input.connectionId, signal);
          let sizeReferenceAssetId: unknown;
          try {
            const response = await adapter.chat({
              ...(parent.model ? { model: parent.model } : {}),
              messages: [
                { role: 'system', content: 'Recover the output size reference for this existing Formelier analysis. Return JSON only: {"sizeReferenceAssetId":"one supplied asset ID"}. Follow explicit user size instructions even if a different image is the edit target. Otherwise use the edit target for edits or layout/composition reference for new compositions. Subject/color sources do not define composition size. Return null for sizeReferenceAssetId if the conversation leaves the size reference ambiguous. Image numbers follow the supplied original attachment order.' },
                { role: 'user', content: JSON.stringify({ conversation: threadCandidates.map((candidate) => ({ message: candidate.requestText, attachmentAssetIds: candidate.contextAssetIds ?? [] })), analysis: parent.result?.text, images: dimensions }) },
              ],
            }, signal);
            const source = response.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, '$1');
            const parsed: unknown = JSON.parse(source);
            if (parsed && typeof parsed === 'object' && 'sizeReferenceAssetId' in parsed) sizeReferenceAssetId = parsed.sizeReferenceAssetId;
          } catch {
            signal.throwIfAborted();
            throw new Error('SIZE_REFERENCE_UNRESOLVED');
          }
          if (typeof sizeReferenceAssetId !== 'string' || !assetIds.includes(sizeReferenceAssetId)) throw new Error('SIZE_REFERENCE_UNRESOLVED');
          visualContextPlan = { ...visualContextPlan, sizeReferenceAssetId };
        }
        const generationSize = await resolveDesignSize(parent.designContext!, visualContextPlan, generationRatio, signal);
        const generationContext: DesignGenerationContext = {
          ...parent.designContext!,
          generationRatio,
          canvas: { ...parent.designContext!.canvas, ...generationSize },
          ...(threadUserMessage ? { userMessage: threadUserMessage } : {}),
          ...(parent.result?.text ? { assistantBrief: parent.result.text } : {}),
        };
        signal.throwIfAborted();
        const task = options.runtime.updatePreparation(initial.id, {
          preparation: { kind: 'design-generation', inputId: preparationId, completed: true },
          requestText: generationPrompt(generationContext, parent.result?.text),
          source: { kind: 'project', id: input.projectId },
          baseRevisionId: input.baseRevisionId ?? parent.baseRevisionId ?? null,
          generationSlots: createDesignGenerationSlots(input.count ?? 3),
          count: input.count ?? 3,
          ...(parent.designerVersionId ? { designerVersionId: parent.designerVersionId } : {}),
          ...(threadAssetIds.length ? { contextAssetIds: threadAssetIds } : {}),
          visualContextPlan: structuredClone(visualContextPlan),
          ...(parent.analysisThreadId ? { analysisThreadId: parent.analysisThreadId } : {}),
          ...(parent.contextVersion ? { contextVersion: parent.contextVersion } : {}),
          designContext: generationContext,
          parentConversationTaskId: input.conversationTaskId,
          ...(input.model?.trim() ? { model: input.model.trim() } : {}),
          providerId: input.connectionId,
          capability: 'design-generation',
        })!;
        await options.runtime.flush();
        await executeDesignGeneration(task);
        return task;
      } catch (error) {
        if (signal.aborted) { await finishCancellation(initial.id); return options.runtime.get(initial.id)!; }
        await failTask(options.runtime, initial.id, error);
        throw error;
      }
    })();
    pending.add(preparation);
    try { return await preparation; }
    finally { pending.delete(preparation); if (!isTaskActive(initial.id)) controllers.delete(initial.id); }
  };
  const retryDesignGenerationSlot = async (input: DesignGenerationSlotRetryInput): Promise<TaskRecord> => {
    accepting();
    const task = options.runtime.get(input.taskId);
    if (!task || task.capability !== 'design-generation' || !task.generationSlots || task.source?.kind !== 'project') throw new Error('DESIGN_GENERATION_TASK_REQUIRED');
    if (task.designContext?.libraryId !== input.libraryId) throw new Error('WORKSPACE_CONTEXT_MISMATCH');
    const slot = task.generationSlots.find((candidate) => candidate.id === input.slotId);
    if (!slot) throw new Error('GENERATION_SLOT_NOT_FOUND');
    const retryPlan = task.visualContextPlan ?? deriveConservativeVisualContextPlan({
      previous: undefined,
      initialAttachmentAssetIds: task.designContext?.attachmentAssetIds ?? [],
      currentAssetIds: task.contextAssetIds ?? [],
      canvasAssetIds: task.designContext?.canvas.currentImageAssetIds ?? [],
    });
    if (retryPlan.clarificationRequired && !task.agentTurn) throw new Error('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
    const retried = options.runtime.retryGenerationSlot(task.id, input.slotId);
    if (!retried) throw new Error('GENERATION_SLOT_NOT_FOUND');
    if (task.agentTurn) options.runtime.appendAgentEvent(task.id, { kind: 'retry' });
    await executeDesignGeneration(retried, [input.slotId]);
    return retried;
  };
  const submitPortfolioAnalysis = async (input: PortfolioAnalysisInput): Promise<TaskRecord> => {
    accepting();
    if (input.source.kind !== 'designer-draft' || !input.source.id.trim() || !input.connectionId.trim() || input.sources.length === 0 || input.rightsConfirmed !== true) throw new Error('PORTFOLIO_TASK_BINDING_REQUIRED');
    const task = options.runtime.start({
      id: taskId(),
      requestId: requestId(),
      requestText: `Portfolio analysis: ${input.sources.map((source) => source.id).join(', ')}`,
      source: { kind: 'designer-draft', id: input.source.id.trim() },
      providerId: input.connectionId.trim(),
      capability: 'vision-analysis',
      portfolio: {
        sourceIds: input.sources.map((source) => source.id),
        rightsConfirmed: true,
      },
      createdAt: new Date().toISOString(),
    });
    await executePortfolioTask(task, input);
    return task;
  };
  const submitImageGeneration = async (input: ImageGenerationInput): Promise<TaskRecord> => {
    accepting();
    const task = createImageTask(input, 'image-generation');
    await options.runtime.flush();
    await executeImageTask(task, input, 'generate');
    return task;
  };
  const submitDesignerArtworkGeneration = async (input: DesignerArtworkGenerationInput): Promise<TaskRecord> => {
    accepting();
    if (input.source.kind !== 'designer-draft') throw new Error('DESIGNER_ARTWORK_BINDING_REQUIRED');
    const task = createImageTask(input, 'image-generation');
    await options.runtime.flush();
    await executeImageTask(task, input, 'generate');
    return task;
  };
  const submitImageEdit = async (input: ImageEditSubmissionInput): Promise<TaskRecord> => {
    accepting();
    const task = createImageTask(input, input.tool === 'resize' && !input.connectionId.trim() ? 'local-transform' : 'image-editing');
    await options.runtime.flush();
    await executeImageTask(task, input, 'edit');
    return options.runtime.get(task.id) ?? task;
  };
  const detectWatermarks = async (input: WatermarkDetectionInput): Promise<NormalizedWatermarkRegion[]> => {
    accepting();
    if (!input.projectId.trim() || !input.sourceAssetId.trim() || !input.connectionId.trim()) throw new Error('WATERMARK_DETECTION_BINDING_REQUIRED');
    const id = input.requestId ?? taskId();
    if (options.runtime.get(id)) throw new Error('TASK_ALREADY_EXISTS');
    const task = options.runtime.start({ id, requestId: id, requestText: '识别水印区域', source: { kind: 'project', id: input.projectId }, capability: 'vision-analysis', providerId: input.connectionId, sourceAssetId: input.sourceAssetId, createdAt: new Date().toISOString() });
    const controller = controllerFor(task);
    const { signal } = controller;
    const execution = (async () => {
      try {
        const image = await abortable(signal, async () => options.loadSourceImage?.({ projectId: input.projectId, assetId: input.sourceAssetId! }, signal));
        if (!image) throw new Error('SOURCE_ASSET_MISSING');
        const adapter = await resolveAdapter(input.connectionId, signal);
        if (!adapter.analyzeVision) throw new Error('VISION_CAPABILITY_UNAVAILABLE');
        const prepared = options.prepareVisionImage ? await options.prepareVisionImage(image, signal) : image;
        const bytes = new Uint8Array(await abortable(signal, () => prepared.arrayBuffer()));
        const response = await adapter.analyzeVision({ prompt: watermarkDetectionPrompt, images: [{ base64: Buffer.from(bytes).toString('base64'), mimeType: prepared.type || 'image/png' }], ...(input.model?.trim() ? { model: input.model.trim() } : {}) }, signal);
        signal.throwIfAborted();
        const regions = parseWatermarkDetectionResponse(response.text);
        await options.runtime.complete(id, { text: JSON.stringify({ regions }) });
        return regions;
      } catch (error) {
        if (signal.aborted) await finishCancellation(id);
        else await failTask(options.runtime, id, error);
        throw error;
      } finally { controllers.delete(id); }
    })();
    pending.add(execution);
    void execution.then(() => pending.delete(execution), () => pending.delete(execution));
    return execution;
  };
  const testConversation = async (input: ConversationTestInput): Promise<ConversationTestResult> => {
    if (!input.connectionId.trim()) throw new Error('CONVERSATION_TEST_BINDING_REQUIRED');
    const adapter = await resolveAdapter(input.connectionId);
    const request = {
      messages: [{ role: 'user' as const, content: 'Reply with OK.' }],
      ...(input.model?.trim() ? { model: input.model.trim() } : {}),
    };
    const response = await runConnectionTest(input.timeoutMs, (signal) => signal
      ? adapter.chat(request, signal)
      : adapter.chat(request));
    if (!response.text.trim()) throw new Error('CONVERSATION_TEST_RESULT_EMPTY');
    return { cost: response.cost };
  };
  const testImageGeneration = async (input: ImageGenerationTestInput): Promise<ImageGenerationTestResult> => {
    if (!input.connectionId.trim() || !input.prompt.trim()) throw new Error('IMAGE_TEST_BINDING_REQUIRED');
    const adapter = await resolveAdapter(input.connectionId);
    if (!adapter.generateImage) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
    const request = {
      prompt: input.prompt.trim(),
      ...(input.model?.trim() ? { model: input.model.trim() } : {}),
      ...(input.size?.trim() ? { size: input.size.trim() } : {}),
      count: 1,
    };
    const response = await runConnectionTest(input.timeoutMs, (signal) => signal
      ? adapter.generateImage!(request, signal)
      : adapter.generateImage!(request));
    const image = response.images[0];
    if (!image) throw new Error('IMAGE_RESULT_EMPTY');
    return { image, cost: response.cost };
  };
  const retry = async (taskId: string): Promise<TaskRecord | undefined> => {
    accepting();
    const previous = options.runtime.get(taskId);
    if (!previous?.requestText || !previous.source?.id) return undefined;
    if (!['failed', 'cancelled', 'unknown'].includes(previous.state)) throw new Error('TASK_NOT_RETRYABLE');
    if (previous.preparation && !previous.preparation.completed) {
      const input = await options.loadCheckpoint!(previous.preparation.inputId);
      if (previous.preparation.kind === 'drawing') return submitDrawingTurn(input as DrawingTurnInput, previous);
      if (previous.preparation.kind === 'conversation') return submitConversation(input as ConversationInput);
      return submitDesignGeneration(input as DesignGenerationInput);
    }
    if (previous.capability === 'image-editing' || previous.capability === 'local-transform') {
      if (previous.capability === 'image-editing' && !previous.providerId) return undefined;
      if (previous.source.kind !== 'project' || !previous.sourceAssetId || !options.loadSourceImage) return undefined;
      if (previous.hasMask && previous.tool !== 'expand' && (!previous.maskAssetId || !options.loadMaskImage)) return undefined;
      const retried = await recovery.retryExplicitly(taskId);
      if (!retried) return undefined;
      const running = options.runtime.run(retried.id);
      if (!running) return undefined;
      const retryInput: ImageEditSubmissionInput = {
        projectId: previous.source.id,
        baseRevisionId: previous.baseRevisionId ?? null,
        ...(previous.designerVersionId ? { designerVersionId: previous.designerVersionId } : {}),
        connectionId: previous.providerId ?? '',
        prompt: previous.requestText,
        sourceAssetId: previous.sourceAssetId,
        ...(previous.contextAssetIds?.length ? { referenceAssetIds: [...previous.contextAssetIds] } : {}),
        ...(previous.sourceDesignId ? { sourceDesignId: previous.sourceDesignId } : {}),
        ...(previous.maskAssetId ? { maskAssetId: previous.maskAssetId } : {}),
        ...(previous.model ? { model: previous.model } : {}),
        ...(previous.size ? { size: previous.size } : {}),
        ...(previous.tool ? { tool: previous.tool } : {}),
        ...(previous.toolParams ? { toolParams: { ...previous.toolParams } } : {}),
        ...(previous.projectDesignOutput ? {
          projectDesign: {
            sourceTaskId: previous.id,
            ...previous.projectDesignOutput,
          },
        } : {}),
        ...(previous.region ? { region: { ...previous.region } } : {}),
      };
      await executeImageTask(running, retryInput, 'edit');
      return running;
    }
    if (previous.capability === 'image-generation') {
      if (!previous.providerId) return undefined;
      if (previous.source.kind !== 'project' && previous.source.kind !== 'designer-draft') return undefined;
      const retried = await recovery.retryExplicitly(taskId);
      if (!retried) return undefined;
      const running = options.runtime.run(retried.id);
      if (!running) return undefined;
      const input: ImageGenerationInput | DesignerArtworkGenerationInput = previous.source.kind === 'designer-draft'
        ? {
          source: { kind: 'designer-draft', id: previous.source.id },
          connectionId: previous.providerId,
          prompt: previous.requestText,
          ...(previous.model ? { model: previous.model } : {}),
          ...(previous.size ? { size: previous.size } : {}),
          ...(previous.count === undefined ? {} : { count: previous.count }),
        }
        : {
          projectId: previous.source.id,
          baseRevisionId: previous.baseRevisionId ?? null,
          ...(previous.contextAssetIds?.length ? { referenceAssetIds: [...previous.contextAssetIds] } : {}),
          ...(previous.designerVersionId ? { designerVersionId: previous.designerVersionId } : {}),
          connectionId: previous.providerId,
          prompt: previous.requestText,
          ...(previous.model ? { model: previous.model } : {}),
          ...(previous.size ? { size: previous.size } : {}),
          ...(previous.count === undefined ? {} : { count: previous.count }),
        };
      await executeImageTask(running, input, 'generate');
      return running;
    }
    if (previous.agentTurn && previous.capability === 'design-generation' && !previous.generationSlots?.length) {
      const retried = await recovery.retryExplicitly(taskId);
      if (!retried) return undefined;
      const running = options.runtime.run(retried.id);
      if (!running) return undefined;
      options.runtime.appendAgentEvent(running.id, { kind: 'retry' });
      await executeDesignGeneration(running);
      return running;
    }
    if (previous.capability === 'design-generation') {
      if (!previous.parentConversationTaskId || previous.source.kind !== 'project') return undefined;
      if (previous.generationSlots?.length) return undefined;
      const retried = await recovery.retryExplicitly(taskId);
      if (!retried) return undefined;
      const running = options.runtime.run(retried.id);
      if (!running) return undefined;
      await executeDesignGeneration(running);
      return running;
    }
    if (previous.capability !== 'conversation' || !previous.providerId) return undefined;
    const retried = await recovery.retryExplicitly(taskId);
    if (!retried) return undefined;
    const running = options.runtime.run(retried.id);
    if (!running) return undefined;
    await executeTask(running, {
      libraryId: previous.designContext?.libraryId ?? '',
      source: previous.source,
      ...(previous.baseRevisionId === undefined ? {} : { baseRevisionId: previous.baseRevisionId }),
      ...(previous.designerVersionId ? { designerVersionId: previous.designerVersionId } : {}),
      connectionId: previous.providerId,
      ...(previous.model ? { model: previous.model } : {}),
      message: previous.requestText,
      ...(previous.analysisThreadId ? { analysisThreadId: previous.analysisThreadId } : {}),
      ...(previous.conversationParentTaskId ? { conversationParentTaskId: previous.conversationParentTaskId } : {}),
    });
    return running;
  };
  const cancel = (taskIdValue: string): TaskRecord | undefined => {
    const current = options.runtime.get(taskIdValue);
    if (!current || !['queued', 'running'].includes(current.state)) return undefined;
    const cancelled = options.runtime.cancel(taskIdValue);
    runtimeAdapter.abort(taskIdValue);
    if (!controllers.has(taskIdValue) && !generationControllers.has(taskIdValue)) void finishCancellation(taskIdValue);
    return cancelled;
  };
  const flush = async (): Promise<void> => {
    while (pending.size) await Promise.allSettled([...pending]);
    await options.runtime.flush();
  };
  const getTask = (taskIdValue: string): TaskRecord | undefined => options.runtime.get(taskIdValue);
  const listTasks = (): TaskRecord[] => options.runtime.list();
  const repairTasks: AgentTaskService['repairTasks'] = async (taskIds, healthOptions, action = 'mark-unknown') => {
    const initialFindings = inspectTaskHealth(options.runtime.list(), healthOptions);
    const requestedIds = taskIds === undefined ? undefined : [...new Set(taskIds)];
    const eligibleFindings = requestedIds?.flatMap((id) => {
      const finding = initialFindings.find((candidate) => candidate.taskId === id);
      if (!finding || (action === 'mark-unknown' ? !finding.repairable : !finding.deletable)) return [];
      return [finding];
    }) ?? [];
    for (const finding of eligibleFindings) runtimeAdapter.abort(finding.taskId);
    const repairResult = await recovery.repairAbnormal(eligibleFindings.map((finding) => finding.taskId), healthOptions, action);
    return {
      findings: inspectTaskHealth(options.runtime.list(), healthOptions),
      ...repairResult,
      skippedTaskIds: [...new Set([...(requestedIds?.filter((id) => !eligibleFindings.some((finding) => finding.taskId === id)) ?? []), ...repairResult.skippedTaskIds])],
    };
  };
  const shutdown = async (): Promise<void> => { closing = true; for (const task of options.runtime.list()) cancel(task.id); await flush(); };
  return { shutdown, hasActiveWork: () => pending.size > 0, getTask, listTasks, repairTasks, submitDrawingTurn, submitConversation, submitDesignGeneration, retryDesignGenerationSlot, submitPortfolioAnalysis, submitImageGeneration, submitDesignerArtworkGeneration, submitImageEdit, detectWatermarks, testConversation, testImageGeneration, retry, cancel, flush };
};
