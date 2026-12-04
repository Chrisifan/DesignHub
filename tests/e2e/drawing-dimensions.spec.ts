import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('explains original, actual and transport dimensions when a returned image cannot be restored', async ({ page }) => {
  await gotoTestWorkspace(page, null, { imageConnected: true, conversationConnected: true });
  await page.evaluate(() => {
    window.designhub!.listTasks = async () => [{
      id: 'wide-edit', requestId: 'wide-request', agentTurn: true, capability: 'design-generation', state: 'failed', cancelRequested: false, attempt: 1,
      source: { kind: 'project', id: 'project-e2e' }, requestText: '将标题板调整为粉色', explicitAssetIds: [],
      designContext: { version: 1, libraryId: 'library-e2e', projectId: 'project-e2e', brief: '', userMessage: '将标题板调整为粉色', canvas: { width: 1611, height: 603, currentImageAssetIds: [] }, attachmentAssetIds: [], baseRevisionId: null, generationRatio: 'original' },
      generationSlots: [{ id: 'primary', direction: '粉色标题', state: 'failed', attempt: 1, errorCode: 'RESULT_ASPECT_RATIO_INVALID', diagnostic: { expectedWidth: 1611, expectedHeight: 603, actualWidth: 1024, actualHeight: 1024, providerWidth: 1536, providerHeight: 1024 } }],
      agentEvents: [{ kind: 'context', at: '2026-12-03T13:30:00Z', detail: '沿用原图尺寸：1611 × 603' }],
    }];
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  const alert = log.getByRole('alert');
  await expect(alert).toContainText('模型返回 1024 × 1024');
  await expect(alert).toContainText('原图 1611 × 603');
  await expect(alert).toContainText('适配画布 1536 × 1024');
  await expect(alert).toContainText('原图未修改');
  await expect(alert.getByRole('button', { name: '重试', exact: true })).toBeVisible();
  await log.getByText('处理过程', { exact: true }).click();
  await expect(log.getByText('沿用原图尺寸：1611 × 603', { exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/designhub-drawing-dimensions.png', animations: 'disabled' });
});
