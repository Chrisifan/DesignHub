import type { GeneratedImage } from '../features/providers/adapter';
import sharp from 'sharp';
import { abortable } from '../features/tasks/cancellation';
import { withDeadline } from '../features/agent/execution-policy';

export type GeneratedImageDownloadDiagnostic = {
  host?: string;
  causeName?: string;
  causeCode?: string;
  phase?: 'headers' | 'body';
  receivedBytes?: number;
  contentLength?: number;
};

const safeToken = (value: unknown): string | undefined => typeof value === 'string'
  && /^[A-Z0-9_-]{1,64}$/u.test(value)
  ? value
  : undefined;

const downloadDiagnostic = (url: string, cause: unknown): GeneratedImageDownloadDiagnostic => {
  let host: string | undefined;
  try {
    host = new URL(url).hostname.slice(0, 253);
  } catch {
    host = undefined;
  }
  const record = cause && typeof cause === 'object' ? cause as Record<string, unknown> : {};
  const nested = record.cause && typeof record.cause === 'object' ? record.cause as Record<string, unknown> : record;
  const causeName = safeToken(typeof record.name === 'string' ? record.name.toUpperCase() : undefined);
  const causeCode = safeToken(nested.code) ?? safeToken(record.code);
  return {
    ...(host ? { host } : {}),
    ...(causeName ? { causeName } : {}),
    ...(causeCode ? { causeCode } : {}),
  };
};

const timeoutCode = 'GENERATED_IMAGE_DOWNLOAD_TIMEOUT';
const maxTransferWindows = 5;
const binaryImageTypes: Partial<Record<string, string>> = {
  png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heif: 'image/heif',
};

const downloadGeneratedImage = async (
  image: GeneratedImage,
  fetcher: typeof fetch,
  signal: AbortSignal,
  received: Pick<GeneratedImageDownloadDiagnostic, 'phase' | 'receivedBytes' | 'contentLength'>,
  recordActivity: () => void,
): Promise<{ bytes: Uint8Array; mimeType: string }> => {
  signal.throwIfAborted();
  if (image.base64) {
    const dataUrl = image.base64.match(/^data:([^;,]+);base64,(.*)$/su);
    const encoded = dataUrl ? dataUrl[2].replace(/\s+/gu, '') : image.base64.replace(/\s+/gu, '');
    const fromBase64 = Buffer.from(encoded, 'base64');
    if (fromBase64.length > 0) {
      const mimeType = image.mimeType ?? (dataUrl?.[1].toLowerCase() || 'image/png');
      return { bytes: new Uint8Array(fromBase64), mimeType };
    }
  }
  if (!image.url) throw new Error('GENERATED_IMAGE_EMPTY');

  const download = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await abortable(signal, operation); }
    catch (cause) {
      signal.throwIfAborted();
      throw Object.assign(new Error('GENERATED_IMAGE_URL_FETCH_FAILED'), {
        diagnostic: { ...downloadDiagnostic(image.url!, cause), ...received },
      });
    }
  };
  const response = await download(() => fetcher(image.url!, { signal }));
  recordActivity();
  const mimeType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  const genericBinary = !mimeType || mimeType === 'application/octet-stream';
  if (!response.ok || !genericBinary && !mimeType.startsWith('image/')) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(response.ok ? 'GENERATED_IMAGE_URL_NOT_IMAGE' : `GENERATED_IMAGE_URL_HTTP_${response.status}`);
  }
  received.phase = 'body';
  const length = Number(response.headers.get('content-length'));
  if (Number.isSafeInteger(length) && length > 0) received.contentLength = length;
  const bytes = await download(async () => {
    if (!response.body) return new Uint8Array(await response.arrayBuffer());
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    let complete = false;
    try {
      while (true) {
        const { done, value } = await abortable(signal, () => reader.read());
        if (done) { complete = true; break; }
        if (value.byteLength === 0) continue;
        chunks.push(value);
        size += value.byteLength;
        received.receivedBytes = size;
        recordActivity();
      }
      const bytes = Buffer.concat(chunks, size);
      return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    } finally {
      if (!complete) void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  });
  if (bytes.byteLength === 0) throw new Error('GENERATED_IMAGE_URL_EMPTY');
  if (!genericBinary) return { bytes, mimeType };
  const metadata = await sharp(bytes).metadata().catch(() => undefined);
  const detectedType = metadata?.format && binaryImageTypes[metadata.format];
  if (!detectedType) throw new Error('GENERATED_IMAGE_URL_NOT_IMAGE');
  return { bytes, mimeType: detectedType };
};

export const generatedImageBytes = async (image: GeneratedImage, fetcher: typeof fetch = fetch, signal?: AbortSignal, idleMs = 120_000): Promise<{ bytes: Uint8Array; mimeType: string }> => {
  const received: Pick<GeneratedImageDownloadDiagnostic, 'phase' | 'receivedBytes' | 'contentLength'> = { phase: 'headers', receivedBytes: 0 };
  const idle = new AbortController();
  const transferSignal = signal ? AbortSignal.any([signal, idle.signal]) : idle.signal;
  let timer: ReturnType<typeof setTimeout>;
  const recordActivity = () => {
    clearTimeout(timer);
    timer = setTimeout(() => idle.abort(new Error(timeoutCode)), idleMs);
  };
  recordActivity();
  try {
    // Cap the total time even when an endpoint keeps the response alive with sparse chunks.
    return await withDeadline(transferSignal, idleMs * maxTransferWindows, timeoutCode,
      child => downloadGeneratedImage(image, fetcher, child, received, recordActivity));
  } catch (error) {
    if (!signal?.aborted && error instanceof Error && error.message === timeoutCode && image.url) {
      throw Object.assign(error, { diagnostic: { ...downloadDiagnostic(image.url, undefined), ...received } });
    }
    throw error;
  } finally { clearTimeout(timer!); }
};
