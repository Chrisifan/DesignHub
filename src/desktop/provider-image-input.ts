import sharp from 'sharp';
import { defaultProviderImageCompressionThresholdMb, isProviderImageCompressionThresholdMb } from '../features/workspace/settings';

export type ProviderImageInput = {
  bytes: Uint8Array;
  mimeType: string;
};

const normalizedMimeType = (value: string): string => value.toLowerCase().split(';', 1)[0]?.trim() || 'image/png';

export const normalizeProviderImage = async (input: ProviderImageInput, thresholdMb = defaultProviderImageCompressionThresholdMb): Promise<ProviderImageInput> => {
  try {
    if (!isProviderImageCompressionThresholdMb(thresholdMb)) throw new Error('INVALID_IMAGE_COMPRESSION_THRESHOLD');
    const maximumProviderImageBytes = thresholdMb * 1024 * 1024;
    const mimeType = normalizedMimeType(input.mimeType);
    const image = sharp(Buffer.from(input.bytes), { animated: false });
    await image.metadata();
    if (input.bytes.byteLength <= maximumProviderImageBytes) {
      return { bytes: input.bytes, mimeType };
    }

    const pipeline = image.rotate();
    if (mimeType === 'image/jpeg') {
      return {
        bytes: new Uint8Array(await pipeline.jpeg({ quality: 84, chromaSubsampling: '4:2:0', mozjpeg: true }).toBuffer()),
        mimeType,
      };
    }
    if (mimeType === 'image/webp') {
      return {
        bytes: new Uint8Array(await pipeline.webp({ quality: 84, alphaQuality: 90, effort: 5 }).toBuffer()),
        mimeType,
      };
    }
    return {
      bytes: new Uint8Array(await pipeline.png({ compressionLevel: 9, effort: 7 }).toBuffer()),
      mimeType: 'image/png',
    };
  } catch {
    throw new Error('PROVIDER_IMAGE_NORMALIZATION_FAILED');
  }
};
