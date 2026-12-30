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
  it('forwards cancellation to result downloads and releases a blocked normalization', async () => {
    const controller = new AbortController();
    const loader = vi.fn(async () => new Promise<{ bytes: Uint8Array; mimeType: string }>(() => undefined));
    const pending = taskServiceFactory.normalizeProviderImageResults({ targetSize: { width: 100, height: 100 } }, [{ url: 'https://example.test/result.png' }], loader, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(loader).toHaveBeenCalledWith({ url: 'https://example.test/result.png' }, controller.signal));
    controller.abort();
    await rejected;
  });
  it('accepts a small generated aspect rounding error without clipping content and keeps the exact target size', async () => {
    const bytes = await sharp({ create: { width: 1600, height: 608, channels: 4, background: '#336699' } }).png().toBuffer();
    const images = await taskServiceFactory.normalizeProviderImageResults({ targetSize: { width: 1611, height: 603 } }, [{ base64: bytes.toString('base64') }], async () => ({ bytes, mimeType: 'image/png' }));
    expect(await sharp(Buffer.from(images[0]!.base64!, 'base64')).metadata()).toMatchObject({ width: 1611, height: 603 });
  });

  it.each(['expand', 'replace-background'] as const)('retains the bytes from the first download when %s already matches the target', async (tool) => {
    const bytes = await sharp({ create: { width: 40, height: 60, channels: 3, background: 'navy' } }).jpeg().toBuffer();
    const loadImage = vi.fn(async () => ({ bytes, mimeType: 'image/jpeg' }));
    const result = await taskServiceFactory.normalizeProviderImageResults(
      { tool, toolParams: { width: 40, height: 60 }, projectDesign: { width: 40, height: 60 } },
      [{ url: 'https://example.test/signed-result' }],
      loadImage,
    );
    expect(loadImage).toHaveBeenCalledOnce();
    expect(result).toEqual([{ base64: bytes.toString('base64'), mimeType: 'image/jpeg' }]);
  });

  it('records both target and returned dimensions for a clearly wrong result', async () => {
    const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: '#336699' } }).png().toBuffer();
    await expect(taskServiceFactory.normalizeProviderImageResults({ targetSize: { width: 1611, height: 603 } }, [{ base64: bytes.toString('base64') }], async () => ({ bytes, mimeType: 'image/png' }))).rejects.toMatchObject({ message: 'RESULT_ASPECT_RATIO_INVALID', diagnostic: { expectedWidth: 1611, expectedHeight: 603, actualWidth: 1024, actualHeight: 1024 } });
  });

  it('fits a transparent cutout to the output canvas without cropping its foreground', async () => {
    const bytes = await sharp({ create: { width: 12, height: 6, channels: 4, background: '#00000000' } })
      .composite([{ input: { create: { width: 10, height: 4, channels: 4, background: '#336699' } }, left: 1, top: 1 }]).png().toBuffer();
    const [result] = await taskServiceFactory.normalizeProviderImageResults({ tool: 'remove-background', projectDesign: { width: 12, height: 12 } },
      [{}], async () => ({ bytes, mimeType: 'image/png' }));
    const { data, info } = await sharp(Buffer.from(result!.base64!, 'base64')).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 12, height: 12, channels: 4 });
    expect(data.filter((_, index) => index % 4 === 3 && data[index] === 255)).toHaveLength(40);
    expect(data[3]).toBe(0);
  });

  it('normalizes a general edit to its saved project canvas dimensions', async () => {
    const bytes = await sharp({ create: { width: 14, height: 14, channels: 4, background: '#33669980' } }).png().toBuffer();
    const [result] = await taskServiceFactory.normalizeProviderImageResults({ projectDesign: { width: 12, height: 12 } },
      [{}], async () => ({ bytes, mimeType: 'image/png' }));
    expect(await sharp(Buffer.from(result!.base64!, 'base64')).metadata()).toMatchObject({ width: 12, height: 12, hasAlpha: true });
  });

  it.each([3, 4] as const)('rejects an opaque cutout before adding transparent padding (%s channels)', async (channels) => {
    const bytes = await sharp({ create: { width: 12, height: 6, channels, background: '#336699' } }).png().toBuffer();
    await expect(taskServiceFactory.normalizeProviderImageResults({ tool: 'remove-background', projectDesign: { width: 12, height: 12 } },
      [{}], async () => ({ bytes, mimeType: 'image/png' }))).rejects.toThrow('TRANSPARENCY_REQUIRED');
  });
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

  it('uses the source canvas when a transparent cutout has no explicit target size', async () => {
    const source = new Uint8Array(await sharp({
      create: { width: 4, height: 8, channels: 3, background: '#336699' },
    }).png().toBuffer());
    const sourceBlob = { arrayBuffer: async () => source.buffer } as unknown as Blob;
    const result = new Uint8Array(await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 30, g: 40, b: 50, alpha: 0.5 } },
    }).png().toBuffer());
    const original = { base64: Buffer.from(result).toString('base64'), mimeType: 'image/png' };

    const [normalized] = await taskServiceFactory.normalizeProviderImageResults(
      { tool: 'remove-background', image: sourceBlob },
      [original],
      async () => ({ bytes: result, mimeType: 'image/png' }),
    );
    expect(await sharp(Buffer.from(normalized!.base64!, 'base64')).metadata()).toMatchObject({ width: 4, height: 8, hasAlpha: true });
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

it.each([{ width: 1611, height: 603 }, { width: 1280, height: 2005 }])('restores the original drawing size from the prepared provider request (%j)', async ({ width, height }) => {
  const bytes = await sharp({ create: { width, height, channels: 4, background: '#336699' } }).png().toBuffer();
  const prepared = await taskServiceFactory.prepareProviderImageEdit({ projectId: 'project', connectionId: 'images', prompt: 'Adjust the title colors', image: new NodeBlob([new Uint8Array(bytes).buffer]) as unknown as Blob, size: `${width}x${height}` });
  expect(prepared.size).toBe(width > height ? '1536x1024' : '1024x1536');
  expect(prepared.providerCanvas).toBeDefined();
  const sent = Buffer.from(await prepared.image.arrayBuffer());
  expect(await sharp(sent).metadata()).toMatchObject(width > height ? { width: 1536, height: 1024 } : { width: 1024, height: 1536 });
  const restored = await taskServiceFactory.normalizeProviderImageResults(prepared, [{ base64: sent.toString('base64') }], async () => ({ bytes: sent, mimeType: 'image/png' }));
  const result = await sharp(Buffer.from(restored[0]!.base64!, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(result.info).toMatchObject({ width, height });
  for (const offset of [0, Math.floor(width * height / 2) * 4, (width * height - 1) * 4]) {
    expect([...result.data.subarray(offset, offset + 4)]).toEqual([51, 102, 153, 255]);
  }
});

it('keeps the source and mask in the same provider frame and preserves protected source pixels', async () => {
  const width = 80;
  const height = 160;
  const source = await sharp({ create: { width, height, channels: 3, background: '#123456' } }).png().toBuffer();
  const mask = rasterizeMask({ width, height, shapes: [{ kind: 'rectangle', region: { x: 0, y: 0, width: 20, height } }] });
  const prepared = await taskServiceFactory.prepareProviderImageEdit({
    projectId: 'project', connectionId: 'images', prompt: 'Brighten the left background',
    image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob,
    mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob,
    size: `${width}x${height}`,
  });
  const frame = prepared.providerCanvas!;
  const maskAlpha = await sharp(Buffer.from(await prepared.mask!.arrayBuffer())).extractChannel('alpha').raw().toBuffer({ resolveWithObject: true });
  expect(maskAlpha.info).toMatchObject({ width: frame.width, height: frame.height });
  const firstRow = (frame.top + 10) * frame.width;
  expect(maskAlpha.data[firstRow + frame.left - 1]).toBe(255);
  expect(maskAlpha.data[firstRow + frame.left + 10]).toBe(0);
  const providerBytes = await sharp({ create: { width: frame.width, height: frame.height, channels: 3, background: '#fedcba' } }).png().toBuffer();
  const [restored] = await taskServiceFactory.normalizeProviderImageResults(prepared, [{ base64: providerBytes.toString('base64') }],
    async () => ({ bytes: providerBytes, mimeType: 'image/png' }));
  const result = await sharp(Buffer.from(restored!.base64!, 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(result.info).toMatchObject({ width, height });
  expect([...result.data.subarray(0, 4)]).toEqual([254, 220, 186, 255]);
  expect([...result.data.subarray(40 * 4, 41 * 4)]).toEqual([18, 52, 86, 255]);
});

it('keeps provider source and mask aligned while retaining original raster dimensions', async () => {
  const source = await sharp({ create: { width: 3000, height: 4500, channels: 3, background: '#123456' } }).png().toBuffer();
  const mask = rasterizeMask({ width: 3000, height: 4500, shapes: [{ kind: 'rectangle', region: { x: 0, y: 0, width: 1500, height: 2250 } }] });
  const input = { projectId: 'project', connectionId: 'provider', prompt: 'Remove watermark', tool: 'remove-watermark' as const, image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob };
  const prepared = await taskServiceFactory.prepareProviderImageEdit(input);
  expect(prepared.size).toBe('4500x4500');
  expect(prepared.originalImage).toBe(input.image);
  expect(prepared.originalMask).toBe(input.mask);
  const imageMeta = await sharp(Buffer.from(await prepared.image.arrayBuffer())).metadata();
  const maskMeta = await sharp(Buffer.from(await prepared.mask!.arrayBuffer())).metadata();
  expect([imageMeta.width, imageMeta.height]).toEqual([4500, 4500]);
  expect(prepared.providerCanvas).toMatchObject({ contentWidth: 3000, contentHeight: 4500, left: 750, top: 0 });
  expect([maskMeta.width, maskMeta.height]).toEqual([4500, 4500]);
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


it('restores every protected source pixel for a masked general edit including source alpha', async () => {
  const source = await sharp({ create: { width: 12, height: 12, channels: 4, background: { r: 18, g: 52, b: 86, alpha: 0.5 } } }).png().toBuffer();
  const edited = await sharp({ create: { width: 12, height: 12, channels: 4, background: '#abcdef' } }).png().toBuffer();
  const mask = rasterizeMask({ width: 12, height: 12, shapes: [{ kind: 'rectangle', region: { x: 4, y: 4, width: 4, height: 4 } }] });
  const input = { image: new NodeBlob([new Uint8Array(source).buffer]) as unknown as Blob, mask: new NodeBlob([new Uint8Array(mask.bytes).buffer]) as unknown as Blob, size: '12x12' };
  const result = await taskServiceFactory.normalizeProviderImageResults(input, [{ base64: edited.toString('base64'), mimeType: 'image/png' }], async () => ({ bytes: edited, mimeType: 'image/png' }));
  const original = await sharp(source).ensureAlpha().raw().toBuffer();
  const actual = await sharp(Buffer.from(result[0]!.base64!, 'base64')).ensureAlpha().raw().toBuffer();
  for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) {
    const offset = (y * 12 + x) * 4;
    if (x < 4 || x >= 8 || y < 4 || y >= 8) expect([...actual.subarray(offset, offset + 4)]).toEqual([...original.subarray(offset, offset + 4)]);
  }
  expect([...actual.subarray((5 * 12 + 5) * 4, (5 * 12 + 5) * 4 + 4)]).toEqual([171, 205, 239, 255]);
});
