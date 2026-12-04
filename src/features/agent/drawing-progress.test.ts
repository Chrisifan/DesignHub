import { expect, it } from 'vitest';
import { extractDrawingSummary } from './drawing-progress';
it('exposes an unfinished top-level summary without JSON or other fields', () => {
  expect(extractDrawingSummary('{"summary":"识别为新需求，准备')).toBe('识别为新需求，准备');
  expect(extractDrawingSummary('{"brief":"隐藏其他字段","nested":{"summary":"不显示"},"summary":"准备三张"')).toBe('准备三张');
  expect(extractDrawingSummary('{"brief":"summary: \\"no\\""}')).toBe('');
});
it('decodes escaped quotes, newlines and unicode only when the escape is complete', () => {
  expect(extractDrawingSummary('{"summary":"保留\\"EVA\\"\\n新增\\u6d77\\u')).toBe('保留"EVA"\n新增海');
  expect(extractDrawingSummary('{"summary":"安全内容\\')).toBe('安全内容');
});
it('does not reveal nested or quoted summary keys and bounds public text', () => {
  expect(extractDrawingSummary('{"outputs":[{"summary":"不展示"}]}')).toBe('');
  expect(extractDrawingSummary(JSON.stringify({ brief: 'some "summary":"bad" text' }))).toBe('');
  expect(extractDrawingSummary(JSON.stringify({ summary: '好'.repeat(5000) })).length).toBeLessThanOrEqual(1200);
});
