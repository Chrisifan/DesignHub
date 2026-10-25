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

it.each([
  'not json',
  '{"regions":[{"x":-0.1,"y":0,"width":0.2,"height":0.2}]}',
  '{"regions":[{"x":0.9,"y":0,"width":0.2,"height":0.2}]}',
  '{"regions":[{"x":0,"y":0,"width":0,"height":0.2}]}',
  '{"regions":[{"x":0,"y":0,"width":1e999,"height":0.2}]}',
  `{"regions":[${Array.from({ length: 13 }, () => '{"x":0,"y":0,"width":0.1,"height":0.1}').join(',')}]}`,
])('rejects invalid or unbounded response %s', (response) => {
  expect(() => parseWatermarkDetectionResponse(response)).toThrow('WATERMARK_DETECTION_INVALID_RESPONSE');
});
