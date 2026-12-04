import { expect, it } from 'vitest';
import { taskFailureMessage, taskSubmissionErrorMessage } from './task-errors';

it('explains that an unresolved original-size reference needs reanalysis before generation', () => {
  expect(taskSubmissionErrorMessage('zh-CN', new Error('SIZE_REFERENCE_UNRESOLVED'))).toContain('重新分析');
  expect(taskSubmissionErrorMessage('en', new Error('SIZE_REFERENCE_UNRESOLVED'))).toContain('Reanalyze');
});

it('explains that a returned aspect mismatch concerns the selected output size', () => {
  expect(taskFailureMessage('zh-CN', {
    id: 'task-1', requestId: 'request-1', state: 'failed', cancelRequested: false, attempt: 1,
    errorCode: 'RESULT_ASPECT_RATIO_INVALID',
  })).toContain('所选输出比例');
});

it('preserves actionable quota codes while treating an unspecified 403 as access denial', () => {
  const task = { id: 't', requestId: 'r', state: 'failed' as const, cancelRequested: false, attempt: 1 };
  expect(taskFailureMessage('zh-CN', { ...task, providerFailure: { kind: 'http', status: 403, providerCode: 'insufficient_user_quota' } })).toContain('账户额度不足');
  expect(taskFailureMessage('zh-CN', { ...task, providerFailure: { kind: 'http', status: 403 } })).toContain('检查账户额度及模型权限');
});

it('explains original-image and provider dimensions when an edit cannot be restored', () => {
  const task = { id: 't', requestId: 'r', state: 'failed' as const, cancelRequested: false, attempt: 1, designContext: { version: 1 as const, libraryId: 'l', projectId: 'p', brief: '', userMessage: '', canvas: { width: 1611, height: 603, currentImageAssetIds: [] }, attachmentAssetIds: [], baseRevisionId: null, generationRatio: 'original' as const }, generationSlots: [{ id: 'primary' as const, state: 'failed' as const, attempt: 1, direction: 'edit', errorCode: 'RESULT_ASPECT_RATIO_INVALID', diagnostic: { expectedWidth: 1611, expectedHeight: 603, actualWidth: 1024, actualHeight: 1024, providerWidth: 1536, providerHeight: 1024 } }] };
  expect(taskFailureMessage('zh-CN', task)).toContain('原图');
  expect(taskFailureMessage('zh-CN', task)).toContain('1611 × 603');
  expect(taskFailureMessage('zh-CN', task)).toContain('1024 × 1024');
  expect(taskFailureMessage('zh-CN', task)).toContain('1536 × 1024');
  expect(taskFailureMessage('en', task)).toContain('1611 × 603');
});
