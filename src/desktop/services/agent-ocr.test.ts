// @vitest-environment node
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { recognizeAgentText } from './agent-ocr';

it('recognizes a real image using bundled language data without network downloads', async () => {
  const bytes = await sharp(Buffer.from('<svg width="800" height="180"><rect width="800" height="180" fill="white"/><text x="30" y="120" font-family="Arial" font-size="80" fill="black">SUMMER COFFEE</text></svg>')).png().toBuffer();
  const result = await recognizeAgentText(bytes);
  expect(result.text).toContain('SUMMER');
  expect(result.text).toContain('COFFEE');
  expect(result.confidence).toBeGreaterThan(80);
}, 60000);
