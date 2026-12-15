// @vitest-environment node
import { expect, it } from 'vitest';
import { prepareFeishuReferenceImage } from './feishu-reference-image';

it('rejects references exceeding 50 MB before attempting image decoding', async () => {
  await expect(prepareFeishuReferenceImage(Buffer.alloc(50 * 1024 * 1024 + 1))).rejects.toThrow('FEISHU_IMAGE_TOO_LARGE');
});

it.each([Buffer.alloc(0), Buffer.from('not an image')])('reports empty or corrupt reference bytes as an image error', async bytes => {
  await expect(prepareFeishuReferenceImage(bytes)).rejects.toThrow('FEISHU_IMAGE_INVALID');
});
