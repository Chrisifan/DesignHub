// @vitest-environment node
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { inspectAgentImage } from './agent-acceptance';

it('accepts the requested aspect ratio at a different resolution and rejects a landscape image', async () => {
  const portrait = await sharp({ create: { width: 30, height: 40, channels: 3, background: 'blue' } }).png().toBuffer();
  const landscape = await sharp({ create: { width: 40, height: 30, channels: 3, background: 'blue' } }).png().toBuffer();
  const expected = { aspectRatio: { width: 1080, height: 1440 } };
  expect((await inspectAgentImage({ bytes: portrait, expected })).checks).toContainEqual(expect.objectContaining({ id: 'aspect-ratio', status: 'passed', method: 'metadata' }));
  expect((await inspectAgentImage({ bytes: landscape, expected })).checks).toContainEqual(expect.objectContaining({ id: 'aspect-ratio', status: 'failed', method: 'metadata' }));
});

it('checks actual dimensions and real alpha and never passes unchecked required text', async () => {
  const bytes = await sharp({ create: { width: 24, height: 16, channels: 3, background: 'blue' } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, expected: { width: 24, height: 16, transparency: true, text: ['夏日咖啡'] } });
  expect(report.status).toBe('failed');
  expect(report.checks.find((check) => check.id === 'dimensions')?.status).toBe('passed');
  expect(report.checks.find((check) => check.id === 'transparency')?.status).toBe('failed');
  expect(report.checks.find((check) => check.id === 'text')?.status).toBe('unverified');
});

it('compares independent OCR text and rejects missing characters', async () => {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, expected: { text: ['夏日咖啡'] }, recognize: async () => ({ text: '夏日咖', confidence: 96 }) });
  expect(report.checks.find((check) => check.id === 'text')).toMatchObject({ status: 'failed', method: 'ocr' });
  const uncertain = await inspectAgentImage({ bytes, expected: { text: ['夏日咖啡'] }, recognize: async () => ({ text: '夏日咖啡', confidence: 35 }) });
  expect(uncertain.status).toBe('unverified');
});

it('combines visual issues with deterministic checks rather than treating generated files as accepted', async () => {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, visual: async () => ({ verdict: 'needs-review', summary: 'subject changed', issues: ['subject changed'] }) });
  expect(report.status).toBe('failed');
  expect(report.checks.some((check) => check.method === 'vision' && check.status === 'failed')).toBe(true);
});

it('rejects transparent pixels when the requested result must be opaque', async () => {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
  const result = await inspectAgentImage({ bytes, expected: { transparency: false } });
  expect(result.checks.find((check) => check.id === 'transparency')?.status).toBe('failed');
});

it.each([
  ['improved', 'passed'], ['unchanged', 'failed'], ['regressed', 'failed'], ['unverified', 'unverified'],
] as const)('records %s correction progress separately from the remaining defects', async (verdict, status) => {
  const before = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, before, visual: async () => ({ verdict: 'needs-review', summary: 'Title still needs work', issues: ['Move the title above the face'], comparison: { verdict, summary: 'Compared the title placement with the source' } }) });
  expect(report.checks).toContainEqual(expect.objectContaining({ id: 'correction-progress', status, method: 'vision-comparison' }));
});

it('rejects an identical correction even when the model claims improvement', async () => {
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, before: bytes, visual: async () => ({ verdict: 'passed', summary: 'Looks better', issues: [], comparison: { verdict: 'improved', summary: 'The model claims the title moved' } }) });
  expect(report.status).toBe('failed');
  expect(report.checks).toContainEqual(expect.objectContaining({ id: 'correction-progress', status: 'failed', evidence: 'IDENTICAL_IMAGE_BYTES' }));
});

it('leaves correction progress unverified when the comparison is missing', async () => {
  const before = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } }).png().toBuffer();
  const bytes = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'red' } }).png().toBuffer();
  const report = await inspectAgentImage({ bytes, before, visual: async () => ({ verdict: 'needs-review', summary: 'Still incorrect', issues: ['Move the title above the face'] }) });
  expect(report.checks).toContainEqual(expect.objectContaining({ id: 'correction-progress', status: 'unverified' }));
});
