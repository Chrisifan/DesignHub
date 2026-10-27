import type { ChatRequest, ChatResponse, GeneratedImage, ImageResponse, VisionRequest } from '../providers/adapter';
import {
  createDesignGenerationSlots,
  designGenerationSlotIds,
  type DesignGenerationSlotId,
  type TaskCandidate,
  type TaskRecord,
} from '../tasks/state';
import type { TaskSource } from '../tasks/state';
import type { TaskRuntime } from '../tasks/runtime';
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
import { classifyTaskErrorCode, failTask, providerFailure } from './task-policy';
import { createImageTaskRecord } from './task-record-factory';
import { createTaskRecovery } from './task-recovery';
import { createTaskRuntimeAdapter } from './task-runtime-adapter';
import { resizeScene } from '../image-tools/local-transform';

export type ConversationInput = {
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
  projectId: string;
  baseRevisionId?: string | null;
  designerVersionId?: string;
  connectionId: string;
  prompt: string;
  image: Blob;
  referenceImages?: Blob[];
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

export type WatermarkDetectionInput = { projectId: string; sourceAssetId: string; connectionId: string; model?: string };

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
  chat: (request: ChatRequest, signal?: AbortSignal) => Promise<ChatResponse>;
  streamChat?: (request: ChatRequest, signal?: AbortSignal) => AsyncIterable<{ text: string; finishReason?: string | null }>;
  analyzeVision?: (request: VisionRequest, signal?: AbortSignal) => Promise<ChatResponse>;
  generateImage?: (request: { prompt: string; model?: string; size?: string; count?: number; referenceImages?: Blob[] }, signal?: AbortSignal) => Promise<ImageResponse>;
  editImage?: (request: { prompt: string; image: Blob; referenceImages?: Blob[]; mask?: Blob; model?: string; size?: string; tool?: ImageTool; toolParams?: ToolParams; region?: Region; requiresTransparency?: boolean; width?: number; height?: number; bytes?: number }, signal?: AbortSignal) => Promise<ImageResponse>;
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
  resolveAdapter: (connectionId: string) => Promise<ConversationAdapter>;
  imageRetryDelayMs?: number;
  persistGeneratedImages?: (input: { projectId: string; images: GeneratedImage[] }) => Promise<string[]>;
  persistProjectDesigns?: (input: { projectId: string; designs: ProjectDesign[] }) => Promise<void>;
  persistDesignerArtwork?: (input: { designerDraftId: string; images: GeneratedImage[] }) => Promise<string[]>;
  loadSourceImage?: (input: { projectId: string; assetId: string }) => Promise<Blob | null>;
  loadMaskImage?: (input: { projectId: string; assetId: string }) => Promise<Blob | null>;
  executeLocalImageTool?: LocalImageToolExecutor;
  prepareImageEdit?: (input: ImageEditInput) => Promise<ImageEditInput>;
  normalizeImageResult?: (input: ImageEditInput | ImageGenerationInput | DesignerArtworkGenerationInput, images: readonly GeneratedImage[]) => Promise<GeneratedImage[]>;
  normalizeDesignGenerationResult?: (size: { width: number; height: number }, image: GeneratedImage) => Promise<GeneratedImage>;
  validateImageResult?: (input: ImageEditInput | ImageGenerationInput | DesignerArtworkGenerationInput, images: readonly GeneratedImage[], signal?: AbortSignal) => Promise<void>;
  resolveDesignContext?: (input: { input: ConversationInput; attachmentAssetIds: string[] }) => Promise<DesignGenerationContext>;
  persistConversationAttachments?: (input: { projectId: string; attachments: ConversationImageAttachment[] }) => Promise<string[]>;
  loadContextImage?: (input: { projectId: string; assetId: string }) => Promise<ConversationImageAttachment | null>;
  loadImageDimensions?: (input: { projectId: string; assetId: string }) => Promise<{ width: number; height: number } | null>;
};

const waitForImageRetry = async (delayMs: number, signal: AbortSignal): Promise<void> => {
  if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
  if (delayMs <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('cancelled'), { name: 'AbortError' }));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};

const requestWithGatewayTimeoutRetry = async <T>(request: () => Promise<T>, signal: AbortSignal, delayMs: number): Promise<T> => {
  try {
    return await request();
  } catch (error) {
    const failure = providerFailure(error);
    if (failure?.kind !== 'http' || failure.status !== 524 || signal.aborted) throw error;
    await waitForImageRetry(delayMs, signal);
    return request();
  }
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
  'Generate a polished design draft for the current DesignHub canvas.',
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
  const controllers = new Map<string, AbortController>();
  const generationControllers = new Map<string, Map<DesignGenerationSlotId, AbortController>>();
  const pending = new Set<Promise<unknown>>();
  const runtimeAdapter = createTaskRuntimeAdapter({ runtime: options.runtime, controllers, generationControllers });
  const recovery = createTaskRecovery({ runtime: options.runtime });
  const isTaskActive = (id: string): boolean => {
    const state = options.runtime.get(id)?.state;
    return state === 'queued' || state === 'running';
  };
  const resolveDesignSize = async (
    context: DesignGenerationContext,
    plan: VisualContextPlan,
    ratio: ProjectGenerationRatio,
  ): Promise<{ width: number; height: number }> => {
    if (ratio !== 'original' || !options.loadImageDimensions) return resolveGenerationRatioSize(ratio, context.canvas);
    const layoutItems = plan.items.filter((item) => item.roles.some((role) => role === 'visual-reference' || role === 'visual-anchor'));
    const sourceId = plan.sizeReferenceAssetId
      ?? plan.items.find((item) => item.roles.includes('edit-target'))?.assetId
      ?? context.attachmentAssetIds.find((id) => layoutItems.some((item) => item.assetId === id))
      ?? layoutItems[0]?.assetId
      ?? plan.items[0]?.assetId;
    if (!sourceId) return { width: context.canvas.width, height: context.canvas.height };
    const dimensions = await options.loadImageDimensions({ projectId: context.projectId, assetId: sourceId });
    if (!dimensions) throw new Error('CONTEXT_ASSET_MISSING');
    if (!Number.isInteger(dimensions.width) || dimensions.width <= 0 || !Number.isInteger(dimensions.height) || dimensions.height <= 0) throw new Error('RESULT_DIMENSIONS_INVALID');
    return dimensions;
  };
  const loadVisualBlob = async (projectId: string, item: VisualContextItem): Promise<Blob | null> => {
    const attachment = await options.loadContextImage?.({ projectId, assetId: item.assetId });
    if (attachment) {
      return new Blob([new Uint8Array(attachment.bytes).buffer as ArrayBuffer], { type: attachment.mimeType });
    }
    if (item.roles.includes('edit-target') && options.loadSourceImage) {
      return options.loadSourceImage({ projectId, assetId: item.assetId });
    }
    return null;
  };
  const executeTask = async (task: TaskRecord, input: ConversationInput): Promise<void> => {
    const controller = new AbortController();
    controllers.set(task.id, controller);
    const execution = (async (): Promise<void> => {
      try {
        const adapter = await options.resolveAdapter(input.connectionId);
        const loadAssets = async (assetIds: readonly string[]): Promise<Array<{ assetId: string; attachment: ConversationImageAttachment }>> => {
          if (assetIds.length === 0 || task.source?.kind !== 'project' || !options.loadContextImage) return [];
          const loaded = await Promise.all(assetIds.map(async (assetId) => ({
            assetId,
            attachment: await options.loadContextImage!({ projectId: task.source!.id, assetId }),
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
          ? await Promise.all(knownAssetIds.map(async (assetId) => ({ assetId, size: await options.loadImageDimensions!({ projectId: task.source!.id, assetId }) })))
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
          const size = await resolveDesignSize(task.designContext, visualContextPlan, task.designContext.generationRatio ?? 'original');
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
        controllers.delete(task.id);
      }
    })();
    pending.add(execution);
    void execution.finally(() => pending.delete(execution));
  };
  const executePortfolioTask = async (task: TaskRecord, input: PortfolioAnalysisInput): Promise<void> => {
    const controller = new AbortController();
    controllers.set(task.id, controller);
    const execution = (async (): Promise<void> => {
      try {
        const adapter = await options.resolveAdapter(input.connectionId);
        const analysis = await analyzePortfolio({
          designerDraftId: input.source.id,
          connectionId: input.connectionId,
          sources: input.sources,
          adapter: adapter.analyzeVision ? { analyzeVision: adapter.analyzeVision } : undefined,
          signal: controller.signal,
        });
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
        controllers.delete(task.id);
      }
    })();
    pending.add(execution);
    void execution.finally(() => pending.delete(execution));
  };
  const createImageTask = (input: ImageGenerationInput | ImageEditInput | DesignerArtworkGenerationInput, capability: 'image-generation' | 'image-editing' | 'local-transform'): TaskRecord => {
    const source = 'source' in input ? input.source : { kind: 'project' as const, id: input.projectId };
    const sourceDesignId = 'sourceDesignId' in input && input.sourceDesignId
      ? input.sourceDesignId
      : 'targetLayerId' in input ? input.targetLayerId : undefined;
    const task = createImageTaskRecord({
      id: taskId(),
      requestId: requestId(),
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
      ...(sourceDesignId ? { sourceDesignId } : {}),
      ...('maskAssetId' in input ? { maskAssetId: input.maskAssetId } : {}),
      ...(capability === 'image-editing' ? {
        hasMask: 'mask' in input ? Boolean(input.mask) || Boolean(input.maskAssetId) : Boolean('maskAssetId' in input && input.maskAssetId),
      } : {}),
      capability,
    });
    return options.runtime.start(task);
  };
  const executeImageTask = async (task: TaskRecord, input: ImageGenerationInput | ImageEditInput | DesignerArtworkGenerationInput, operation: 'generate' | 'edit'): Promise<void> => {
    const controller = new AbortController();
    controllers.set(task.id, controller);
    const execution = (async (): Promise<void> => {
      try {
        const adapter = task.capability === 'local-transform' ? undefined : await options.resolveAdapter(input.connectionId);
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
        const response = task.capability === 'local-transform'
          ? (options.executeLocalImageTool ? await options.executeLocalImageTool(input as ImageEditInput, controller.signal) : undefined)
          : operation === 'generate'
          ? (adapter?.generateImage ? await adapter.generateImage({ prompt: input.prompt.trim(), ...('model' in input && input.model ? { model: input.model } : {}), ...('size' in input && input.size ? { size: input.size } : {}), ...('count' in input && input.count === undefined ? {} : 'count' in input ? { count: input.count } : {}) }, controller.signal) : undefined)
          : (adapter?.editImage ? await adapter.editImage({
            prompt: input.prompt.trim(),
            image: (input as ImageEditInput).image,
            ...('referenceImages' in input && input.referenceImages?.length ? { referenceImages: [...input.referenceImages] } : {}),
            ...('mask' in input && input.mask ? { mask: input.mask } : {}),
            ...('model' in input && input.model ? { model: input.model } : {}),
            ...('size' in input && input.size ? { size: input.size } : {}),
            ...('tool' in input && input.tool ? { tool: input.tool } : {}),
            ...('toolParams' in input && input.toolParams ? { toolParams: { ...input.toolParams } } : {}),
            ...('region' in input && input.region ? { region: input.region } : {}),
            ...('tool' in input && input.tool === 'remove-background' ? { requiresTransparency: true } : {}),
            ...('tool' in input && input.toolParams?.width ? { width: Number(input.toolParams.width) } : {}),
            ...('tool' in input && input.toolParams?.height ? { height: Number(input.toolParams.height) } : {}),
            bytes: (input as ImageEditInput).image.size,
          }, controller.signal) : undefined);
        if (!response) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
        if (!isTaskActive(task.id)) return;
        if (task.capability !== 'local-transform' && (response.remoteRequestId || response.supportsRemoteCancellation !== undefined || response.supportsStatusQuery !== undefined)) {
          options.runtime.updateRemoteMetadata(task.id, {
            ...(response.remoteRequestId ? { remoteRequestId: response.remoteRequestId } : {}),
            ...(response.supportsRemoteCancellation !== undefined ? { remoteSupportsCancellation: response.supportsRemoteCancellation } : {}),
            ...(response.supportsStatusQuery !== undefined ? { remoteSupportsStatusQuery: response.supportsStatusQuery } : {}),
          });
        }
        if (response.images.length === 0) throw new Error('IMAGE_RESULT_EMPTY');
        const normalizedImages = options.normalizeImageResult
          ? await options.normalizeImageResult(input, response.images)
          : response.images;
        if (normalizedImages.length === 0) throw new Error('IMAGE_RESULT_EMPTY');
        if (options.validateImageResult) await options.validateImageResult(input, normalizedImages, controller.signal);
        controller.signal.throwIfAborted();
        const projectDesign = operation === 'edit' && 'projectDesign' in input ? input.projectDesign : undefined;
        if (!isTaskActive(task.id)) return;
        const projectId = 'projectId' in input ? input.projectId : undefined;
        const outputImages = projectDesign ? normalizedImages.slice(0, 1) : normalizedImages;
        const assetIds = task.source?.kind === 'designer-draft'
          ? (options.persistDesignerArtwork
            ? await options.persistDesignerArtwork({ designerDraftId: task.source.id, images: outputImages })
            : (() => { throw new Error('DESIGNER_ARTWORK_PERSISTENCE_UNAVAILABLE'); })())
          : (options.persistGeneratedImages && 'projectId' in input
            ? await options.persistGeneratedImages({ projectId: input.projectId, images: outputImages })
            : []);
        if (!isTaskActive(task.id)) return;
        if (projectDesign) {
          if (!options.persistProjectDesigns || !projectId) throw new Error('PROJECT_DESIGN_PERSISTENCE_UNAVAILABLE');
          await options.persistProjectDesigns({
            projectId,
            designs: assetIds.map((assetId) => ({
              id: `design-${crypto.randomUUID()}`,
              projectId,
              assetId,
              sourceTaskId: task.id,
              ...(projectDesign.sourceConversationTaskId ? { sourceConversationTaskId: projectDesign.sourceConversationTaskId } : {}),
              width: projectDesign.width,
              height: projectDesign.height,
              title: projectDesign.title,
              createdAt: new Date().toISOString(),
            })),
          });
        }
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
        else await failTask(options.runtime, task.id, error);
      } finally { controllers.delete(task.id); }
    })();
    pending.add(execution);
    void execution.finally(() => pending.delete(execution));
  };
  const submitConversation = async (input: ConversationInput): Promise<TaskRecord> => {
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
    const attachmentAssetIds = source.kind === 'project' && options.persistConversationAttachments && input.attachments?.length
      ? await options.persistConversationAttachments({ projectId: source.id, attachments: input.attachments })
      : [];
    const referencedAssetIds = [...new Set(input.referencedAssetIds ?? [])];
    if (referencedAssetIds.length && options.loadContextImage) {
      const referenced = await Promise.all(referencedAssetIds.map((assetId) => options.loadContextImage!({ projectId: source.id, assetId })));
      if (referenced.some((asset) => !asset)) throw new Error('CONTEXT_ASSET_MISSING');
    }
    const designContext = parent?.designContext
      ? structuredClone(parent.designContext)
      : source.kind === 'project' && options.resolveDesignContext
        ? await options.resolveDesignContext({ input, attachmentAssetIds })
        : undefined;
    const explicitAssetIds = [...new Set([...attachmentAssetIds, ...referencedAssetIds])];
    const inheritedGeneratedAssetIds = parent && explicitAssetIds.length === 0
      ? latestGeneratedAssetIds(options.runtime.list(), input, analysisThreadId)
      : [];
    const contextAssetIds = [...new Set([...explicitAssetIds, ...inheritedGeneratedAssetIds])];
    const task = options.runtime.start({
      id: taskId(),
      requestId: requestId(),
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
      createdAt: new Date().toISOString(),
    });
    await options.runtime.flush();
    await executeTask(task, input);
    return task;
  };
  const prepareDesignGeneration = async (task: TaskRecord) => {
    const context = task.designContext;
    if (!context || task.source?.kind !== 'project' || !task.providerId) throw new Error('DESIGN_CONTEXT_UNAVAILABLE');
    const adapter = await options.resolveAdapter(task.providerId);
    const plan = task.visualContextPlan ?? deriveConservativeVisualContextPlan({
      previous: undefined,
      initialAttachmentAssetIds: context.attachmentAssetIds,
      currentAssetIds: task.contextAssetIds ?? [],
      canvasAssetIds: context.canvas.currentImageAssetIds,
    });
    if (plan.clarificationRequired) throw new Error('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
    const items = orderedVisualContextItems(plan);
    const loaded = await Promise.all(items.map(async (item) => ({
      item,
      image: await loadVisualBlob(task.source!.id, item),
    })));
    if (loaded.some(({ image }) => !image)) throw new Error('CONTEXT_ASSET_MISSING');
    const visualInputs = loaded as Array<{ item: VisualContextItem; image: Blob }>;
    const editTarget = visualInputs.find(({ item }) => item.roles.includes('edit-target'));
    return {
      context,
      adapter,
      editTarget,
      referenceImages: visualInputs.filter((entry) => entry !== editTarget).map(({ image }) => image),
      generationReferenceImages: visualInputs.map(({ image }) => image),
      visualManifest: buildGenerationVisualManifest(items),
    };
  };
  const executeDesignGeneration = async (task: TaskRecord, onlySlots?: readonly DesignGenerationSlotId[]): Promise<void> => {
    const execution = (async (): Promise<void> => {
      if (!isTaskActive(task.id)) return;
      const slotIds = onlySlots ?? task.generationSlots?.map((slot) => slot.id) ?? designGenerationSlotIds;
      let prepared: Awaited<ReturnType<typeof prepareDesignGeneration>>;
      try {
        prepared = await prepareDesignGeneration(task);
      } catch (error) {
        if (!options.runtime.get(task.id)) return;
        const failure = providerFailure(error);
        for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, {
          state: 'failed',
          errorCode: classifyTaskErrorCode(error),
          ...(failure ? { providerFailure: failure } : {}),
        });
        await options.runtime.settleGenerationBatch(task.id);
        return;
      }
      if (!isTaskActive(task.id)) return;
      if (options.runtime.get(task.id)?.cancelRequested) {
        for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, {
          state: 'cancelled',
          errorCode: 'CANCELLED',
          providerFailure: { kind: 'cancelled' },
        });
        await options.runtime.settleGenerationBatch(task.id);
        return;
      }
      const controllersForTask = new Map<DesignGenerationSlotId, AbortController>();
      generationControllers.set(task.id, controllersForTask);
      for (const slotId of slotIds) options.runtime.updateGenerationSlot(task.id, slotId, { state: 'running' });
      const requests = slotIds.map(async (slotId) => {
        if (!isTaskActive(task.id)) return;
        const slot = options.runtime.get(task.id)?.generationSlots?.find((candidate) => candidate.id === slotId);
        if (!slot) throw new Error('GENERATION_SLOT_NOT_FOUND');
        const controller = new AbortController();
        controllersForTask.set(slotId, controller);
        let failureStage: 'provider' | 'asset-persistence' | 'design-persistence' = 'provider';
        let remoteRequestId: string | undefined;
        try {
          const prompt = `${task.requestText ?? generationPrompt(prepared.context, prepared.context.assistantBrief)}\n\n${prepared.visualManifest}\n\nCandidate direction\n${slot.direction}`;
          const size = `${prepared.context.canvas.width}x${prepared.context.canvas.height}`;
          const response = await requestWithGatewayTimeoutRetry(async () => prepared.editTarget && prepared.adapter.editImage
            ? prepared.adapter.editImage({ prompt, image: prepared.editTarget.image, ...(task.model ? { model: task.model } : {}), ...(prepared.referenceImages.length ? { referenceImages: prepared.referenceImages } : {}), size }, controller.signal)
            : prepared.adapter.generateImage
              ? prepared.adapter.generateImage({ prompt, ...(task.model ? { model: task.model } : {}), ...(prepared.generationReferenceImages.length ? { referenceImages: prepared.generationReferenceImages } : {}), size, count: 1 }, controller.signal)
              : undefined, controller.signal, options.imageRetryDelayMs ?? 2_000);
          remoteRequestId = response?.remoteRequestId;
          if (!isTaskActive(task.id)) return;
          const image = response?.images[0];
          if (!response) throw new Error('IMAGE_CAPABILITY_UNAVAILABLE');
          if (!image) throw new Error('IMAGE_RESULT_EMPTY');
          const normalizedImage = options.normalizeDesignGenerationResult
            ? await options.normalizeDesignGenerationResult(prepared.context.canvas, image)
            : image;
          controller.signal.throwIfAborted();
          if (!isTaskActive(task.id)) return;
          failureStage = 'asset-persistence';
          const assetIds = options.persistGeneratedImages
            ? await options.persistGeneratedImages({ projectId: task.source!.id, images: [normalizedImage] })
            : [];
          const assetId = assetIds[0];
          if (!assetId) throw new Error('IMAGE_ASSET_PERSIST_FAILED');
          if (!isTaskActive(task.id)) return;
          if (options.persistProjectDesigns) {
            failureStage = 'design-persistence';
            await options.persistProjectDesigns({
              projectId: task.source!.id,
              designs: [{
                id: `design-${crypto.randomUUID()}`,
                projectId: task.source!.id,
                assetId,
                sourceTaskId: task.id,
                ...(task.parentConversationTaskId ? { sourceConversationTaskId: task.parentConversationTaskId } : {}),
                width: prepared.context.canvas.width,
                height: prepared.context.canvas.height,
                title: `Design ${new Date().toLocaleString()}`,
                createdAt: new Date().toISOString(),
              }],
            });
          }
          const candidate: TaskCandidate = {
            id: `candidate-${task.id}-${slotId}`,
            baseRevisionId: task.baseRevisionId ?? null,
            assetIds: [assetId],
            sceneAssetId: assetId,
            ...(task.parentConversationTaskId ? { parentConversationTaskId: task.parentConversationTaskId } : {}),
            ...(task.analysisThreadId ? { analysisThreadId: task.analysisThreadId } : {}),
            ...(task.designerVersionId ? { designerVersionId: task.designerVersionId } : {}),
            createdAt: new Date().toISOString(),
          };
          options.runtime.updateGenerationSlot(task.id, slotId, {
            state: 'completed',
            assetId,
            candidateId: candidate.id,
            cost: response.cost,
            ...(remoteRequestId ? { remoteRequestId } : {}),
          }, candidate);
        } catch (error) {
          if (!options.runtime.get(task.id)) return;
          const failure = providerFailure(error);
          const diagnostic = error && typeof error === 'object' && 'diagnostic' in error
            ? (error as { diagnostic?: unknown }).diagnostic
            : undefined;
          const classifiedErrorCode = classifyTaskErrorCode(error);
          const errorCode = classifiedErrorCode !== 'PROVIDER_REQUEST_FAILED'
            ? classifiedErrorCode
            : failureStage === 'asset-persistence'
              ? 'IMAGE_ASSET_PERSIST_FAILED'
              : failureStage === 'design-persistence'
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
      if (!options.runtime.get(task.id)) return;
      await options.runtime.settleGenerationBatch(task.id);
    })().finally(() => { generationControllers.delete(task.id); });
    pending.add(execution);
    void execution.finally(() => pending.delete(execution));
  };
  const submitDesignGeneration = async (input: DesignGenerationInput): Promise<TaskRecord> => {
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
    const orderedItems = orderedVisualContextItems(visualContextPlan);
    const plannedAssets = await Promise.all(orderedItems.map((item) => loadVisualBlob(input.projectId, item)));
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
        ...parent.designContext.attachmentAssetIds,
        ...threadCandidates.flatMap((candidate) => candidate.contextAssetIds ?? []),
        ...visualContextPlan.items.map((item) => item.assetId),
      ])].filter((id) => visualContextPlan.items.some((item) => item.assetId === id));
      const dimensions = await Promise.all(assetIds.map(async (assetId, index) => ({
        imageNumber: index + 1, assetId,
        roles: visualContextPlan.items.find((item) => item.assetId === assetId)!.roles,
        originalSize: await options.loadImageDimensions!({ projectId: input.projectId, assetId }),
      })));
      const adapter = await options.resolveAdapter(parent.providerId ?? input.connectionId);
      let sizeReferenceAssetId: unknown;
      try {
        const response = await adapter.chat({
          ...(parent.model ? { model: parent.model } : {}),
          messages: [
            { role: 'system', content: 'Recover the output size reference for this existing DesignHub analysis. Return JSON only: {"sizeReferenceAssetId":"one supplied asset ID"}. Follow explicit user size instructions even if a different image is the edit target. Otherwise use the edit target for edits or layout/composition reference for new compositions. Subject/color sources do not define composition size. Return null for sizeReferenceAssetId if the conversation leaves the size reference ambiguous. Image numbers follow the supplied original attachment order.' },
            { role: 'user', content: JSON.stringify({ conversation: threadCandidates.map((candidate) => ({ message: candidate.requestText, attachmentAssetIds: candidate.contextAssetIds ?? [] })), analysis: parent.result?.text, images: dimensions }) },
          ],
        });
        const source = response.text.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/iu, '$1');
        const parsed: unknown = JSON.parse(source);
        if (parsed && typeof parsed === 'object' && 'sizeReferenceAssetId' in parsed) sizeReferenceAssetId = parsed.sizeReferenceAssetId;
      } catch {
        throw new Error('SIZE_REFERENCE_UNRESOLVED');
      }
      if (typeof sizeReferenceAssetId !== 'string' || !assetIds.includes(sizeReferenceAssetId)) throw new Error('SIZE_REFERENCE_UNRESOLVED');
      visualContextPlan = { ...visualContextPlan, sizeReferenceAssetId };
    }
    const generationSize = await resolveDesignSize(parent.designContext, visualContextPlan, generationRatio);
    const generationContext: DesignGenerationContext = {
      ...parent.designContext,
      generationRatio,
      canvas: { ...parent.designContext.canvas, ...generationSize },
      ...(threadUserMessage ? { userMessage: threadUserMessage } : {}),
      ...(parent.result?.text ? { assistantBrief: parent.result.text } : {}),
    };
    const task = options.runtime.start({
      id: designTaskId(),
      requestId: requestId(),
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
      createdAt: new Date().toISOString(),
    });
    await options.runtime.flush();
    await executeDesignGeneration(task);
    return task;
  };
  const retryDesignGenerationSlot = async (input: DesignGenerationSlotRetryInput): Promise<TaskRecord> => {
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
    if (retryPlan.clarificationRequired) throw new Error('VISUAL_CONTEXT_CLARIFICATION_REQUIRED');
    const retryAssets = await Promise.all(orderedVisualContextItems(retryPlan).map((item) => loadVisualBlob(task.source!.id, item)));
    if (retryAssets.some((asset) => !asset)) throw new Error('CONTEXT_ASSET_MISSING');
    const retried = options.runtime.retryGenerationSlot(task.id, input.slotId);
    if (!retried) throw new Error('GENERATION_SLOT_NOT_FOUND');
    await executeDesignGeneration(retried, [input.slotId]);
    return retried;
  };
  const submitPortfolioAnalysis = async (input: PortfolioAnalysisInput): Promise<TaskRecord> => {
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
    const task = createImageTask(input, 'image-generation');
    await options.runtime.flush();
    await executeImageTask(task, input, 'generate');
    return task;
  };
  const submitDesignerArtworkGeneration = async (input: DesignerArtworkGenerationInput): Promise<TaskRecord> => {
    if (input.source.kind !== 'designer-draft') throw new Error('DESIGNER_ARTWORK_BINDING_REQUIRED');
    const task = createImageTask(input, 'image-generation');
    await options.runtime.flush();
    await executeImageTask(task, input, 'generate');
    return task;
  };
  const submitImageEdit = async (input: ImageEditSubmissionInput): Promise<TaskRecord> => {
    const image = input.image ?? (input.sourceAssetId && options.loadSourceImage
      ? await options.loadSourceImage({ projectId: input.projectId, assetId: input.sourceAssetId })
      : undefined);
    if (!image) throw new Error('SOURCE_ASSET_MISSING');
    const mask = input.mask ?? (input.maskAssetId && options.loadMaskImage
      ? await options.loadMaskImage({ projectId: input.projectId, assetId: input.maskAssetId })
      : undefined);
    if (input.maskAssetId && !mask) throw new Error('MASK_ASSET_MISSING');
    const backgroundAssetId = input.tool === 'replace-background' && input.toolParams?.source === 'asset'
      ? String(input.toolParams.backgroundAssetId ?? '').trim()
      : '';
    const background = backgroundAssetId && options.loadSourceImage
      ? await options.loadSourceImage({ projectId: input.projectId, assetId: backgroundAssetId })
      : undefined;
    if (backgroundAssetId && !background) throw new Error('BACKGROUND_ASSET_MISSING');
    const loadedInput: ImageEditInput = {
      ...input,
      image,
      ...(background ? { referenceImages: [background] } : {}),
      ...(mask ? { mask } : {}),
    };
    const resolvedInput = options.prepareImageEdit ? await options.prepareImageEdit(loadedInput) : loadedInput;
    const task = createImageTask(resolvedInput, resolvedInput.tool === 'resize' && !resolvedInput.connectionId.trim() ? 'local-transform' : 'image-editing');
    await options.runtime.flush();
    await executeImageTask(task, resolvedInput, 'edit');
    return task;
  };
  const detectWatermarks = async (input: WatermarkDetectionInput): Promise<NormalizedWatermarkRegion[]> => {
    if (!input.projectId.trim() || !input.sourceAssetId.trim() || !input.connectionId.trim()) throw new Error('WATERMARK_DETECTION_BINDING_REQUIRED');
    const image = await options.loadSourceImage?.({ projectId: input.projectId, assetId: input.sourceAssetId });
    if (!image) throw new Error('SOURCE_ASSET_MISSING');
    const adapter = await options.resolveAdapter(input.connectionId);
    if (!adapter.analyzeVision) throw new Error('VISION_CAPABILITY_UNAVAILABLE');
    const bytes = new Uint8Array(await image.arrayBuffer());
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    const response = await adapter.analyzeVision({
      prompt: watermarkDetectionPrompt,
      images: [{ base64: btoa(binary), mimeType: image.type || 'image/png' }],
      ...(input.model?.trim() ? { model: input.model.trim() } : {}),
    });
    return parseWatermarkDetectionResponse(response.text);
  };
  const testConversation = async (input: ConversationTestInput): Promise<ConversationTestResult> => {
    if (!input.connectionId.trim()) throw new Error('CONVERSATION_TEST_BINDING_REQUIRED');
    const adapter = await options.resolveAdapter(input.connectionId);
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
    const adapter = await options.resolveAdapter(input.connectionId);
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
    const previous = options.runtime.get(taskId);
    if (!previous?.requestText || !previous.source?.id) return undefined;
    if (previous.capability === 'image-editing' || previous.capability === 'local-transform') {
      if (previous.capability === 'image-editing' && !previous.providerId) return undefined;
      if (previous.source.kind !== 'project' || !previous.sourceAssetId || !options.loadSourceImage) return undefined;
      if (previous.hasMask && previous.tool !== 'expand' && (!previous.maskAssetId || !options.loadMaskImage)) return undefined;
      const image = await options.loadSourceImage({ projectId: previous.source.id, assetId: previous.sourceAssetId });
      if (!image) return undefined;
      const mask = previous.maskAssetId && options.loadMaskImage
        ? await options.loadMaskImage({ projectId: previous.source.id, assetId: previous.maskAssetId })
        : undefined;
      if (previous.hasMask && previous.tool !== 'expand' && !mask) return undefined;
      const backgroundAssetId = previous.tool === 'replace-background' && previous.toolParams?.source === 'asset'
        ? String(previous.toolParams.backgroundAssetId ?? '').trim()
        : '';
      const background = backgroundAssetId
        ? await options.loadSourceImage({ projectId: previous.source.id, assetId: backgroundAssetId })
        : undefined;
      if (backgroundAssetId && !background) return undefined;
      const retried = await recovery.retryExplicitly(taskId);
      if (!retried) return undefined;
      const running = options.runtime.run(retried.id);
      if (!running) return undefined;
      const retryInput: ImageEditInput = {
        projectId: previous.source.id,
        baseRevisionId: previous.baseRevisionId ?? null,
        ...(previous.designerVersionId ? { designerVersionId: previous.designerVersionId } : {}),
        connectionId: previous.providerId ?? '',
        prompt: previous.requestText,
        image,
        ...(background ? { referenceImages: [background] } : {}),
        sourceAssetId: previous.sourceAssetId,
        ...(previous.sourceDesignId ? { sourceDesignId: previous.sourceDesignId } : {}),
        ...(previous.maskAssetId ? { maskAssetId: previous.maskAssetId } : {}),
        ...(mask ? { mask } : {}),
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
      await executeImageTask(running, options.prepareImageEdit ? await options.prepareImageEdit(retryInput) : retryInput, 'edit');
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
    if (current?.state === 'running' && current.remoteRequestId && current.remoteSupportsCancellation !== true) {
      runtimeAdapter.abort(taskIdValue);
      return options.runtime.markUnknown(taskIdValue, 'REMOTE_CANCEL_UNSUPPORTED');
    }
    return runtimeAdapter.cancel(taskIdValue);
  };
  const flush = async (): Promise<void> => {
    await Promise.all([...pending]);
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
  return { getTask, listTasks, repairTasks, submitConversation, submitDesignGeneration, retryDesignGenerationSlot, submitPortfolioAnalysis, submitImageGeneration, submitDesignerArtworkGeneration, submitImageEdit, detectWatermarks, testConversation, testImageGeneration, retry, cancel, flush };
};
