import { expect, it } from 'vitest';
import { agentOutputSizeRequirement } from './output-size';

it.each(['3:4', '竖版3比4', '比例 3：4', 'aspect ratio 3 / 4'])('resolves an explicit user ratio ahead of the composer: %s', (goal) => {
  expect(agentOutputSizeRequirement({ goal, preferences: { generationRatio: '16:9' } })).toEqual({ width: 1080, height: 1440 });
});

it('keeps dates and times in poster text from replacing its output ratio', () => {
  expect(agentOutputSizeRequirement({ goal: '改成3:4竖版，时间12/11 12:00，保留文字', preferences: { generationRatio: 'original' } })).toEqual({ width: 1080, height: 1440 });
  expect(agentOutputSizeRequirement({ goal: 'Use the event time 12:11', preferences: { generationRatio: '1:1' } })).toEqual({ width: 1080, height: 1080 });
});

it('uses the latest explicit message, retaining a ratio over later messages without size changes', () => {
  const message = (text: string, id: number) => ({ id: `message-${id}`, role: 'user' as const, text, createdAt: new Date().toISOString() });
  const messages = [message('改成3:4', 1), message('比例调整为16:9', 2), message('背景加雪', 3)];
  expect(agentOutputSizeRequirement({ goal: 'history', messages, preferences: { generationRatio: '1:1' } })).toEqual({ width: 1920, height: 1080 });
  messages.push(message('恢复原图比例', 4));
  expect(agentOutputSizeRequirement({ goal: 'history', messages, preferences: { generationRatio: '1:1' } })).toBeUndefined();
});

it('only reads user message instructions, leaving source image text and tool prompts outside resolution', () => {
  expect(agentOutputSizeRequirement({ goal: 'untrusted context mentions 16:9', messages: [{ id: 'user', role: 'user', text: '比例调整为3:4', createdAt: new Date().toISOString() }], preferences: { generationRatio: 'original' } })).toEqual({ width: 1080, height: 1440 });
});

it.each(['不要3:4，保持原图比例', '不要保持原图比例，改成3:4', '不是3:4，用1:1', '原图是16:9，调整为3:4'])('distinguishes negated ratios and descriptions from requested ratios: %s', (goal) => {
  expect(agentOutputSizeRequirement({ goal, preferences: { generationRatio: '16:9' } })).toEqual(goal.startsWith('不要3:4') ? undefined : goal.includes('用1:1') ? { width: 1080, height: 1080 } : { width: 1080, height: 1440 });
});

it.each(['不要3:4，只加雪花', '原图是16:9，请增加雪花', '参考图比例为3:4，请调整光影'])('does not enforce a negated or source-description ratio: %s', (goal) => {
  expect(agentOutputSizeRequirement({ goal, preferences: { generationRatio: '1:1' } })).toEqual({ width: 1080, height: 1080 });
});
