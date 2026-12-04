import sharp from 'sharp';

export type PsdProviderCanvas = { bytes: Buffer; width: number; height: number; left: number; top: number; contentWidth: number; contentHeight: number };
export const preparePsdProviderCanvas = async (source: Uint8Array): Promise<PsdProviderCanvas> => {
  const meta = await sharp(Buffer.from(source)).metadata();
  if (!meta.width || !meta.height) throw new Error('PSD_SIZE_INVALID');
  const ratio = meta.width / meta.height;
  const width = ratio > 1.2 ? 1536 : 1024; const height = ratio < 1 / 1.2 ? 1536 : 1024;
  const scale = Math.min(width / meta.width, height / meta.height);
  const contentWidth = Math.max(1, Math.round(meta.width * scale)); const contentHeight = Math.max(1, Math.round(meta.height * scale));
  const left = Math.floor((width - contentWidth) / 2); const top = Math.floor((height - contentHeight) / 2);
  const bytes = await sharp(Buffer.from(source)).resize(contentWidth, contentHeight).ensureAlpha().extend({ left, top, right: width - contentWidth - left, bottom: height - contentHeight - top, background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  return { bytes, width, height, left, top, contentWidth, contentHeight };
};
export const restorePsdProviderLayer = async (bytes: Uint8Array, frame: PsdProviderCanvas, width: number, height: number, transparent: boolean): Promise<Buffer> => {
  const meta = await sharp(Buffer.from(bytes), { limitInputPixels: 32_000_000 }).metadata();
  if (!meta.width || !meta.height || Math.abs(meta.width / meta.height - frame.width / frame.height) / (frame.width / frame.height) > .02) throw new Error('PSD_SIZE_INVALID');
  const kernel = transparent ? 'nearest' : 'lanczos3';
  const fitted = await sharp(Buffer.from(bytes)).resize(frame.width, frame.height, { fit: 'fill', kernel }).toColourspace('srgb').ensureAlpha().png().toBuffer();
  return sharp(fitted).extract({ left: frame.left, top: frame.top, width: frame.contentWidth, height: frame.contentHeight }).resize(width, height, { fit: 'fill', kernel }).png().toBuffer();
};
