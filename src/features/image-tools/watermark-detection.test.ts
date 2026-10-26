import { expect, it } from 'vitest';
import { parseWatermarkDetectionResponse } from './watermark-detection';

it('parses bounded normalized watermark candidates', () => {
  expect(parseWatermarkDetectionResponse('{"regions":[{"x":0.1,"y":0.2,"width":0.3,"height":0.1}]}')).toEqual([
    { x: 0.1, y: 0.2, width: 0.3, height: 0.1 },
  ]);
});

it('accepts an explicit empty candidate list', () => {
  expect(parseWatermarkDetectionResponse('{"regions":[]}')).toEqual([]);
});

it('accepts thirty individual marks in a repeated full-image watermark pattern', () => {
  const regions = Array.from({ length: 30 }, (_, index) => ({ x: (index % 5) * 0.2, y: Math.floor(index / 5) * 0.15, width: 0.1, height: 0.05 }));
  expect(parseWatermarkDetectionResponse(JSON.stringify({ regions }))).toHaveLength(30);
});

it('tolerates floating point rounding at image boundaries', () => {
  expect(parseWatermarkDetectionResponse('{"regions":[{"x":0.8,"y":0,"width":0.20000000000000004,"height":0.1}]}')[0]).toEqual({ x: 0.8, y: 0, width: 0.19999999999999996, height: 0.1 });
});

it.each([
  'not json',
  '{"regions":[{"x":-0.1,"y":0,"width":0.2,"height":0.2}]}',
  '{"regions":[{"x":0.9,"y":0,"width":0.2,"height":0.2}]}',
  '{"regions":[{"x":0,"y":0,"width":0,"height":0.2}]}',
  '{"regions":[{"x":0,"y":0,"width":1e999,"height":0.2}]}',
  `{"regions":[${Array.from({ length: 65 }, () => '{"x":0,"y":0,"width":0.1,"height":0.1}').join(',')}]}`,
])('rejects invalid or unbounded response %s', (response) => {
  expect(() => parseWatermarkDetectionResponse(response)).toThrow('WATERMARK_DETECTION_INVALID_RESPONSE');
});

it('covers the entire image when vision confirms a dense watermark pattern throughout the image', () => {
  expect(parseWatermarkDetectionResponse('{"coverage":"full-image","regions":[{"x":0.1,"y":0.2,"width":0.1,"height":0.1}]}')).toEqual([{ x: 0, y: 0, width: 1, height: 1 }]);
});

it('does not turn an empty full-image detection into a destructive mask', () => {
  expect(parseWatermarkDetectionResponse('{"coverage":"full-image","regions":[]}')).toEqual([]);
});
