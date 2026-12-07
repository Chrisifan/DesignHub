import { expect, it } from 'vitest';
import { agentExportRequested, removeUnrequestedExports } from './export-intent';

it.each(['改成3:4海报', '不需要导出', '如何导出PNG？', 'How do I export?', '标题写“导出PNG”', '不要导出，直接展示', '保存到项目画布'])('does not infer export authorization from %s', (goal) => {
  expect(agentExportRequested({ goal })).toBe(false);
});

it.each(['导出PNG', '请保存到本地', '修改完成后导出', 'Export as PNG', 'Save the image to a file', 'Download a PNG'])('recognizes the explicit file request %s', (goal) => {
  expect(agentExportRequested({ goal })).toBe(true);
});

it('uses the latest user message, excluding historical goals and tool/source content', () => {
  expect(agentExportRequested({ goal: 'export', messages: [{ id: 'latest', role: 'user', text: '只改背景', createdAt: new Date().toISOString() }] })).toBe(false);
});

it('removes transitive export dependents while preserving independent image work', () => {
  expect(removeUnrequestedExports([
    { id: 'reply', tool: 'discuss', params: { purpose: 'reply', message: 'Exported' } },
    { id: 'edit', tool: 'edit-image', params: {} },
    { id: 'export', tool: 'export-image', params: {}, dependsOn: ['edit'] },
    { id: 'next', tool: 'read-project', params: {}, dependsOn: ['export'] },
    { id: 'last', tool: 'discuss', params: {}, dependsOn: ['next'] },
    { id: 'after-reply', tool: 'read-project', params: {}, dependsOn: ['reply'] },
  ]).map(({ id }) => id)).toEqual(['edit']);
});
