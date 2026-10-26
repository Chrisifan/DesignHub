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
