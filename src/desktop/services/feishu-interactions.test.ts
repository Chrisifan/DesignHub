// @vitest-environment node
import { expect, it } from 'vitest';
import type { AgentRun } from '../../features/agent/run-model';
import { pendingFeishuInteractions } from './feishu-interactions';

const approvalRun = () => {
  const step = { id: 'step', tool: 'generate-image', params: {}, state: 'pending', dependsOn: [], attempt: 0 };
  return { id: 'run', state: 'waiting-approval', revision: 0, steps: [step], approvals: [{ id: 'approval', kind: 'budget', stepId: step.id, fingerprint: JSON.stringify({ revision: 0, id: step.id, tool: step.tool, params: step.params }), reason: 'AGENT_BUDGET_EXCEEDED', state: 'pending', requestedLimits: { imageCalls: 10, searches: 12, reasoningCalls: 100 } }] } as unknown as AgentRun;
};

it('leads approval prompts with direct replies and describes budget allowances in Chinese', () => {
  const text = pendingFeishuInteractions(approvalRun())[0].text;
  expect(text).toMatch(/^请回复本条消息，发送“确认”或“拒绝”。/u);
  expect(text).toContain('生成图片');
  expect(text).toContain('图片生成与编辑上限：10 次');
  expect(text).toContain('联网搜索上限：12 次');
  expect(text).toContain('推理调用上限：100 次');
  expect(text).toContain('也可指定提示编号');
  expect(text).not.toMatch(/imageCalls|reasoningCalls|AGENT_BUDGET_EXCEEDED|\{"/u);
});

it('translates rights approval while preserving the explicit unknown paid-result retry warning', () => {
  const run = approvalRun();
  run.steps[0].tool = 'remove-watermark';
  run.approvals[0].fingerprint = JSON.stringify({ revision: 0, id: run.steps[0].id, tool: run.steps[0].tool, params: run.steps[0].params });
  run.approvals[0].kind = 'tool'; run.approvals[0].reason = 'AGENT_WATERMARK_RIGHTS_REQUIRED';
  expect(pendingFeishuInteractions(run)[0].text).toContain('确认你有权处理这张图片并移除水印');
  expect(pendingFeishuInteractions(run)[0].text).toContain('步骤：去除水印');
  run.approvals[0].kind = 'retry-unknown'; run.approvals[0].reason = 'PROVIDER_RESULT_UNKNOWN';
  expect(pendingFeishuInteractions(run)[0].text).toContain('上次付费操作结果未知；确认会授权再次执行，可能再次收费。');
});

it('shows native mask and folder instructions only for the relevant input steps', () => {
  const run = approvalRun(); run.state = 'waiting-input'; run.approvals = []; run.steps[0].state = 'waiting-input';
  let text = pendingFeishuInteractions(run)[0].text;
  expect(text).toContain('JSON'); expect(text).not.toMatch(/遮罩|导出目录/u);
  run.steps[0].tool = 'inpaint';
  text = pendingFeishuInteractions(run)[0].text;
  expect(text).toContain('请先在桌面端准备遮罩'); expect(text).not.toContain('导出目录');
  run.steps[0].tool = 'export-image'; run.steps[0].errorCode = 'AGENT_EXPORT_DIRECTORY_REQUIRED';
  text = pendingFeishuInteractions(run)[0].text;
  expect(text).toContain('请在桌面端选择导出目录'); expect(text).not.toContain('遮罩');
});

it('turns known clarification reasons into human questions with a generic fallback', () => {
  const run = approvalRun(); run.state = 'waiting-input'; run.steps = []; run.approvals = []; run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION';
  expect(pendingFeishuInteractions(run)[0].text).toContain('请补充你期望的图片数量、画幅或具体要求');
  run.pauseReason = 'AGENT_DELIVERY_INCOMPLETE';
  expect(pendingFeishuInteractions(run)[0].text).toContain('还需要补充或调整哪些内容');
  run.pauseReason = 'UNRECOGNIZED_INTERNAL_CODE';
  expect(pendingFeishuInteractions(run)[0].text).toContain('请补充你的具体要求');
  expect(pendingFeishuInteractions(run)[0].text).not.toContain('UNRECOGNIZED_INTERNAL_CODE');
});
