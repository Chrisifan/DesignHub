import { expect, it } from 'vitest';
import { createPlanTextStream } from './plan-text-stream';

it('reads only public discuss messages while arguments are incomplete, including escaped and split Unicode text', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'propose_steps', arguments: '{"steps":[{"id":"intro","tool":"discuss","params":{"purpose":"progress","message":"我会用' }] })).toMatchObject({ text: '我会用', kind: 'thinking', stepId: 'intro' });
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: '紫色\\n保留\\"标题\\"\\u661f' }] })).toMatchObject({ text: '我会用紫色\n保留"标题"星' });
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: '星"}},{"id":"draw","tool":"generate-image","params":{"prompt":"PRIVATE PROMPT"}}]}' }] })).toMatchObject({ text: '我会用紫色\n保留"标题"星星' });
});

it('extracts structured plan messages without publishing the surrounding envelope or other fields', () => {
  const stream = createPlanTextStream('structured');
  expect(stream.write({ text: '', structuredDelta: '{"text":"公开进度","toolCalls":[{"name":"propose_steps","arguments":{"steps":[{"id":"reply","tool":"discuss","params":{"purpose":"reply","message":"海报已' })).toMatchObject({ text: '海报已', kind: 'reply', stepId: 'reply' });
  expect(stream.write({ text: '', structuredDelta: '生成"}}]}}]}' })).toMatchObject({ text: '海报已生成', kind: 'reply' });
});

it('streams a structured public text field even before the tool list arrives', () => {
  const stream = createPlanTextStream('structured');
  expect(stream.write({ text: '', structuredDelta: '{"text":"先保留标题' })).toEqual({ text: '先保留标题' });
  expect(stream.write({ text: '', structuredDelta: '，再调整配色","toolCalls":[]}' })).toEqual({ text: '先保留标题，再调整配色' });
});

it('does not treat nested messages, unrelated tools or another call as public output', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 1, name: 'other_tool', arguments: '{"steps":[{"tool":"discuss","params":{"message":"SECRET"}}]}' }] })).toBeUndefined();
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'propose_steps', arguments: '{"steps":[{"id":"draw","tool":"generate-image","params":{"message":"SECRET","prompt":"PRIVATE"}}]}' }] })).toBeUndefined();
});

it('handles fields arriving after message text without guessing a tool from partial names', () => {
  const stream = createPlanTextStream('native');
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'propose_steps', arguments: '{"steps":[{"params":{"message":"Hello"},"tool":"dis' }] })).toBeUndefined();
  expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: 'cuss","id":"reply"}]}' }] })).toMatchObject({ text: 'Hello', stepId: 'reply' });
});

it('decodes text correctly across every boundary of an escaped message', () => {
  const text = '保留标题\n"蓝色"与星星 ⭐ \\ 不修改。';
  const args = JSON.stringify({ steps: [{ id: 'note', tool: 'discuss', params: { purpose: 'progress', message: text } }] });
  for (let split = 1; split < args.length; split++) {
    const stream = createPlanTextStream('native');
    stream.write({ text: '', toolCallDeltas: [{ index: 0, name: 'propose_steps', arguments: args.slice(0, split) }] });
    expect(stream.write({ text: '', toolCallDeltas: [{ index: 0, arguments: args.slice(split) }] })?.text).toBe(text);
  }
});
