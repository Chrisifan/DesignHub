import sharp from 'sharp';
import type { DrawingReview } from '../../features/agent/drawing-quality';

export type ImageAcceptanceCheck = { id: string; status: 'passed' | 'failed' | 'unverified'; description: string; method: 'metadata' | 'ocr' | 'vision' | 'vision-comparison'; evidence?: string };
export type ImageAcceptance = { status: 'passed' | 'failed' | 'unverified'; checks: ImageAcceptanceCheck[] };
export type AgentImageRequirements = { width?: number; height?: number; aspectRatio?: { width: number; height: number }; transparency?: boolean; text?: string[] };
export const isDimensionCheck = (check: { method?: string; id: string }) =>
  check.method === 'metadata' && ['dimensions', 'aspect-ratio'].includes(check.id);
export const inspectAgentImage = async (input: {
  bytes: Uint8Array;
  before?: Uint8Array;
  expected?: AgentImageRequirements;
  recognize?: (bytes: Uint8Array) => Promise<{ text: string; confidence: number }>;
  visual?: () => Promise<DrawingReview>;
  localResize?: boolean;
}): Promise<ImageAcceptance> => {
  const checks: ImageAcceptanceCheck[] = [];
  const metadata = await sharp(Buffer.from(input.bytes), { animated: false }).metadata();
  const expected = input.expected ?? {};
  checks.push({ id: 'readable', status: metadata.width && metadata.height ? 'passed' : 'failed', description: 'Image can be decoded', method: 'metadata' });
  if (expected.width !== undefined || expected.height !== undefined) checks.push({ id: 'dimensions', status: (expected.width === undefined || metadata.width === expected.width) && (expected.height === undefined || metadata.height === expected.height) ? 'passed' : 'failed', description: 'Required pixel dimensions', method: 'metadata', evidence: `${metadata.width}x${metadata.height}` });
  if (expected.aspectRatio) {
    const { width, height } = expected.aspectRatio;
    const matches = Boolean(metadata.width && metadata.height && Math.abs(metadata.width * height - metadata.height * width) <= Math.max(width, height) / 2);
    checks.push({ id: 'aspect-ratio', status: matches ? 'passed' : 'failed', description: `Required output aspect ratio ${width}:${height}`, method: 'metadata', evidence: `${metadata.width}x${metadata.height}` });
  }
  if (expected.transparency !== undefined) {
    const statistics = metadata.hasAlpha ? await sharp(Buffer.from(input.bytes)).ensureAlpha().stats() : undefined;
    const transparent = Boolean(statistics?.channels[3] && statistics.channels[3].min < 255);
    checks.push({ id: 'transparency', status: transparent === expected.transparency ? 'passed' : 'failed', description: expected.transparency ? 'Contains transparent pixels' : 'Contains no transparent pixels', method: 'metadata' });
  }
  if (expected.text?.length) {
    try {
      const recognized = await input.recognize?.(input.bytes);
      const compact = (text: string) => text.normalize('NFC').replace(/\s/gu, '');
      checks.push({ id: 'text', status: !recognized || recognized.confidence < 80 ? 'unverified' : expected.text.every((text) => compact(recognized.text).includes(compact(text))) ? 'passed' : 'failed', description: 'Required exact text', method: 'ocr', evidence: recognized ? recognized.text.slice(0, 4000) : 'OCR_UNAVAILABLE' });
    } catch { checks.push({ id: 'text', status: 'unverified', description: 'Required exact text', method: 'ocr', evidence: 'OCR_UNAVAILABLE' }); }
  }
  let review: DrawingReview | undefined;
  if (input.visual) {
    try {
      review = await input.visual();
      checks.push({ id: 'visual', status: review.verdict === 'passed' ? 'passed' : review.verdict === 'needs-review' ? 'failed' : 'unverified', description: review.summary, method: 'vision', evidence: review.issues.join('; ').slice(0, 12000) });
    } catch { checks.push({ id: 'visual', status: 'unverified', description: 'Visual inspection unavailable', method: 'vision' }); }
  }
  if (input.before) {
    const identical = Buffer.from(input.bytes).equals(Buffer.from(input.before));
    const comparison = review?.comparison;
    const verdict = identical ? 'unchanged' : comparison?.verdict ?? (review?.verdict === 'passed' ? 'improved' : 'unverified');
    checks.push({
      id: 'correction-progress', method: 'vision-comparison',
      status: verdict === 'improved' ? 'passed' : verdict === 'unverified' ? 'unverified' : 'failed',
      description: identical ? 'The correction returned the unchanged source image' : comparison?.summary ?? (verdict === 'improved' ? 'The previously failed image requirements now pass' : 'Improvement over the source image could not be verified'),
      ...(identical ? { evidence: 'IDENTICAL_IMAGE_BYTES' } : {}),
    });
  }
  if (input.localResize) {
    const dimensions = checks.filter(isDimensionCheck);
    const status = dimensions.length && dimensions.every(check => check.status === 'passed') ? 'passed' : 'failed';
    checks.push({ id: 'correction-progress', method: 'metadata', status,
      description: status === 'passed' ? 'Local resize now matches the required dimensions' : 'Local resize did not meet the required dimensions' });
  }
  return { status: checks.some((check) => check.status === 'failed') ? 'failed' : checks.some((check) => check.status === 'unverified') ? 'unverified' : 'passed', checks };
};
