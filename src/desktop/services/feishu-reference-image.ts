import sharp from 'sharp';

const maxInboundImageBytes = 50 * 1024 * 1024;

/** Preserve reference resolution; provider-specific resizing happens later. */
export const prepareFeishuReferenceImage = async (bytes: Buffer) => {
  if (!bytes.length) throw new Error('FEISHU_IMAGE_INVALID');
  if (bytes.byteLength > maxInboundImageBytes) throw new Error('FEISHU_IMAGE_TOO_LARGE');
  try {
    const image = sharp(bytes, { limitInputPixels: 64_000_000 });
    const metadata = await image.metadata();
    if (!['png', 'jpeg', 'webp', 'gif'].includes(metadata.format ?? '') || !metadata.width || !metadata.height) throw new Error('FEISHU_IMAGE_INVALID');
    return await image.rotate().png().toBuffer({ resolveWithObject: true });
  } catch { throw new Error('FEISHU_IMAGE_INVALID'); }
};
