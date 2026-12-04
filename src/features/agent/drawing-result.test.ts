import { expect, it } from 'vitest';
import type { TaskRecord } from '../tasks/state';
import { isDrawingReview } from './drawing-quality';
import { drawingResultText, omitDrawingRequestText } from './drawing-result';

const task: TaskRecord = { id: 'turn', requestId: 'request', agentTurn: true, capability: 'design-generation', state: 'completed', attempt: 1, cancelRequested: false, requestText: '画海报', result: { assetIds: ['a'], imageCount: 1 } };

it('keeps original image numbering when an earlier output failed', () => {
  const text = drawingResultText({ ...task, generationSlots: [
    { id: 'primary', direction: '正面', attempt: 1, state: 'failed' },
    { id: 'composition', direction: '侧面', attempt: 1, state: 'completed', assetId: 'a', review: { verdict: 'passed', summary: '检查全文', issues: [], resultDescription: '飞船侧面，深蓝背景。' } },
  ] });
  expect(text).toContain('已生成 1/2 张图片');
  expect(text).toContain('图片 2：飞船侧面，深蓝背景。');
  expect(text).toContain('图片 1 生成失败');
  expect(text).not.toContain('检查全文');
});

it('describes edits separately from new generations and points to remaining issues', () => {
  const text = drawingResultText({ ...task, agentPlan: { action: 'edit', brief: '背景改为暖色', summary: '准备修改背景', checks: ['暖色背景'], visualContext: { version: 1, items: [], clarificationRequired: false }, releasedAssetIds: [] }, generationSlots: [
    { id: 'primary', direction: '背景改为暖色', attempt: 1, state: 'completed', assetId: 'a', review: { verdict: 'needs-review', summary: '检查全文', issues: ['标题少字'], resultDescription: '背景调整为橙色，保留前景人物。' } },
  ] });
  expect(text).toContain('已完成 1 张图片的修改');
  expect(text).toContain('背景调整为橙色，保留前景人物。');
  expect(text).toContain('仍有细节需调整');
  expect(text).not.toContain('准备修改背景');
  expect(text).not.toContain('检查全文');
});

it('does not announce completion while running or when there are no successful files', () => {
  expect(drawingResultText({ ...task, state: 'running' })).toBeUndefined();
  expect(drawingResultText({ ...task, state: 'failed' })).toBeUndefined();
  expect(drawingResultText({ ...task, result: { imageCount: 0 } })).toBeUndefined();
});

it('omits request repetition for old results and supports English', () => {
  expect(drawingResultText(task, 'en')).toContain('Created 1 image');
  expect(drawingResultText(task)).not.toContain('本轮需求');
  expect(drawingResultText(task, 'en')).not.toContain('Request:');
  expect(omitDrawingRequestText('已生成 2 张图片。\n\n图片 1：本轮需求：画海报\n\nImage 2：Request: poster\n\n图片 2 生成失败，可重试。')).toBe('已生成 2 张图片。\n\n图片 2 生成失败，可重试。');
});

it('accepts old reviews but validates the optional output description', () => {
  const review = { verdict: 'passed', summary: '检查完成', issues: [] };
  expect(isDrawingReview(review)).toBe(true);
  expect(isDrawingReview({ ...review, resultDescription: '浅绿色背景。' })).toBe(true);
  expect(isDrawingReview({ ...review, resultDescription: { text: '错误类型' } })).toBe(false);
});
