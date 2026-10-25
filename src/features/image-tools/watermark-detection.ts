import type { Region } from '../canvas/selection';

export type NormalizedWatermarkRegion = Region;

const maxCandidates = 12;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const parseWatermarkDetectionResponse = (text: string): NormalizedWatermarkRegion[] => {
  const trimmed = text.trim();
  const json = trimmed.startsWith('```')
    ? trimmed.replace(/^```(?:json)?\s*/iu, '').replace(/\s*```$/u, '')
    : trimmed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.regions) || parsed.regions.length > maxCandidates) {
    throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
  }
  return parsed.regions.map((candidate) => {
    if (!isRecord(candidate)) throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    const { x, y, width, height } = candidate;
    if ([x, y, width, height].some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    }
    const region = { x: x as number, y: y as number, width: width as number, height: height as number };
    if (region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
      || region.x + region.width > 1 || region.y + region.height > 1) {
      throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    }
    return region;
  });
};
