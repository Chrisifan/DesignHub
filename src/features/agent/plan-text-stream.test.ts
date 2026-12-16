import { expect, it } from 'vitest';
import { createPlanTextStream } from './plan-text-stream';

it('reads only public discuss messages while arguments are incomplete, including escaped and split Unicode text', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'discuss', arguments: '{"purpose":"progress","message":"我会用' }] })).toEqual({ text: '我会用', kind: 'thinking' });
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: '紫色\\n保留\\"标题\\"\\u661f' }] })).toMatchObject({ text: '我会用紫色\n保留"标题"星' });
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: '星","_meta":{"projectName":"PRIVATE"}}' }] })).toEqual({ text: '我会用紫色\n保留"标题"星星', kind: 'thinking' });
});

it('extracts structured discuss messages without publishing the surrounding envelope or other fields', () => {
  const stream = createPlanTextStream('structured');
  expect(stream.write({ text: '', structuredDelta: '{"projectName":"PRIVATE","tool":"discuss","params":{"purpose":"reply","message":"海报已' })).toEqual({ text: '海报已', kind: 'reply' });
  expect(stream.write({ text: '', structuredDelta: '生成"}}' })).toEqual({ text: '海报已生成', kind: 'reply' });
});

it('streams a structured final answer even before the tool field arrives', () => {
  const stream = createPlanTextStream('structured');
  expect(stream.write({ text: '', structuredDelta: '{"text":"先保留标题' })).toEqual({ text: '先保留标题' });
  expect(stream.write({ text: '', structuredDelta: '，再调整配色","tool":null}' })).toEqual({ text: '先保留标题，再调整配色' });
});

it('does not treat nested messages, unrelated tools or another call as public output', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 1, name: 'discuss', arguments: '{"message":"SECRET"}' }] })).toBeUndefined();
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'generate-image', arguments: '{"message":"SECRET","prompt":"PRIVATE"}' }] })).toBeUndefined();
  const nested = createPlanTextStream('native');
  expect(nested.write({ text: '', toolCallDeltas: [{ index: 0, name: 'discuss', arguments: '{"_meta":{"message":"SECRET"}}' }] })).toBeUndefined();
  const structured = createPlanTextStream('structured');
  expect(structured.write({ text: '', structuredDelta: '{"tool":"edit-image","params":{"message":"SECRET","prompt":"PRIVATE"}}' })).toBeUndefined();
});

it('handles fields arriving after message text without guessing a tool from partial names', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'dis', arguments: '{"message":"Hello"' }] })).toBeUndefined();
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'cuss', arguments: ',"purpose":"reply"}' }] })).toEqual({ text: 'Hello', kind: 'reply' });
  const structured = createPlanTextStream('structured');
  expect(structured.write({ text: '', structuredDelta: '{"params":{"message":"Hello"},"tool":"dis' })).toBeUndefined();
  expect(structured.write({ text: '', structuredDelta: 'cuss"}' })).toEqual({ text: 'Hello' });
});

it('decodes text correctly across every boundary of an escaped message', () => {
  const text = '保留标题\n"蓝色"与星星 ⭐ \\ 不修改。';
  const args = JSON.stringify({ purpose: 'progress', message: text });
  for (let split = 1; split < args.length; split++) {
    const stream = createPlanTextStream('native');
    stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'discuss', arguments: args.slice(0, split) }] });
    expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: args.slice(split) }] })?.text).toBe(text);
  }
});
