import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import sharp from 'sharp';
import { Blob as NodeBlob } from 'node:buffer';
import { rasterizeMask } from '../../features/image-tools/mask-rasterizer';
import * as taskServiceFactory from './task-service-factory';
import { createAgentTaskService } from '../../features/agent/task-service';
import { createTaskRuntime } from '../../features/tasks/runtime';

beforeEach(() => vi.stubGlobal('Blob', NodeBlob));
afterEach(() => vi.unstubAllGlobals());

const { expectedImageResultSize } = taskServiceFactory;

describe('image task result dimensions', () => {
  it.each([
    { width: 633, height: 1125, valid: true },
    { width: 1125, height: 633, valid: false },
  ])('validates generated JPEG dimensions after applying EXIF orientation (%j)', async ({ width, height, valid }) => {
    const bytes = await sharp({ create: { width, height, channels: 3, background: '#336699' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const result = taskServiceFactory.normalizeProviderImageResults(
      { targetSize: { width: 1125, height: 633 } }, [{ base64: bytes.toString('base64'), mimeType: 'image/jpeg' }],
      async () => ({ bytes, mimeType: 'image/jpeg' }),
    );
    if (!valid) {
      await expect(result).rejects.toThrow('RESULT_ASPECT_RATIO_INVALID');
      return;
    }
    const normalized = await result;
    expect(await sharp(Buffer.from(normalized[0]!.base64!, 'base64')).metadata()).toMatchObject({ width: 1125, height: 633 });
  });

  it.each([
    { width: 1288, height: 1221, valid: false },
    { width: 2250, height: 1266, valid: true },
    { width: 1125, height: 633, valid: true },
  ])('validates generated design bytes against the requested landscape canvas (%j)', async ({ width, height, valid }) => {
    const bytes = await sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer();
    const result = taskServiceFactory.normalizeProviderImageResults(
      { targetSize: { width: 1125, height: 633 } }, [{ url: 'https://example.test/result.png' }],
      async () => ({ bytes, mimeType: 'image/png' }),
    );
    if (!valid) {
      await expect(result).rejects.toThrow('RESULT_ASPECT_RATIO_INVALID');
      return;
    }
    const normalized = await result;
    expect(normalized[0]?.base64).toBeTruthy();
    expect(await sharp(Buffer.from(normalized[0]!.base64!, 'base64')).metadata()).toMatchObject({ width: 1125, height: 633 });
  });

  it.each(['remove-background', 'replace-background', 'remove-watermark', 'inpaint'])('keeps %s at the original canvas size even when provider input was downscaled', (tool) => {
    expect(expectedImageResultSize({ tool, projectDesign: { width: 3000, height: 4500 } }, { width: 1365, height: 2048 })).toEqual({ width: 3000, height: 4500 });
  });

  it('validates local resize against the requested raster size', () => {
    expect(expectedImageResultSize({ tool: 'resize', toolParams: { width: 640, height: 360 } }, { width: 800, height: 600 })).toEqual({ width: 640, height: 360 });
  });

  it.each(['replace-background', 'remove-watermark', 'inpaint', 'upscale', 'smart-crop'])('rejects a square %s result for a portrait target instead of stretching it', async (tool) => {
    const sourceBytes = await sharp({ create: { width: 4, height: 6, channels: 3, background: '#336699' } }).png().toBuffer();
    const result = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#cc6677' } }).png().toBuffer();
    await expect(taskServiceFactory.normalizeProviderImageResults({ tool, toolParams: { width: 4, height: 6 }, projectDesign: { width: 4, height: 6 }, image: new NodeBlob([new Uint8Array(sourceBytes).buffer]) as unknown as Blob }, [{ base64: result.toString('base64') }], async () => ({ bytes: result, mimeType: 'image/png' }))).rejects.toThrow('RESULT_ASPECT_RATIO_INVALID');
  });

  it('normalizes a same-aspect watermark result without changing pixels outside the mask', async () => {
    const source = await sharp({ create: { width: 4, height: 6, channels: 4, background: '#123456' } }).png().toBuffer();
    const result = await sharp({ create: { width: 8, height: 12, channels: 4, background: '#abcdef' } }).png().toBuffer();
    const mask = rasterizeMask({ width: 4, height: 6, shapes: [{ kind: 'rectangle', region: { x: 1, y: 2, width: 2, height: 2 } }] });
    const images = await taskServiceFactory.normalizeProviderImageResults({ tool: 'remove-watermark', image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob, projectDesign: { width: 4, height: 6 } } as never, [{ base64: result.toString('base64') }], async () => ({ bytes: result, mimeType: 'image/png' }));
    const { data, info } = await sharp(Buffer.from(images[0]!.base64!, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([4, 6]);
    expect([...data.subarray(0, 4)]).toEqual([18, 52, 86, 255]);
    expect([...data.subarray((2 * 4 + 1) * 4, (2 * 4 + 1) * 4 + 4)]).toEqual([171, 205, 239, 255]);
  });

  it('requires expanded results to match the finalized target canvas size', () => {
    expect(expectedImageResultSize({
      tool: 'expand',
      toolParams: { mode: 'original-scene', top: 100, right: 100, bottom: 100, left: 100 },
      projectDesign: { width: 4200, height: 3200 },
    }, { width: 2048, height: 1561 })).toEqual({ width: 4200, height: 3200 });
  });

  it('still verifies exact dimensions for tools that promise an exact raster size', () => {
    expect(expectedImageResultSize({
      tool: 'smart-crop',
      toolParams: { width: 1200, height: 800 },
    }, { width: 2048, height: 1561 })).toEqual({ width: 1200, height: 800 });
  });

  it('keeps background removal locked to the source raster dimensions', () => {
    expect(expectedImageResultSize({ tool: 'remove-background' }, { width: 2048, height: 1561 }))
      .toEqual({ width: 2048, height: 1561 });
  });

  it('normalizes a same-aspect background removal result to the source size without discarding transparency', async () => {
    const normalize = (taskServiceFactory as unknown as {
      normalizeProviderImageResults?: (
        input: { tool: string; image: Blob },
        images: Array<{ base64: string; mimeType: string }>,
        loader: (image: { base64: string; mimeType: string }) => Promise<{ bytes: Uint8Array; mimeType: string }>,
      ) => Promise<Array<{ base64?: string; mimeType?: string }>>;
    }).normalizeProviderImageResults;
    expect(normalize).toBeTypeOf('function');
    if (!normalize) return;
    const source = new Uint8Array(await sharp({
      create: { width: 4, height: 8, channels: 3, background: '#336699' },
    }).png().toBuffer());
    const sourceBlob = { arrayBuffer: async () => source.buffer } as unknown as Blob;
    const result = new Uint8Array(await sharp({
      create: { width: 2, height: 4, channels: 4, background: { r: 30, g: 40, b: 50, alpha: 0.5 } },
    }).png().toBuffer());
    const original = { base64: Buffer.from(result).toString('base64'), mimeType: 'image/png' };

    const normalized = await normalize(
      { tool: 'remove-background', image: sourceBlob },
      [original],
      async () => ({ bytes: result, mimeType: 'image/png' }),
    );

    const metadata = await sharp(Buffer.from(normalized[0]?.base64 ?? '', 'base64')).metadata();
    expect(normalized[0]?.mimeType).toBe('image/png');
    expect(metadata).toMatchObject({ width: 4, height: 8, hasAlpha: true });
  });

  it('rejects a background removal result with a different aspect ratio', async () => {
    const normalize = (taskServiceFactory as unknown as {
      normalizeProviderImageResults?: (
        input: { tool: string; image: Blob },
        images: Array<{ base64: string; mimeType: string }>,
        loader: (image: { base64: string; mimeType: string }) => Promise<{ bytes: Uint8Array; mimeType: string }>,
      ) => Promise<Array<{ base64?: string; mimeType?: string }>>;
    }).normalizeProviderImageResults;
    if (!normalize) return;
    const source = new Uint8Array(await sharp({
      create: { width: 4, height: 8, channels: 3, background: '#336699' },
    }).png().toBuffer());
    const sourceBlob = { arrayBuffer: async () => source.buffer } as unknown as Blob;
    const result = new Uint8Array(await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 30, g: 40, b: 50, alpha: 0.5 } },
    }).png().toBuffer());
    const original = { base64: Buffer.from(result).toString('base64'), mimeType: 'image/png' };

    await expect(normalize(
      { tool: 'remove-background', image: sourceBlob },
      [original],
      async () => ({ bytes: result, mimeType: 'image/png' }),
    )).rejects.toThrow('RESULT_ASPECT_RATIO_INVALID');
  });

  it('uses the frozen expansion size when retry input no longer has project design metadata', () => {
    expect(expectedImageResultSize({
      tool: 'expand',
      size: '1356x1718',
      toolParams: { mode: 'original-scene', top: 135, right: 135, bottom: 135, left: 135 },
    }, { width: 1356, height: 1718 })).toEqual({ width: 1356, height: 1718 });
  });

  it('normalizes only an expanded provider result to the frozen target size', async () => {
    const normalize = (taskServiceFactory as unknown as {
      normalizeProviderImageResults?: (
        input: { tool: string; size: string },
        images: Array<{ base64: string; mimeType: string }>,
        loader: (image: { base64: string; mimeType: string }) => Promise<{ bytes: Uint8Array; mimeType: string }>,
      ) => Promise<Array<{ base64?: string; mimeType?: string }>>;
    }).normalizeProviderImageResults;
    expect(normalize).toBeTypeOf('function');
    if (!normalize) return;
    const providerBytes = new Uint8Array(await sharp({
      create: { width: 4, height: 4, channels: 3, background: '#336699' },
    }).jpeg().toBuffer());
    const original = { base64: Buffer.from(providerBytes).toString('base64'), mimeType: 'image/jpeg' };

    const normalized = await normalize(
      { tool: 'expand', size: '2x4' },
      [original],
      async () => ({ bytes: providerBytes, mimeType: 'image/jpeg' }),
    );

    expect(normalized[0]?.mimeType).toBe('image/png');
    const metadata = await sharp(Buffer.from(normalized[0]?.base64 ?? '', 'base64')).metadata();
    expect(metadata).toMatchObject({ width: 2, height: 4 });
  });
});

it('keeps provider source and mask aligned while retaining original raster dimensions', async () => {
  const source = await sharp({ create: { width: 3000, height: 4500, channels: 3, background: '#123456' } }).png().toBuffer();
  const mask = rasterizeMask({ width: 3000, height: 4500, shapes: [{ kind: 'rectangle', region: { x: 0, y: 0, width: 1500, height: 2250 } }] });
  const input = { projectId: 'project', connectionId: 'provider', prompt: 'Remove watermark', tool: 'remove-watermark' as const, image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob };
  const prepared = await taskServiceFactory.prepareProviderImageEdit(input);
  expect(prepared.size).toBe('2048x2048');
  expect(prepared.originalImage).toBe(input.image);
  expect(prepared.originalMask).toBe(input.mask);
  const imageMeta = await sharp(Buffer.from(await prepared.image.arrayBuffer())).metadata();
  const maskMeta = await sharp(Buffer.from(await prepared.mask!.arrayBuffer())).metadata();
  expect([imageMeta.width, imageMeta.height]).toEqual([2048, 2048]);
  expect(prepared.providerCanvas).toMatchObject({ contentWidth: 1365, contentHeight: 2048, left: 341, top: 0 });
  expect([maskMeta.width, maskMeta.height]).toEqual([2048, 2048]);
});

it('rejects an original mask with different dimensions instead of stretching its regions', async () => {
  const source = await sharp({ create: { width: 8, height: 12, channels: 4, background: '#123456' } }).png().toBuffer();
  const mask = rasterizeMask({ width: 8, height: 8, shapes: [{ kind: 'rectangle', region: { x: 1, y: 1, width: 2, height: 2 } }] });
  await expect(taskServiceFactory.prepareProviderImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'Remove', tool: 'remove-watermark', image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob })).rejects.toThrow('MASK_DIMENSIONS_INVALID');
});

for (const verdict of ['remaining', 'clean', 'invalid', 'unavailable'] as const) {
  it(`only commits a watermark result after verification: ${verdict}`, async () => {
    const bytes = await sharp({ create: { width: 8, height: 12, channels: 3, background: '#123456' } }).png().toBuffer();
    const persist = vi.fn(async () => ['output']);
    const runtime = createTaskRuntime();
    const analyzeVision = vi.fn(async () => {
      if (verdict === 'unavailable') throw new Error('network');
      return { text: verdict === 'clean' ? '{"regions":[]}' : verdict === 'invalid' ? 'not-json' : '{"regions":[{"x":0.1,"y":0.2,"width":0.2,"height":0.1}]}', cost: null };
    });
    const service = createAgentTaskService({
      runtime,
      resolveAdapter: async () => ({ chat: async () => ({ text: '', cost: null }), editImage: async () => ({ images: [{ base64: bytes.toString('base64') }], cost: null }) }),
      validateImageResult: async (_input, images) => taskServiceFactory.verifyWatermarkRemoval(images, async () => ({ bytes, mimeType: 'image/png' }), analyzeVision),
      persistGeneratedImages: persist,
    });
    const task = await service.submitImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'Remove', tool: 'remove-watermark', toolParams: { rightsConfirmed: 'confirmed' }, image: new NodeBlob([new Uint8Array(bytes).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(bytes).buffer]) as unknown as Blob });
    await service.flush();
    if (verdict === 'clean') {
      expect(service.getTask(task.id)?.state).toBe('completed');
      expect(persist).toHaveBeenCalledOnce();
    } else {
      expect(service.getTask(task.id)).toMatchObject({ state: 'failed', errorCode: verdict === 'remaining' ? 'WATERMARK_REMOVAL_INCOMPLETE' : 'WATERMARK_VERIFICATION_FAILED' });
      expect(persist).not.toHaveBeenCalled();
    }
  });
}

it('round trips a portrait watermark edit through a square provider canvas without stretching or moving pixels', async () => {
  const source = await sharp({ create: { width: 6, height: 10, channels: 4, background: '#123456' } })
    .composite([{ input: { create: { width: 2, height: 2, channels: 4, background: '#cc3344' } }, left: 0, top: 0 }]).png().toBuffer();
  const mask = rasterizeMask({ width: 6, height: 10, shapes: [{ kind: 'rectangle', region: { x: 2, y: 4, width: 2, height: 2 } }] });
  const prepared = await taskServiceFactory.prepareProviderImageEdit({ projectId: 'project', connectionId: 'provider', prompt: 'Remove watermark', tool: 'remove-watermark', image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob });
  expect(prepared.size).toBe('1024x1024');
  expect(prepared.providerCanvas).toEqual({ width: 1024, height: 1024, left: 509, top: 507, contentWidth: 6, contentHeight: 10 });
  const sent = Buffer.from(await prepared.image.arrayBuffer());
  const { data: maskPixels, info } = await sharp(Buffer.from(await prepared.mask!.arrayBuffer())).raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([1024, 1024]);
  expect(maskPixels[3]).toBe(255);
  expect(maskPixels[((507 + 4) * 1024 + 509 + 2) * 4 + 3]).toBe(0);
  const edited = await sharp(sent).composite([{ input: { create: { width: 2, height: 2, channels: 4, background: '#abcdef' } }, left: 511, top: 511 }]).png().toBuffer();
  const images = await taskServiceFactory.normalizeProviderImageResults(prepared, [{ base64: edited.toString('base64') }], async () => ({ bytes: edited, mimeType: 'image/png' }));
  const { data, info: output } = await sharp(Buffer.from(images[0]!.base64!, 'base64')).raw().toBuffer({ resolveWithObject: true });
  expect([output.width, output.height]).toEqual([6, 10]);
  expect([...data.subarray(0, 4)]).toEqual([204, 51, 68, 255]);
  expect([...data.subarray((4 * 6 + 2) * 4, (4 * 6 + 2) * 4 + 4)]).toEqual([171, 205, 239, 255]);
  expect([...data.subarray((9 * 6 + 5) * 4, (9 * 6 + 5) * 4 + 4)]).toEqual([18, 52, 86, 255]);
});
