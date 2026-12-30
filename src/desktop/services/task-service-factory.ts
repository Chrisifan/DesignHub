import { createAgentCheckpointStore } from '../storage/agent-checkpoints';
import { createAgentRunStore } from '../storage/agent-runs';
import { reconcileAgentRecovery } from '../storage/agent-recovery';
import { randomUUID } from 'node:crypto';

import type { GeneratedImage, ImageResponseLog, ProviderRequestLog, VisionRequest } from '../../features/providers/adapter';
import { createProviderAdapterResolver } from '../provider-adapter-resolver';
import { normalizeProviderImage } from '../provider-image-input';
import { loadProviderConfigs } from '../security/provider-config';
import { providerConnectionIds } from '../../features/providers/config';
import type { SystemCredentialStore } from '../security/credentials';
import { createAgentTaskService, type AgentTaskService, type ImageEditInput } from '../../features/agent/task-service';
import { createTaskRuntime, type TaskRuntime } from '../../features/tasks/runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { createAssetStore } from '../storage/asset-store';
import { createProjectStore } from '../storage/project-store';
import { loadTaskState, saveTaskState } from '../storage/task-store';
import { loadProviderImageCompressionThresholdMb } from '../storage/settings-store';
import { saveDesignerArtwork } from '../storage/designer-store';
import { transformImageBytes } from '../../features/image-tools/local-codec';
import sharp from 'sharp';
import { abortable } from '../../features/tasks/cancellation';
import { withDeadline } from '../../features/agent/execution-policy';
import { normalizeExpandedImageResult, prepareExpandedImage } from './expand-image';
import { parseWatermarkDetectionResponse, watermarkDetectionPrompt } from '../../features/image-tools/watermark-detection';
import { resolveGenerationRatioSize } from '../../features/projects/size';

export type TaskServiceFactoryDependencies = {
  workspace: ProjectLibraryHandle;
  credentialStore: Pick<SystemCredentialStore, 'getCredential'>;
  providerConfigPath: string;
  generatedImageBytes: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; mimeType: string }>;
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
  if (!input.tool && (input.originalMask ?? input.mask) && sourceMetadata?.width && sourceMetadata.height) return { width: sourceMetadata.width, height: sourceMetadata.height };
  if (!input.tool && input.providerCanvas) return input.projectDesign ?? input.targetSize ?? (
    sourceMetadata?.width && sourceMetadata.height ? { width: sourceMetadata.width, height: sourceMetadata.height } : undefined
  );
  if (!input.tool && input.projectDesign) return input.projectDesign;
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
  loadImage: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; mimeType: string }>,
  signal?: AbortSignal,
): Promise<GeneratedImage[]> => {
  signal?.throwIfAborted();
  if ((!input.tool && !input.targetSize && !input.projectDesign && !input.providerCanvas && !(input.originalMask ?? input.mask)) || input.tool === 'resize') return [...images];
  const source = input.originalImage ?? input.image;
  const sourceMetadata = source ? await sharp(Buffer.from(await source.arrayBuffer()), { animated: false }).metadata() : undefined;
  const target = expectedImageResultSize(input, sourceMetadata);
  if (!target) return [...images];

  return Promise.all(images.map(async (image) => {
    signal?.throwIfAborted();
    let generated = await abortable(signal, () => loadImage(image, signal));
    let metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
    if ((!input.tool || input.tool === 'remove-background') && metadata.orientation && metadata.orientation !== 1) {
      generated = { bytes: await sharp(Buffer.from(generated.bytes), { animated: false }).autoOrient().png().toBuffer(), mimeType: 'image/png' };
      metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
    }
    if (!metadata.width || !metadata.height) throw new Error('INVALID_PROVIDER_IMAGE');
    if (input.tool === 'remove-background') {
      const cutout = sharp(Buffer.from(generated.bytes), { animated: false });
      const alpha = metadata.hasAlpha ? (await cutout.stats()).channels.at(-1) : undefined;
      // Verify the returned alpha before padding, which would make an opaque image appear transparent.
      if (!alpha || alpha.min === 255 || alpha.max === 0) throw new Error('TRANSPARENCY_REQUIRED');
      const bytes = await cutout.resize(target.width, target.height, {
        fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 },
      }).png().toBuffer();
      return { base64: bytes.toString('base64'), mimeType: 'image/png' };
    }
    if (input.tool === 'expand') {
      const bytes = await normalizeExpandedImageResult(generated.bytes, target.width, target.height);
      return { base64: Buffer.from(bytes).toString('base64'), mimeType: bytes === generated.bytes ? generated.mimeType : 'image/png' };
    }
    const frame = input.providerCanvas;
    const providerTarget = frame ?? target;
    const crossError = Math.abs(metadata.width * providerTarget.height - metadata.height * providerTarget.width);
    // Generated images can be rounded to provider pixel grids. Keep raster/masked tools strict.
    const tolerance = !input.tool ? Math.max(
      Math.max(metadata.width, metadata.height, providerTarget.width, providerTarget.height),
      Math.max(metadata.width * providerTarget.height, metadata.height * providerTarget.width) * .02,
    ) : Math.max(metadata.width, metadata.height, providerTarget.width, providerTarget.height);
    if (crossError > tolerance) throw Object.assign(new Error('RESULT_ASPECT_RATIO_INVALID'), { diagnostic: {
      expectedWidth: target.width, expectedHeight: target.height, actualWidth: metadata.width, actualHeight: metadata.height,
      ...(frame ? { providerWidth: frame.width, providerHeight: frame.height } : {}),
    } });
    const mask = input.originalMask ?? input.mask;
    const composite = (!input.tool || input.tool === 'inpaint' || input.tool === 'remove-watermark') && source && mask;
    if (!frame && !composite && metadata.width === target.width && metadata.height === target.height) {
      return { base64: Buffer.from(generated.bytes).toString('base64'), mimeType: generated.mimeType };
    }
    let bytes: Buffer = Buffer.from(generated.bytes);
    if (frame) {
      // Undo only the known input padding, never infer a crop from an arbitrary provider result.
      bytes = await sharp(bytes, { animated: false })
        .resize(frame.width, frame.height, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png().toBuffer();
      bytes = await sharp(bytes).extract({ left: frame.left, top: frame.top, width: frame.contentWidth, height: frame.contentHeight }).png().toBuffer();
    }
    if (!frame || frame.contentWidth !== target.width || frame.contentHeight !== target.height) {
      // The frame dimensions were rounded from the target ratio. Map the frame
      // to the full target raster without adding a new border for that rounding.
      bytes = await sharp(bytes, { animated: false }).resize({
        width: target.width, height: target.height,
        fit: frame ? 'fill' : 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 },
      }).png().toBuffer();
    }
    if (composite && source && mask) {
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
    }
    return { base64: bytes.toString('base64'), mimeType: 'image/png' };
  }));
};

export const verifyWatermarkRemoval = async (
  images: readonly GeneratedImage[],
  loadImage: (image: GeneratedImage, signal?: AbortSignal) => Promise<{ bytes: Uint8Array; mimeType: string }>,
  analyzeVision: (request: VisionRequest, signal?: AbortSignal) => Promise<{ text: string }>,
  signal?: AbortSignal,
  compressionThresholdMb?: number,
): Promise<void> => {
  for (const image of images) {
    signal?.throwIfAborted();
    const generated = await abortable(signal, () => loadImage(image, signal));
    const normalized = await normalizeProviderImage(generated, compressionThresholdMb);
    let regions;
    try {
      signal?.throwIfAborted();
      const response = await abortable(signal, () => analyzeVision({
        prompt: 'Check this edited image for remaining watermark overlays. Report only overlays still visible in this image, never marks that have already been removed.\n\n' + watermarkDetectionPrompt,
        images: [{ base64: Buffer.from(normalized.bytes).toString('base64'), mimeType: normalized.mimeType }],
      }, signal));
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

export const prepareProviderImageEdit = async (input: ImageEditInput, compressionThresholdMb?: number): Promise<ImageEditInput> => {
  const originalImage = input.originalImage ?? input.image;
  const originalMask = input.originalMask ?? input.mask;
  if (input.tool === 'resize') return input;
  if (input.tool === 'expand') {
    const prepared = await prepareExpandedImage(new Uint8Array(await originalImage.arrayBuffer()), input.toolParams ?? {});
    return { ...input, originalImage, prompt: prepared.prompt, image: new Blob([new Uint8Array(prepared.imageBytes).buffer], { type: 'image/png' }), mask: new Blob([new Uint8Array(prepared.maskBytes).buffer], { type: 'image/png' }), size: prepared.size, ...(input.projectDesign ? { projectDesign: { ...input.projectDesign, width: prepared.width, height: prepared.height } } : {}) };
  }
  const sourceBytes = new Uint8Array(await originalImage.arrayBuffer());
  const sourceMetadata = await sharp(Buffer.from(sourceBytes)).metadata();
  let normalized = await normalizeProviderImage({ bytes: sourceBytes, mimeType: originalImage.type || 'image/png' }, compressionThresholdMb);
  let metadata = await sharp(Buffer.from(normalized.bytes)).metadata();
  if (!input.tool && metadata.orientation && metadata.orientation !== 1) {
    normalized = { bytes: await sharp(Buffer.from(normalized.bytes)).autoOrient().png().toBuffer(), mimeType: 'image/png' };
    metadata = await sharp(Buffer.from(normalized.bytes)).metadata();
  }
  const target = expectedImageResultSize(input, sourceMetadata);
  const drawingTarget = !input.tool ? parseExactImageSize(input.size) : undefined;
  let mask: Buffer | undefined;
  if (originalMask) {
    const maskBytes = Buffer.from(await originalMask.arrayBuffer());
    const maskMetadata = await sharp(maskBytes).metadata();
    if (maskMetadata.width !== sourceMetadata.width || maskMetadata.height !== sourceMetadata.height || !maskMetadata.hasAlpha) throw new Error('MASK_DIMENSIONS_INVALID');
    mask = await sharp(maskBytes).resize(metadata.width!, metadata.height!, { fit: 'fill', kernel: 'nearest' }).png().toBuffer();
  }
  if (drawingTarget && metadata.width && metadata.height) {
    const ratio = drawingTarget.width / drawingTarget.height;
    const sourceRatio = metadata.width / metadata.height;
    // Extreme original-size edits need a transport frame, not a different final composition.
    if ((ratio > 1.5 || ratio < 2 / 3) && Math.abs(sourceRatio / ratio - 1) <= .02) {
      const width = ratio > 1 ? 1536 : 1024;
      const height = ratio > 1 ? 1024 : 1536;
      const scale = Math.min(width / metadata.width, height / metadata.height, 1);
      const contentWidth = Math.max(1, Math.round(metadata.width * scale));
      const contentHeight = Math.max(1, Math.round(metadata.height * scale));
      const left = Math.floor((width - contentWidth) / 2);
      const top = Math.floor((height - contentHeight) / 2);
      const padding = { left, top, right: width - contentWidth - left, bottom: height - contentHeight - top };
      const bytes = await sharp(Buffer.from(normalized.bytes)).autoOrient().resize(contentWidth, contentHeight, { fit: 'fill' }).ensureAlpha()
        .extend({ ...padding, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      const framedMask = mask && await sharp(mask).resize(contentWidth, contentHeight, { fit: 'fill', kernel: 'nearest' })
        .extend({ ...padding, background: { r: 255, g: 255, b: 255, alpha: 1 } }).png().toBuffer();
      return {
        ...input, originalImage, providerCanvas: { width, height, left, top, contentWidth, contentHeight },
        image: new Blob([new Uint8Array(bytes).buffer], { type: 'image/png' }), size: `${width}x${height}`,
        ...(framedMask ? { originalMask, mask: new Blob([new Uint8Array(framedMask).buffer], { type: 'image/png' }) } : {}),
        prompt: `${input.prompt}\n\nReturn the full supplied ${width}x${height} canvas. Keep the artwork in its existing ${contentWidth}x${contentHeight} frame at (${left}, ${top}) and leave the padding intact. The app restores the final image size.`,
      };
    }
  }
  if (mask && (input.tool === 'remove-watermark' || input.tool === 'inpaint')) {
    const contentWidth = metadata.width!;
    const contentHeight = metadata.height!;
    const longestEdge = Math.max(contentWidth, contentHeight);
    const side = longestEdge <= 1024 ? 1024 : Math.max(2048, longestEdge);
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

const createLibraryService = async ({
  workspace,
  credentialStore,
  providerConfigPath,
  generatedImageBytes,
  onImageResponse,
  onProviderRequest,
}: TaskServiceFactoryDependencies): Promise<AgentTaskService> => {
  const initialTasks = await loadTaskState(workspace, workspace.library.libraryId);
  await reconcileAgentRecovery(workspace, initialTasks, await createAgentRunStore(workspace).load());
  const runtime: TaskRuntime = createTaskRuntime({
    initialTasks,
    persist: workspace.library.openMode === 'writable' ? async (tasks) => {
      await saveTaskState(workspace, workspace.library.libraryId, tasks);
    } : undefined,
  });
  await runtime.flush();
  const checkpoints = createAgentCheckpointStore(workspace);
  const projectStore = createProjectStore(workspace);
  const assetStore = createAssetStore(workspace);
  const normalizeImage = async (image: Parameters<typeof normalizeProviderImage>[0]) => normalizeProviderImage(image, await loadProviderImageCompressionThresholdMb(workspace));
  const loadManagedProviderImage = async (projectId: string, assetId: string, normalize = true, signal?: AbortSignal) => {
    signal?.throwIfAborted();
    const assets = await assetStore.listAssets({ libraryId: workspace.library.libraryId, projectId, includeContextAssets: true });
    signal?.throwIfAborted();
    const asset = assets.find((candidate) => candidate.id === assetId);
    const bytes = await assetStore.readAsset({ libraryId: workspace.library.libraryId, projectId, assetId });
    signal?.throwIfAborted();
    if (!asset || !bytes) return null;
    return { name: asset.name, ...(normalize ? await normalizeImage({ bytes, mimeType: asset.mimeType }) : { bytes, mimeType: asset.mimeType }) };
  };
  const loadImageDimensions = async ({ projectId, assetId }: { projectId: string; assetId: string }, signal?: AbortSignal) => {
    const image = await loadManagedProviderImage(projectId, assetId, false, signal);
    if (!image) return null;
    const metadata = await sharp(Buffer.from(image.bytes), { animated: false }).metadata();
    const { width, height } = metadata.autoOrient;
    return width && height ? { width, height } : null;
  };

  const resolveAdapter = async (connectionId: string) => {
    if (!providerConnectionIds.includes(connectionId as typeof providerConnectionIds[number])) throw new Error('PROVIDER_NOT_CONFIGURED');
    const savedConfig = (await loadProviderConfigs(providerConfigPath))[connectionId as typeof providerConnectionIds[number]];
    const adapter = await createProviderAdapterResolver({
      connectionId,
      config: savedConfig,
      environment: { baseUrl: process.env.DESIGNHUB_PROVIDER_BASE_URL, apiKey: process.env.DESIGNHUB_PROVIDER_API_KEY },
      getCredential: async (account) => credentialStore.getCredential?.(account) ?? null,
      onImageResponse,
      onProviderRequest,
    })();
    return {
      ...adapter,
      analyzeVision: async (request: VisionRequest, signal?: AbortSignal) => {
        const images = await Promise.all(request.images.map(async (image) => {
          const normalized = await abortable(signal, async () => normalizeImage(await generatedImageBytes(image, signal)));
          return { base64: Buffer.from(normalized.bytes).toString('base64'), mimeType: normalized.mimeType };
        }));
        signal?.throwIfAborted();
        return adapter.analyzeVision({ ...request, images }, signal);
      },
    };
  };

  return createAgentTaskService({
    runtime,
    saveCheckpoint: checkpoints.save,
    loadCheckpoint: checkpoints.load,
    loadImageDimensions,
    normalizeDesignGenerationResult: async (size, image, providerCanvas, signal) => {
      const normalized = await abortable(signal, () => normalizeProviderImageResults({ targetSize: size, providerCanvas }, [image], generatedImageBytes, signal));
      return normalized[0]!;
    },
    persistGeneratedImages: async ({ projectId, images }, signal) => {
      signal?.throwIfAborted();
      const items = await Promise.all(images.map(async (image, index) => {
        const generated = await generatedImageBytes(image, signal);
        signal?.throwIfAborted();
        const extension = generated.mimeType === 'image/jpeg' ? 'jpg' : generated.mimeType === 'image/webp' ? 'webp' : 'png';
        return { name: `generated-${index + 1}.${extension}`, mimeType: generated.mimeType, data: generated.bytes };
      }));
      signal?.throwIfAborted();
      const imported = await assetStore.importAssets({ libraryId: workspace.library.libraryId, projectId, items });
      signal?.throwIfAborted();
      const failures = imported.filter((result) => result.status === 'error');
      if (failures.length > 0) throw new Error(failures[0].error);
      return imported.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success').map((result) => result.asset.id);
    },
    persistProjectDesigns: async ({ projectId, designs }, signal) => {
      signal?.throwIfAborted();
      await projectStore.addProjectDesigns({ libraryId: workspace.library.libraryId, projectId, designs });
    },
    persistDesignerArtwork: async ({ images }, signal) => {
      const generated = await Promise.all(images.map((image) => generatedImageBytes(image, signal)));
      signal?.throwIfAborted();
      const saved = await Promise.all(generated.map((image) => saveDesignerArtwork(
        workspace,
        workspace.library.libraryId,
        `artwork-${randomUUID()}`,
        image.bytes,
        image.mimeType,
      )));
      return saved.map((item) => item.artworkId);
    },
    prepareVisionImage: async (image, signal) => {
      const bytes = new Uint8Array(await abortable(signal, () => image.arrayBuffer()));
      const normalized = await abortable(signal, () => normalizeImage({ bytes, mimeType: image.type || 'image/png' }));
      return new Blob([new Uint8Array(normalized.bytes).buffer], { type: normalized.mimeType });
    },
    loadSourceImage: async ({ projectId, assetId }, signal) => {
      const image = await loadManagedProviderImage(projectId, assetId, false, signal);
      return image ? new Blob([new Uint8Array(image.bytes).buffer as ArrayBuffer], { type: image.mimeType }) : null;
    },
    loadMaskImage: async ({ projectId, assetId }, signal) => {
      const image = await loadManagedProviderImage(projectId, assetId, false, signal);
      return image ? new Blob([new Uint8Array(image.bytes).buffer as ArrayBuffer], { type: image.mimeType }) : null;
    },
    prepareImageEdit: async (input, signal) => abortable(signal, async () => {
      const threshold = await loadProviderImageCompressionThresholdMb(workspace);
      signal?.throwIfAborted();
      return prepareProviderImageEdit(input, threshold);
    }),
    normalizeImageResult: async (input, images, signal) => abortable(signal, async () => {
      const normalized = await normalizeProviderImageResults(input, images, generatedImageBytes, signal);
      // Recovery must retain bytes even if the provider's temporary URL expires before a save retry.
      return Promise.all(normalized.map(async (image) => {
        if (image.base64) return image;
        const generated = await generatedImageBytes(image, signal);
        signal?.throwIfAborted();
        return { base64: Buffer.from(generated.bytes).toString('base64'), mimeType: generated.mimeType };
      }));
    }),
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
        const generated = await generatedImageBytes(image, signal);
        signal?.throwIfAborted();
        const metadata = await sharp(Buffer.from(generated.bytes), { animated: false }).metadata();
        if (input.tool === 'remove-background' && !metadata.hasAlpha) throw new Error('TRANSPARENCY_REQUIRED');
        if (expectedSize && (metadata.width !== expectedSize.width || metadata.height !== expectedSize.height)) throw new Error('RESULT_DIMENSIONS_INVALID');
      }
      if (input.tool === 'remove-watermark') {
        const adapter = await abortable(signal, () => resolveAdapter(input.connectionId));
        signal?.throwIfAborted();
        if (!adapter.analyzeVision) throw new Error('WATERMARK_VERIFICATION_FAILED');
        const threshold = await loadProviderImageCompressionThresholdMb(workspace);
        await withDeadline(signal, 90_000, 'WATERMARK_VERIFICATION_FAILED', (child) => verifyWatermarkRemoval(images, generatedImageBytes, adapter.analyzeVision!, child, threshold));
      }
    },
    persistConversationAttachments: async ({ projectId, attachments }, signal) => {
      signal?.throwIfAborted();
      const imported = await assetStore.importAssets({
        libraryId: workspace.library.libraryId,
        projectId,
        items: attachments.map((attachment) => ({ name: attachment.name, mimeType: attachment.mimeType, data: attachment.bytes, metadata: { purpose: 'conversation-reference' } })),
      });
      signal?.throwIfAborted();
      const failures = imported.filter((result) => result.status === 'error');
      if (failures.length > 0) throw new Error(failures[0].error);
      return imported.filter((result): result is Extract<typeof result, { status: 'success' }> => result.status === 'success').map((result) => result.asset.id);
    },
    loadContextImage: async ({ projectId, assetId }, signal) => {
      const image = await loadManagedProviderImage(projectId, assetId, true, signal);
      return image ? { name: image.name, mimeType: image.mimeType, bytes: image.bytes } : null;
    },
    resolveDesignContext: async ({ input, attachmentAssetIds }, signal) => {
      signal?.throwIfAborted();
      if (!input.projectId || !input.libraryId) throw new Error('DESIGN_CONTEXT_BINDING_REQUIRED');
      const metadata = await projectStore.getProjectMetadata(input.projectId);
      signal?.throwIfAborted();
      if (!metadata || metadata.workspaceId !== input.libraryId) throw new Error('PROJECT_NOT_FOUND');
      const currentImageAssetIds = (metadata.designs ?? []).map((design) => design.assetId);
      const firstDesign = metadata.designs?.[0];
      const sourceId = attachmentAssetIds[0] ?? input.referencedAssetIds?.[0] ?? firstDesign?.assetId;
      const originalSize = sourceId ? await loadImageDimensions({ projectId: input.projectId, assetId: sourceId }, signal) : null;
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

const libraryServices = new WeakMap<ProjectLibraryHandle, Promise<AgentTaskService>>();
/** Configuration is read per execution; changing it never replaces task ownership. */
export const createAgentTaskServiceForLibrary = (dependencies: TaskServiceFactoryDependencies): Promise<AgentTaskService> => {
  const existing = libraryServices.get(dependencies.workspace);
  if (existing) return existing;
  const pending = createLibraryService(dependencies).catch((error: unknown) => { libraryServices.delete(dependencies.workspace); throw error; });
  libraryServices.set(dependencies.workspace, pending);
  return pending;
};
