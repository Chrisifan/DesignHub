import type { Region } from '../canvas/selection';

export type NormalizedWatermarkRegion = Region;

const maxCandidates = 64;

export const watermarkDetectionPrompt = [
  'Inspect the entire image for visible watermark overlays, including faint semi-transparent repeated text, logos, handles, source labels, diagonal patterns and small decorative symbols used as a repeated watermark.',
  'Inspect the top, middle, bottom, all corners, and marks crossing skin, faces, hair, clothes or background. A mark remains a watermark when it overlaps the subject.',
  'Distinguish overlays from real scene content using repetition, translucency and consistent branding: preserve actual clothing texture, objects, artwork text and real scene logos.',
  'Return every visible instance, not just the most prominent marks. For a dense repeating pattern, return several bounded cluster rectangles covering ALL occurrences; never truncate the pattern to a few examples.',
  'Set coverage to "full-image" only when a dense repeating watermark pattern spans the image throughout, including subject and background; scattered example rectangles cannot cover it. Otherwise set coverage to "regions". Full-image coverage allows editing the whole original image while preserving its identity and composition.',
  'Use up to 64 normalized rectangles, tightly covering each mark or cluster with a small margin for faint edges. Do not return the whole image as a single region unless overlays truly cover the whole image.',
  'Return only JSON: {"coverage":"regions","regions":[{"x":0,"y":0,"width":0,"height":0}]}. Coordinates are relative to the full image from 0 to 1. Return {"regions":[]} only when no watermark overlay remains.',
].join('\n');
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
  const regions = parsed.regions.map((candidate) => {
    if (!isRecord(candidate)) throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    const { x, y, width, height } = candidate;
    if ([x, y, width, height].some((value) => typeof value !== 'number' || !Number.isFinite(value))) {
      throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    }
    const region = { x: x as number, y: y as number, width: width as number, height: height as number };
    if (region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
      || region.x + region.width > 1 + 1e-9 || region.y + region.height > 1 + 1e-9) {
      throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
    }
    return { ...region, width: Math.min(region.width, 1 - region.x), height: Math.min(region.height, 1 - region.y) };
  });
  if (parsed.coverage !== undefined && parsed.coverage !== 'full-image' && parsed.coverage !== 'regions') throw new Error('WATERMARK_DETECTION_INVALID_RESPONSE');
  return parsed.coverage === 'full-image' && regions.length > 0 ? [{ x: 0, y: 0, width: 1, height: 1 }] : regions;
};
