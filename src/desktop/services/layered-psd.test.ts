import sharp from 'sharp';
import { initializeCanvas, readPsd } from 'ag-psd';
import { expect, it, vi } from 'vitest';
import { buildLayeredPsd, parsePsdLayerPlan } from './layered-psd';

initializeCanvas(() => { throw new Error('Canvas must not be needed'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }));

const plan = { background: 'white paper', layers: [{ kind: 'image', name: '主体', description: 'red square', bounds: { x: .1, y: .4, width: .4, height: .4 } }, { kind: 'text', name: '标题', text: 'Hello', bounds: { x: .1, y: .05, width: .8, height: .2 }, font: 'ArialMT', fontSize: .15, color: '#111111', align: 'left' }], warnings: [] };
const fixture = async () => {
  const source = await sharp({ create: { width: 100, height: 100, channels: 4, background: 'white' } }).composite([{ input: await sharp({ create: { width: 40, height: 40, channels: 4, background: 'red' } }).png().toBuffer(), left: 10, top: 40 }]).png().toBuffer();
  const isolated = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: await sharp({ create: { width: 40, height: 40, channels: 4, background: 'red' } }).png().toBuffer(), left: 10, top: 40 }]).png().toBuffer();
  const adapter = { analyzeVision: vi.fn().mockResolvedValueOnce({ text: JSON.stringify(plan) }).mockResolvedValue({ text: JSON.stringify({ issues: [] }) }), editImage: vi.fn().mockResolvedValueOnce({ images: [{ base64: source.toString('base64') }] }).mockResolvedValue({ images: [{ base64: isolated.toString('base64') }] }) };
  return { source, isolated, adapter, generatedImageBytes: async (image: { base64?: string }) => ({ bytes: Buffer.from(image.base64!, 'base64'), mimeType: 'image/png' }) };
};

it('exports independently movable transparent image layers and native editable text with a hidden original', async () => {
  const f = await fixture();
  const stages: string[] = [];
  const result = await buildLayeredPsd({ ...f, signal: new AbortController().signal, onProgress: (progress) => stages.push(progress.stage) });
  const psd = readPsd(result.bytes, { useImageData: true, skipThumbnail: true });
  expect(psd).toMatchObject({ width: 100, height: 100 });
  expect(psd.children?.map((layer) => layer.name)).toEqual(['原图（对照）', '背景', '主体', '标题']);
  expect(psd.children?.[0].hidden).toBe(true);
  expect(psd.children?.[2]).toMatchObject({ left: 10, top: 40, right: 50, bottom: 80 });
  expect(psd.children?.[3].text?.text).toBe('Hello');
  expect(psd.children?.[3].text?.style?.font?.name).toBe('ArialMT');
  expect(result.layerCount).toBe(3);
  expect(stages).toContain('review');
  expect(f.adapter.editImage).toHaveBeenCalledTimes(2);
});

it('rejects malformed, unbounded or empty plans rather than fabricating layers', () => {
  for (const value of [{ ...plan, layers: [] }, { ...plan, layers: [{ ...plan.layers[0], bounds: { x: .9, y: 0, width: .5, height: 1 } }] }, { ...plan, layers: [{ ...plan.layers[1], font: 'made-up-font' }] }]) expect(() => parsePsdLayerPlan(JSON.stringify(value))).toThrow();
});

it('rejects opaque foreground output instead of exporting rectangular image slices', async () => {
  const f = await fixture();
  f.adapter.editImage.mockResolvedValue({ images: [{ base64: f.source.toString('base64') }] });
  await expect(buildLayeredPsd({ ...f, signal: new AbortController().signal })).rejects.toThrow('PSD_TRANSPARENCY_REQUIRED');
});

it('stops on cancellation before another model call', async () => {
  const f = await fixture();
  const controller = new AbortController();
  await expect(buildLayeredPsd({ ...f, signal: controller.signal, onProgress: (progress) => { if (progress.stage === 'layers') controller.abort(); } })).rejects.toThrow('PSD_CANCELLED');
  expect(f.adapter.editImage).not.toHaveBeenCalled();
});

it('returns concrete visual review issues alongside the exported file', async () => {
  const f = await fixture();
  f.adapter.analyzeVision.mockReset().mockResolvedValueOnce({ text: JSON.stringify(plan) }).mockResolvedValue({ text: JSON.stringify({ issues: ['主体边缘需要微调'] }) });
  const result = await buildLayeredPsd({ ...f, signal: new AbortController().signal });
  expect(result.warnings).toContain('主体边缘需要微调');
});

it('uses the extracted alpha mask with original pixels when an element needs no occlusion reconstruction', async () => {
  const f = await fixture();
  const green = await sharp(f.isolated).tint('green').png().toBuffer();
  f.adapter.editImage.mockReset().mockResolvedValueOnce({ images: [{ base64: f.source.toString('base64') }] }).mockResolvedValue({ images: [{ base64: green.toString('base64') }] });
  const result = await buildLayeredPsd({ ...f, signal: new AbortController().signal });
  const psd = readPsd(result.bytes, { useImageData: true, skipThumbnail: true });
  expect([...psd.children![2]!.imageData!.data.slice(0, 4)]).toEqual([255, 0, 0, 255]);
});
