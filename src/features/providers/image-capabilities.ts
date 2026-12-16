import type { ImageEditRequest, ImageRequest, ImageResponse } from './adapter';
import type { ImageTransport, ProviderImageCapability } from './config';

/** Only exact, deployment-specific declarations can opt a model into background storage or idempotency. */
export type ImageModelCapabilities = {
  generation?: boolean;
  editing?: boolean;
  mask?: boolean;
  transparency?: boolean;
  maxWidth?: number;
  maxHeight?: number;
  maxBytes?: number;
  maxReferences?: number;
  maxCount?: number;
  background?: boolean;
  idempotency?: boolean;
};
export type ImageModelCatalog = Readonly<Record<string, ImageModelCapabilities>>;

export type ImageRemoteOperations = {
  scope: string;
  idempotency: boolean;
  /** Responses returns the result together with status in a single read. */
  retrieve?: (id: string, signal: AbortSignal) => Promise<ImageResponse>;
  cancel?: (id: string, signal: AbortSignal) => Promise<void>;
};
export type ResolveImageOperations = (capability: ProviderImageCapability, model?: string) => Promise<ImageRemoteOperations | undefined>;
export const validImageRemoteId = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/u.test(value);

export const normalizeImageModelCatalog = (input: unknown, transport: ImageTransport): ImageModelCatalog | null => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length > 200) return null;
  const entries = Object.entries(input);
  for (const [model, options] of entries) {
    if (!model || model !== model.trim() || model.length > 128 || /[\u0000-\u001f\u007f]/u.test(model)
      || !options || Array.isArray(options) || typeof options !== 'object') return null;
    for (const [key, value] of Object.entries(options)) {
      if (['generation', 'editing', 'mask', 'transparency', 'idempotency', 'background'].includes(key)) {
        if (typeof value !== 'boolean' || key === 'background' && value && transport !== 'responses') return null;
      } else if (!['maxWidth', 'maxHeight', 'maxBytes', 'maxReferences', 'maxCount'].includes(key)
        || !Number.isSafeInteger(value) || Number(value) < (key === 'maxReferences' ? 0 : 1)) return null;
    }
  }
  return Object.fromEntries(entries.map(([id, limits]) => [id, { ...limits }]));
};

export const imageCapabilityFailure = (
  request: ImageRequest | ImageEditRequest,
  limits: ImageModelCapabilities,
  transport: ImageTransport,
): string | undefined => {
  const edit = 'image' in request;
  const references = request.referenceImages ?? [];
  if (edit ? limits.editing === false : limits.generation === false) return 'IMAGE_MODEL_UNSUPPORTED';
  if (edit && request.mask && limits.mask === false) return 'MASK_UNSUPPORTED';
  if (request.requiresTransparency && limits.transparency === false) return 'TRANSPARENCY_UNSUPPORTED';
  if (limits.maxReferences !== undefined && references.length > limits.maxReferences) return 'REFERENCES_UNSUPPORTED';
  // Reference-guided generation goes to the Images edit endpoint.
  if (references.length && transport === 'images' && limits.editing === false) return 'IMAGE_MODEL_UNSUPPORTED';
  const count = edit ? 1 : request.count ?? 1;
  if (!Number.isSafeInteger(count) || count < 1 || count > (limits.maxCount ?? 10)) return 'IMAGE_COUNT_UNSUPPORTED';
  const size = /^(\d+)x(\d+)$/u.exec(request.size?.trim() ?? '');
  const exceeds = (value: number | undefined, limit: number | undefined) => value !== undefined
    && (!Number.isSafeInteger(value) || value < 1 || (limit !== undefined && value > limit));
  const bytes = references.reduce((n, image) => n + image.size, edit ? request.image.size + (request.mask?.size ?? 0) : 0);
  if (exceeds(request.width, limits.maxWidth) || exceeds(request.height, limits.maxHeight)
    || (size && (exceeds(Number(size[1]), limits.maxWidth) || exceeds(Number(size[2]), limits.maxHeight)))
    || exceeds(request.bytes, limits.maxBytes) || (limits.maxBytes !== undefined && bytes > limits.maxBytes)) return 'SIZE_UNSUPPORTED';
};
