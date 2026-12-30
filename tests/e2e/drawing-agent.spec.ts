import { expect, test } from 'playwright/test';
import { gotoTestWorkspace } from './test-workspace';

test('shows past drawing results and directs interrupted drawing work to the project conversation', async ({ page }) => {
  await gotoTestWorkspace(page, null, { imageConnected: true });
  await page.evaluate(() => {
    const createdAt = '2026-12-03T00:00:00Z';
    const source = { kind: 'project' as const, id: 'project-e2e' };
    window.designhub!.listTasks = async () => [
      {
        id: 'completed-drawing', requestId: 'completed-request', requestText: '制作一张夏日产品海报',
        agentTurn: true, state: 'completed', cancelRequested: false, attempt: 1, capability: 'design-generation', source, createdAt,
        result: { assetIds: ['saved-poster'] }, generationSlots: [{ id: 'primary', direction: '海报', state: 'completed', attempt: 1, assetId: 'saved-poster', review: { verdict: 'passed', summary: '标题符合要求', issues: [] } }],
      },
      {
        id: 'interrupted-drawing', requestId: 'interrupted-request', requestText: '制作一张冬日海报',
        agentTurn: true, state: 'unknown', cancelRequested: false, attempt: 1, capability: 'design-generation', source, createdAt,
      },
    ];
    window.designhub!.listProjectDesigns = async () => [{ id: 'poster', assetId: 'saved-poster', sourceTaskId: 'completed-drawing', projectId: source.id, title: '夏日海报', width: 100, height: 100, createdAt }];
  });
  await page.getByRole('button', { name: '打开项目 春间市集', exact: true }).click();
  const log = page.getByRole('log', { name: '对话记录' });
  await expect(log.getByRole('button', { name: '在画布中查看 夏日海报' })).toBeVisible();
  await expect(log.getByRole('button', { name: '夏日海报：已检查，查看详情' })).toBeVisible();
  await expect(log.getByRole('alert').getByText(/在下方对话重新发送/)).toBeVisible();
  await expect(log.getByRole('button', { name: '重试' })).toHaveCount(0);
});
