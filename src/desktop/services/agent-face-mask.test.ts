// @vitest-environment node
import { expect, it } from 'vitest';
import sharp from 'sharp';
import { isFaceOnlyEdit } from '../../features/agent/image-edit-prompt';
import { createFaceEditMask } from './agent-face-mask';

const image = () => sharp({ create: { width: 100, height: 100, channels: 3, background: '#abcdef' } }).png().toBuffer();
const located = { status: 'located', outline: [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]], protectedPolygons: [[[0.45, 0.2], [0.55, 0.2], [0.55, 0.65], [0.45, 0.65]]] };

it('keeps hair polygons and everything outside the skin outline fully protected', async () => {
  const mask = await createFaceEditMask(await image(), JSON.stringify(located));
  const { data, info } = await sharp(Buffer.from(mask)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect([info.width, info.height]).toEqual([100, 100]);
  for (let y = 0; y < 100; y++) for (let x = 0; x < 100; x++) {
    if (x < 20 || x >= 80 || y < 20 || y >= 80 || x >= 46 && x < 54 && y >= 21 && y < 64) expect(data[(y * 100 + x) * 4 + 3]).toBe(255);
  }
  expect(data[(50 * 100 + 30) * 4 + 3]).toBe(0);
});

it.each([
  { status: 'unverified' },
  { status: 'located', outline: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { status: 'located', outline: [[-0.1, 0.1], [0.5, 0.1], [0.5, 0.5]] },
  { status: 'located', outline: [[0.2, 0.2], [0.8, 0.8], [0.2, 0.8], [0.8, 0.2]] },
  { status: 'located', outline: [[0.2, 0.2], [0.2, 0.2], [0.2, 0.2]] },
  { ...located, protectedPolygons: [located.outline] },
])('rejects uncertain or unsafe facial masks: %j', async (value) => {
  await expect(createFaceEditMask(await image(), JSON.stringify(value))).rejects.toThrow('FACE_MASK_UNVERIFIED');
});

it('does not turn an explicitly excluded face swap into a face-only edit', () => {
  expect(isFaceOnlyEdit({ prompt: 'Change the background, do not face-swap.' })).toBe(false);
  expect(isFaceOnlyEdit({ prompt: '不要局部换脸，要调整整个背景。' })).toBe(false);
  expect(isFaceOnlyEdit({ prompt: '局部换脸，保持头发不变。' })).toBe(true);
  expect(isFaceOnlyEdit({ editScope: 'face-only', prompt: 'Apply this face.' })).toBe(true);
});
