import { randomUUID } from 'node:crypto';

import type { GeneratedImage, ImageResponseLog, ProviderRequestLog, VisionRequest } from '../../features/providers/adapter';
import { createProviderAdapterResolver } from '../provider-adapter-resolver';
import { normalizeProviderImage } from '../provider-image-input';
import { loadProviderConfigs } from '../security/provider-config';
import type { SystemCredentialStore } from '../security/credentials';
import { createAgentTaskService, type AgentTaskService, type ImageEditInput } from '../../features/agent/task-service';
import { createTaskRuntime, type TaskRuntime } from '../../features/tasks/runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { createAssetStore } from '../storage/asset-store';
import { createProjectStore } from '../storage/project-store';
import { loadTaskState, saveTaskState } from '../storage/task-store';
import { saveDesignerArtwork } from '../storage/designer-store';
import { transformImageBytes } from '../../features/image-tools/local-codec';
import sharp from 'sharp';
import { normalizeExpandedImageResult, prepareExpandedImage } from './expand-image';
import { parseWatermarkDetectionResponse, watermarkDetectionPrompt } from '../../features/image-tools/watermark-detection';
import { resolveGenerationRatioSize } from '../../features/projects/size';

export type TaskServiceFactoryDependencies = {
  workspace: ProjectLibraryHandle;
  credentialStore: Pick<SystemCredentialStore, 'getCredential'>;
  providerConfigPath: string;
  generatedImageBytes: (image: GeneratedImage) => Promise<{ bytes: Uint8Array; mimeType: string }>;
  onImageResponse?: (record: ImageResponseLog) => void | Promise<void>;
  onProviderRequest?: (record: ProviderRequestLog) => void | Promise<void>;
};

type ImageResultDimensionInput = {
  tool?: string;
  targetSize?: { width: number; height: number };
  toolParams?: Record<string, string | number>;
  projectDesign?: { width: number; height: number };
  image?: Blob;
  mask?: Blob;
  originalImage?: Blob;
  originalMask?: Blob;
  providerCanvas?: ImageEditInput['providerCanvas'];
  size?: string;
};

const parseExactImageSize = (size: string | undefined): { width: number; height: number } | undefined => {
  const match = size?.match(/^(\d+)x(\d+)$/u);
  if (!match) return undefined;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return width > 0 && height > 0 ? { width, height } : undefined;
};

export const expectedImageResultSize = (
  input: ImageResultDimensionInput,
  sourceMetadata: { width?: number; height?: number } | undefined,
): { width: number; height: number } | undefined => {
  if (input.tool === 'smart-crop' || input.tool === 'resize') {
    return { width: Number(input.toolParams?.width), height: Number(input.toolParams?.height) };
  }
  if (['remove-background', 'replace-background', 'inpaint', 'remove-watermark'].includes(input.tool ?? '')) {
    if (input.projectDesign) return { width: input.projectDesign.width, height: input.projectDesign.height };
    if (sourceMetadata?.width && sourceMetadata.height) return { width: sourceMetadata.width, height: sourceMetadata.height };
  }
  if (input.tool === 'expand') {
    const frozenSize = parseExactImageSize(input.size);
    if (frozenSize) return frozenSize;
  }
  if (input.tool === 'expand' && input.projectDesign) return { width: input.projectDesign.width, height: input.projectDesign.height };
  if (input.tool === 'expand' && sourceMetadata?.width && sourceMetadata.height) {
    return {
      width: sourceMetadata.width + Number(input.toolParams?.left ?? 0) + Number(input.toolParams?.right ?? 0),
      height: sourceMetadata.height + Number(input.toolParams?.top ?? 0) + Number(input.toolParams?.bottom ?? 0),
    };
  }
  if (input.tool === 'upscale' && input.projectDesign) return { width: input.projectDesign.width, height: input.projectDesign.height };
  if (input.tool === 'upscale' && sourceMetadata?.width && sourceMetadata.height) {
    return { width: Math.round(sourceMetadata.width * Number(input.toolParams?.scale ?? 1)), height: Math.round(sourceMetadata.height * Number(input.toolParams?.scale ?? 1)) };
  }
  return input.targetSize;
};

export const normalizeProviderImageResults = async (
  input: ImageResultDimensionInput,
  images: readonly GeneratedImage[],
  loadImage: (image: GeneratedImage) => Promise<{ bytes: Uint8Array; mimeType: string }>,
): Promise<GeneratedImage[]> => {
  if ((!input.tool && !input.targetSize) || input.tool === 'resize') return [...images];
  const source = input.originalImage ?? input.image;
  const sourceMetadata = source ? await sharp(Buffer.from(await source.arrayBuffer()), { animated: false }).metadata() : undefined;
  const target = expectedImageResultSize(input, sourceMetadata);
  if (!target) return [...images];

  return Promise.all(images.map(async (image) => {
    let generated = await loadImage(image);
    let metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
    if (!input.tool && metadata.orientation && metadata.orientation !== 1) {
      generated = { bytes: await sharp(Buffer.from(generated.bytes), { animated: false }).autoOrient().png().toBuffer(), mimeType: 'image/png' };
      metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
    }
    if (!metadata.width || !metadata.height) throw new Error('INVALID_PROVIDER_IMAGE');
    if (input.tool === 'expand') {
      const bytes = await normalizeExpandedImageResult(generated.bytes, target.width, target.height);
      return bytes === generated.bytes ? image : { base64: Buffer.from(bytes).toString('base64'), mimeType: 'image/png' };
    }
    // Allow only sub-pixel rounding differences in aspect ratio. Never fit a square result into a portrait.
    const frame = input.providerCanvas;
    const providerTarget = frame ?? target;
    const crossError = Math.abs(metadata.width * providerTarget.height - metadata.height * providerTarget.width);
    if (crossError > Math.max(metadata.width, metadata.height, providerTarget.width, providerTarget.height)) throw new Error('RESULT_ASPECT_RATIO_INVALID');
    let bytes: Buffer = Buffer.from(generated.bytes);
    if (frame) {
      // Undo only the known input padding, never infer a crop from an arbitrary provider result.
      bytes = await sharp(bytes, { animated: false })
        .resize(frame.width, frame.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png().toBuffer();
      bytes = await sharp(bytes).extract({ left: frame.left, top: frame.top, width: frame.contentWidth, height: frame.contentHeight }).png().toBuffer();
    }
    if (!frame || frame.contentWidth !== target.width || frame.contentHeight !== target.height) {
      bytes = await sharp(bytes, { animated: false }).resize({ width: target.width, height: target.height, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    }
    const mask = input.originalMask ?? input.mask;
    if ((input.tool === 'inpaint' || input.tool === 'remove-watermark') && source && mask) {
      const original = await sharp(Buffer.from(await source.arrayBuffer())).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const edited = await sharp(bytes).ensureAlpha().raw().toBuffer();
      const alpha = await sharp(Buffer.from(await mask.arrayBuffer())).resize(target.width, target.height, { fit: 'fill', kernel: 'nearest' }).ensureAlpha().extractChannel('alpha').raw().toBuffer();
      if (original.info.width !== target.width || original.info.height !== target.height) throw new Error('MASK_DIMENSIONS_INVALID');
      for (let pixel = 0; pixel < alpha.length; pixel += 1) {
        const editWeight = 1 - alpha[pixel]! / 255;
        for (let channel = 0; channel < 4; channel += 1) {
          const offset = pixel * 4 + channel;
          original.data[offset] = Math.round(original.data[offset]! * (1 - editWeight) + edited[offset]! * editWeight);
        }
      }
      bytes = await sharp(original.data, { raw: { width: target.width, height: target.height, channels: 4 } }).png().toBuffer();
    } else if (!frame && metadata.width === target.width && metadata.height === target.height) return input.tool
      ? image
      : { base64: Buffer.from(generated.bytes).toString('base64'), mimeType: generated.mimeType };
    return { base64: bytes.toString('base64'), mimeType: 'image/png' };
  }));
};

export const verifyWatermarkRemoval = async (
  images: readonly GeneratedImage[],
  loadImage: (image: GeneratedImage) => Promise<{ bytes: Uint8Array; mimeType: string }>,
  analyzeVision: (request: VisionRequest, signal?: AbortSignal) => Promise<{ text: string }>,
  signal?: AbortSignal,
): Promise<void> => {
  for (const image of images) {
    signal?.throwIfAborted();
    const generated = await loadImage(image);
    const normalized = await normalizeProviderImage(generated);
    let regions;
    try {
      const response = await analyzeVision({
        prompt: 'Check this edited image for remaining watermark overlays. Report only overlays still visible in this image, never marks that have already been removed.\n\n' + watermarkDetectionPrompt,
        images: [{ base64: Buffer.from(normalized.bytes).toString('base64'), mimeType: normalized.mimeType }],
      }, signal);
      regions = parseWatermarkDetectionResponse(response.text);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof Error && error.name === 'AbortError') throw error;
      throw new Error('WATERMARK_VERIFICATION_FAILED');
    }
    signal?.throwIfAborted();
    if (regions.length > 0) throw new Error('WATERMARK_REMOVAL_INCOMPLETE');
  }
};

export const prepareProviderImageEdit = async (input: ImageEditInput): Promise<ImageEditInput> => {
  const originalImage = input.originalImage ?? input.image;
  const originalMask = input.originalMask ?? input.mask;
  if (input.tool === 'resize') return input;
  if (input.tool === 'expand') {
    const prepared = await prepareExpandedImage(new Uint8Array(await originalImage.arrayBuffer()), input.toolParams ?? {});
    return { ...input, originalImage, prompt: prepared.prompt, image: new Blob([new Uint8Array(prepared.imageBytes).buffer], { type: 'image/png' }), mask: new Blob([new Uint8Array(prepared.maskBytes).buffer], { type: 'image/png' }), size: prepared.size, ...(input.projectDesign ? { projectDesign: { ...input.projectDesign, width: prepared.width, height: prepared.height } } : {}) };
  }
  const sourceBytes = new Uint8Array(await originalImage.arrayBuffer());
  const sourceMetadata = await sharp(Buffer.from(sourceBytes)).metadata();
  const normalized = await normalizeProviderImage({ bytes: sourceBytes, mimeType: originalImage.type || 'image/png' });
  const metadata = await sharp(Buffer.from(normalized.bytes)).metadata();
  const target = expectedImageResultSize(input, sourceMetadata);
  let mask: Buffer | undefined;
  if (originalMask) {
    const maskBytes = Buffer.from(await originalMask.arrayBuffer());
    const maskMetadata = await sharp(maskBytes).metadata();
    if (maskMetadata.width !== sourceMetadata.width || maskMetadata.height !== sourceMetadata.height || !maskMetadata.hasAlpha) throw new Error('MASK_DIMENSIONS_INVALID');
    mask = await sharp(maskBytes).resize(metadata.width!, metadata.height!, { fit: 'fill', kernel: 'nearest' }).png().toBuffer();
  }
  if (mask && (input.tool === 'remove-watermark' || input.tool === 'inpaint')) {
    const contentWidth = metadata.width!;
    const contentHeight = metadata.height!;
    const side = Math.max(contentWidth, contentHeight) <= 1024 ? 1024 : 2048;
    const left = Math.floor((side - contentWidth) / 2);
    const top = Math.floor((side - contentHeight) / 2);
    const padding = { left, top, right: side - contentWidth - left, bottom: side - contentHeight - top };
    const imageBytes = await sharp(Buffer.from(normalized.bytes)).ensureAlpha().extend({ ...padding, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
    const maskBytes = await sharp(mask).extend({ ...padding, background: { r: 255, g: 255, b: 255, alpha: 1 } }).png().toBuffer();
    return {
      ...input,
      originalImage,
      originalMask,
      providerCanvas: { width: side, height: side, left, top, contentWidth, contentHeight },
      image: new Blob([new Uint8Array(imageBytes).buffer], { type: 'image/png' }),
      mask: new Blob([new Uint8Array(maskBytes).buffer], { type: 'image/png' }),
      size: `${side}x${side}`,
      prompt: `${input.prompt}\n\nReturn the entire ${side}x${side} input canvas. The original image occupies x=${left}, y=${top}, width=${contentWidth}, height=${contentHeight}. Surrounding padding is not part of the scene. Keep the image at these exact coordinates and scale; do not crop, zoom, stretch, or reframe. Edit every transparent mask region inside the image and keep the padding unchanged.`,
    };
  }
  return {
    ...input,
    originalImage,
    ...(originalMask ? { originalMask } : {}),
    image: new Blob([new Uint8Array(normalized.bytes).buffer], { type: normalized.mimeType }),
    ...(mask ? { mask: new Blob([new Uint8Array(mask).buffer], { type: 'image/png' }) } : {}),
    ...(target ? { size: `${target.width}x${target.height}` } : {}),
  };
};

export const createAgentTaskServiceForLibrary = async ({
  workspace,
  credentialStore,
  providerConfigPath,
  generatedImageBytes,
  onImageResponse,
  onProviderRequest,
}: TaskServiceFactoryDependencies): Promise<AgentTaskService> => {
  const initialTasks = await loadTaskState(workspace, workspace.library.libraryId);
  const runtime: TaskRuntime = createTaskRuntime({
    initialTasks,
    persist: async (tasks) => {
      await saveTaskState(workspace, workspace.library.libraryId, tasks);
    },
  });
  const projectStore = createProjectStore(workspace);
  const assetStore = createAssetStore(workspace);
  const loadManagedProviderImage = async (projectId: string, assetId: string, normalize = true) => {
    const assets = await assetStore.listAssets({ libraryId: workspace.library.libraryId, projectId, includeContextAssets: true });
    const asset = assets.find((candidate) => candidate.id === assetId);
    const bytes = await assetStore.readAsset({ libraryId: workspace.library.libraryId, projectId, assetId });
    if (!asset || !bytes) return null;
    return { name: asset.name, ...(normalize ? await normalizeProviderImage({ bytes, mimeType: asset.mimeType }) : { bytes, mimeType: asset.mimeType }) };
  };
  const loadImageDimensions = async ({ projectId, assetId }: { projectId: string; assetId: string }) => {
    const image = await loadManagedProviderImage(projectId, assetId, false);
    if (!image) return null;
    const metadata = await sharp(Buffer.from(image.bytes), { animated: false }).metadata();
    const { width, height } = metadata.autoOrient;
    return width && height ? { width, height } : null;
  };

  const resolveAdapter = async (connectionId: string) => {
    if (connectionId !== 'openai-compatible') throw new Error('PROVIDER_NOT_CONFIGURED');
    const savedConfig = (await loadProviderConfigs(providerConfigPath))['openai-compatible'];
    return createProviderAdapterResolver({
      connectionId,
      config: savedConfig,
      environment: { baseUrl: process.env.DESIGNHUB_PROVIDER_BASE_URL, apiKey: process.env.DESIGNHUB_PROVIDER_API_KEY },
      getCredential: async (account) => credentialStore.getCredential?.(account) ?? null,
      onImageResponse,
      onProviderRequest,
    })();
  };

  return createAgentTaskService({
    runtime,
    loadImageDimensions,
    normalizeDesignGenerationResult: async (size, image) => {
      const normalized = await normalizeProviderImageResults({ targetSize: size }, [image], generatedImageBytes);
      return normalized[0]!;
    },
    persistGeneratedImages: async ({ projectId, images }) => {
      const items = await Promise.all(images.map(async (image, index) => {
        const generated = await generatedImageBytes(image);
        const extension = generated.mimeType === 'image/jpeg' ? 'jpg' : generated.mimeType === 'image/webp' ? 'webp' : 'png';
        return { name: `generated-${index + 1}.${extension}`, mimeType: generated.mimeType, data: generated.bytes };
      }));
      const imported = await assetStore.importAssets({ libraryId: workspace.library.libraryId, projectId, items });
      const failures = imported.filter((result) => result.status === 'error');
      if (failures.length > 0) throw new Error(failures[0].error);
      return imported.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success').map((result) => result.asset.id);
    },
    persistProjectDesigns: async ({ projectId, designs }) => {
      await projectStore.addProjectDesigns({ libraryId: workspace.library.libraryId, projectId, designs });
    },
    persistDesignerArtwork: async ({ images }) => {
      const generated = await Promise.all(images.map(generatedImageBytes));
      const saved = await Promise.all(generated.map((image) => saveDesignerArtwork(
        workspace,
        workspace.library.libraryId,
        `artwork-${randomUUID()}`,
        image.bytes,
        image.mimeType,
      )));
      return saved.map((item) => item.artworkId);
    },
    loadSourceImage: async ({ projectId, assetId }) => {
      const image = await loadManagedProviderImage(projectId, assetId, false);
      return image ? new Blob([new Uint8Array(image.bytes).buffer as ArrayBuffer], { type: image.mimeType }) : null;
    },
    loadMaskImage: async ({ projectId, assetId }) => {
      const image = await loadManagedProviderImage(projectId, assetId, false);
      return image ? new Blob([new Uint8Array(image.bytes).buffer as ArrayBuffer], { type: image.mimeType }) : null;
    },
    prepareImageEdit: prepareProviderImageEdit,
    normalizeImageResult: async (input, images) => normalizeProviderImageResults(input, images, generatedImageBytes),
    executeLocalImageTool: async (input, signal) => {
      if (input.tool !== 'resize') throw new Error('LOCAL_TOOL_UNSUPPORTED');
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      const source = new Uint8Array(await input.image.arrayBuffer());
      const format = input.toolParams?.format === 'jpeg' || input.toolParams?.format === 'webp' || input.toolParams?.format === 'png' ? input.toolParams.format : 'png';
      const bytes = await transformImageBytes(source, 'resize', { ...input.toolParams, format });
      if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
      const mimeType = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
      return { images: [{ base64: Buffer.from(bytes).toString('base64'), mimeType }], cost: null };
    },
    validateImageResult: async (input, images, signal) => {
      if (!('tool' in input) || !input.tool) return;
      const sourceImage = 'image' in input ? input.originalImage ?? input.image : undefined;
      const sourceBytes = sourceImage ? new Uint8Array(await sourceImage.arrayBuffer()) : undefined;
      const sourceMetadata = sourceBytes ? await sharp(Buffer.from(sourceBytes), { animated: false }).metadata() : undefined;
      const expectedSize = expectedImageResultSize(input, sourceMetadata);
      for (const image of images) {
        const generated = await generatedImageBytes(image);
        const metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
        if (input.tool === 'remove-background' && !metadata.hasAlpha) throw new Error('TRANSPARENCY_REQUIRED');
        if (expectedSize && (metadata.width !== expectedSize.width || metadata.height !== expectedSize.height)) throw new Error('RESULT_DIMENSIONS_INVALID');
      }
      if (input.tool === 'remove-watermark') {
        const adapter = await resolveAdapter(input.connectionId);
        if (!adapter.analyzeVision) throw new Error('WATERMARK_VERIFICATION_FAILED');
        await verifyWatermarkRemoval(images, generatedImageBytes, adapter.analyzeVision, signal);
      }
    },
    persistConversationAttachments: async ({ projectId, attachments }) => {
      const imported = await assetStore.importAssets({
        libraryId: workspace.library.libraryId,
        projectId,
        items: attachments.map((attachment) => ({ name: attachment.name, mimeType: attachment.mimeType, data: attachment.bytes, metadata: { purpose: 'conversation-reference' } })),
      });
      const failures = imported.filter((result) => result.status === 'error');
      if (failures.length > 0) throw new Error(failures[0].error);
      return imported.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success').map((result) => result.asset.id);
    },
    loadContextImage: async ({ projectId, assetId }) => {
      const image = await loadManagedProviderImage(projectId, assetId);
      return image ? { name: image.name, mimeType: image.mimeType, bytes: image.bytes } : null;
    },
    resolveDesignContext: async ({ input, attachmentAssetIds }) => {
      if (!input.projectId || !input.libraryId) throw new Error('DESIGN_CONTEXT_BINDING_REQUIRED');
      const metadata = await projectStore.getProjectMetadata(input.projectId);
      if (!metadata || metadata.workspaceId !== input.libraryId) throw new Error('PROJECT_NOT_FOUND');
      const currentImageAssetIds = (metadata.designs ?? []).map((design) => design.assetId);
      const firstDesign = metadata.designs?.[0];
      const sourceId = attachmentAssetIds[0] ?? input.referencedAssetIds?.[0] ?? firstDesign?.assetId;
      const originalSize = sourceId ? await loadImageDimensions({ projectId: input.projectId, assetId: sourceId }) : null;
      const generationRatio = metadata.generationRatio ?? 'original';
      const size = resolveGenerationRatioSize(generationRatio, originalSize ?? { width: firstDesign?.width ?? 1080, height: firstDesign?.height ?? 1440 });
      return {
        version: 1 as const,
        libraryId: input.libraryId,
        projectId: input.projectId,
        brief: metadata.brief ?? '',
        generationRatio,
        canvas: { ...size, currentImageAssetIds },
        attachmentAssetIds: [...attachmentAssetIds],
        userMessage: input.message,
        ...(metadata.designerSnapshot && typeof metadata.designerSnapshot === 'object' ? { designerSnapshot: structuredClone(metadata.designerSnapshot) as Record<string, unknown> } : {}),
        baseRevisionId: input.baseRevisionId ?? null,
      };
    },
    resolveAdapter,
  });
};
