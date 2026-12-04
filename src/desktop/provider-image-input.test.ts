import sharp from 'sharp';
import { expect, it } from 'vitest';

import { normalizeProviderImage } from './provider-image-input';

it('preserves a high-resolution JPEG below the size threshold', async () => {
  const source = new Uint8Array(await sharp({
    create: { width: 3072, height: 4096, channels: 3, background: '#7f634d' },
  }).jpeg({ quality: 95 }).toBuffer());

  const normalized = await normalizeProviderImage({ bytes: source, mimeType: 'image/jpeg' });
  const metadata = await sharp(Buffer.from(normalized.bytes)).metadata();

  expect(normalized.mimeType).toBe('image/jpeg');
  expect(metadata).toMatchObject({ width: 3072, height: 4096 });
  expect(normalized.bytes === source).toBe(true);
});

it('does not re-encode a small provider image', async () => {
  const source = new Uint8Array(await sharp({
    create: { width: 640, height: 480, channels: 3, background: '#334455' },
  }).jpeg({ quality: 80 }).toBuffer());

  const normalized = await normalizeProviderImage({ bytes: source, mimeType: 'image/jpeg' });

  expect(normalized.bytes).toEqual(source);
  expect(normalized.mimeType).toBe('image/jpeg');
});

it('defaults to preserving images between 2 and 20 MiB and honors a custom threshold', async () => {
  const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#334455' } }).jpeg().toBuffer();
  const bytes = new Uint8Array(3 * 1024 * 1024);
  bytes.set(jpeg);
  expect((await normalizeProviderImage({ bytes, mimeType: 'image/jpeg' })).bytes).toBe(bytes);
  const compressed = await normalizeProviderImage({ bytes, mimeType: 'image/jpeg' }, 2);
  expect(compressed.bytes.byteLength).toBeLessThan(bytes.byteLength);
});

it('preserves a wide transparent PNG below the size threshold', async () => {
  const source = new Uint8Array(await sharp({
    create: { width: 2300, height: 800, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 0.35 } },
  }).png().toBuffer());

  const normalized = await normalizeProviderImage({ bytes: source, mimeType: 'image/png' });
  const metadata = await sharp(Buffer.from(normalized.bytes)).metadata();

  expect(normalized.mimeType).toBe('image/png');
  expect(metadata).toMatchObject({ width: 2300, height: 800 });
  expect(normalized.bytes === source).toBe(true);
  expect(metadata.hasAlpha).toBe(true);
});

it.each(['jpeg', 'png', 'webp'] as const)('compresses an over-threshold %s without resizing its pixels', async (format) => {
  const encoded = await sharp({ create: { width: 2200, height: 40, channels: 4, background: { r: 20, g: 30, b: 40, alpha: .35 } } }).toFormat(format).toBuffer();
  const bytes = new Uint8Array(2 * 1024 * 1024 + 1); bytes.set(encoded);
  const normalized = await normalizeProviderImage({ bytes, mimeType: `image/${format}` }, 2);
  expect(normalized.bytes.byteLength).toBeLessThan(bytes.byteLength);
  expect(await sharp(Buffer.from(normalized.bytes)).metadata()).toMatchObject({ width: 2200, height: 40, ...(format === 'jpeg' ? {} : { hasAlpha: true }) });
});

it('keeps a file exactly at the threshold unchanged', async () => {
  const encoded = await sharp({ create: { width: 2200, height: 40, channels: 3, background: '#334455' } }).jpeg().toBuffer();
  const bytes = new Uint8Array(1024 * 1024); bytes.set(encoded);
  expect((await normalizeProviderImage({ bytes, mimeType: 'image/jpeg' }, 1)).bytes === bytes).toBe(true);
});
