import sharp from 'sharp';
import { expect, it } from 'vitest';
import { preparePsdProviderCanvas, restorePsdProviderLayer } from './psd-provider-canvas';
it('fits an arbitrary poster into a supported provider canvas and restores its original geometry', async () => {
  const source = await sharp({ create: { width: 108, height: 144, channels: 4, background: 'red' } }).png().toBuffer();
  const prepared = await preparePsdProviderCanvas(source);
  expect(prepared).toMatchObject({ width: 1024, height: 1536, left: 0, top: 85, contentWidth: 1024, contentHeight: 1365 });
  const restored = await restorePsdProviderLayer(prepared.bytes, prepared, 108, 144, true);
  const { data, info } = await sharp(restored).raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: 108, height: 144 });
  expect([...data.subarray((72 * 108 + 54) * 4, (72 * 108 + 54) * 4 + 4)]).toEqual([255, 0, 0, 255]);
});
it('rejects a provider response with the wrong aspect ratio rather than stretching its subject', async () => {
  const source = await sharp({ create: { width: 108, height: 144, channels: 4, background: 'red' } }).png().toBuffer();
  const prepared = await preparePsdProviderCanvas(source);
  await expect(restorePsdProviderLayer(source, prepared, 108, 144, true)).rejects.toThrow('PSD_SIZE_INVALID');
});
