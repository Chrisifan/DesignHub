import { expect, it } from 'vitest';
import sharp from 'sharp';
import { transformImageBytes } from './local-codec';

it.each(['contain', 'cover', 'stretch'] as const)('resizes to the requested raster using %s', async (fit) => {
  const source = await sharp({ create: { width: 4, height: 8, channels: 4, background: '#123456' } }).png().toBuffer();
  const output = await transformImageBytes(source, 'resize', { width: 8, height: 4, fit, format: 'png', background: '#00000000' });
  const metadata = await sharp(Buffer.from(output)).metadata();
  expect([metadata.width, metadata.height]).toEqual([8, 4]);
  if (fit === 'contain') {
    const data = await sharp(Buffer.from(output)).ensureAlpha().raw().toBuffer();
    expect(data[3]).toBe(0);
    expect([...data.subarray(16, 20)]).toEqual([18, 52, 86, 255]);
  }
});
