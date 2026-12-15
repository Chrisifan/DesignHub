import { createHash } from 'node:crypto';
import { isAgentParams, type AgentRun, type AgentStep, type ApprovalRequest } from '../../features/agent/run-model';
import type { FeishuInteraction } from '../storage/feishu-state';

const toolLabels: Record<string, string> = {
  planner: '规划下一步', 'read-project': '读取项目信息', 'generate-image': '生成图片', 'edit-image': '编辑图片',
  'inspect-image': '检查图片', 'export-image': '导出图片', 'remember-requirement': '保存需求', discuss: '回复需求',
  'search-web': '联网搜索', 'read-web': '读取网页', 'remove-background': '去除背景', 'replace-background': '替换背景',
  inpaint: '局部重绘', expand: '扩展画面', 'smart-crop': '智能裁剪', upscale: '提升清晰度', resize: '调整尺寸', 'remove-watermark': '去除水印',
};
const budgetLabels: Record<string, string> = {
  imageCalls: '图片生成与编辑', searches: '联网搜索', reasoningCalls: '推理调用', extracts: '网页读取', toolExecutions: '工具执行', correctionsPerImage: '每张图片纠错',
};
const approvalReasons: Record<string, string> = {
  AGENT_BUDGET_EXCEEDED: '当前使用上限不足以完成下一步，需要你的同意后调整。',
  AGENT_WATERMARK_RIGHTS_REQUIRED: '请确认你有权处理这张图片并移除水印。',
  PROVIDER_RESULT_UNKNOWN: '上次操作的结果尚未确认，需要你决定是否重试。',
};
const clarificationQuestions: Record<string, string> = {
  AGENT_DELIVERY_CLARIFICATION: '请补充你期望的图片数量、画幅或具体要求（单次支持 1–8 张图片）。',
  AGENT_DELIVERY_INCOMPLETE: '已有结果会保留，还需要补充或调整哪些内容？',
  AGENT_CORRECTION_NO_PROGRESS: '当前修改没有取得进展，你希望调整哪些要求或提供哪些新的参考？',
  AGENT_DUPLICATE_OPERATION: '这项操作可能已经执行过，你希望修改已有结果，还是补充新的要求？',
  AGENT_REPEATED_TOOL_FAILURE: '同一操作连续失败，你希望如何调整要求后再继续？',
  AGENT_REPEATED_PLAN_FAILURE: '暂时无法安排有效的下一步，请补充更具体的设计要求。',
};
const approvalText = (approval: ApprovalRequest, tool: string) => {
  const limits = Object.entries(approval.requestedLimits ?? {}).map(([key, count]) => `${budgetLabels[key] ?? '其他操作'}上限：${count} 次`).join('；');
  const reason = approvalReasons[approval.reason] ?? (approval.kind === 'budget' ? approvalReasons.AGENT_BUDGET_EXCEEDED : '执行下一步前需要你的授权。');
  return `请回复本条消息，发送“确认”或“拒绝”。\n需要确认：${reason}\n步骤：${toolLabels[tool] ?? '任务操作'}\n${approval.kind === 'retry-unknown' ? '上次付费操作结果未知；确认会授权再次执行，可能再次收费。\n' : ''}${limits ? '请求调整使用上限：\n' + limits + '。\n' : ''}如需区分多个待处理提示，也可指定提示编号：发送“确认 {token}”或“拒绝 {token}”。`;
};
const inputText = (step: AgentStep) => {
  const label = toolLabels[step.tool] ?? '任务操作';
  if (step.tool === 'export-image' || ['AGENT_EXPORT_DIRECTORY_REQUIRED', 'AGENT_EXPORT_DIRECTORY_INVALID'].includes(step.errorCode ?? '')) {
    return `需要补充：${label}。请在桌面端选择导出目录${step.errorCode === 'AGENT_EXPORT_DIRECTORY_INVALID' ? '（原目录已不可用）' : ''}，完成后可回到飞书发送“继续”。本机目录选择需在桌面端完成，无法通过聊天设置。`;
  }
  const mask = ['inpaint', 'remove-watermark'].includes(step.tool) || step.errorCode === 'AGENT_MASK_REQUIRED';
  return `需要补充步骤参数：${label}。\n请回复本条消息，发送“输入 {"参数名":"参数值"}”（JSON），参数由与桌面端相同的后端校验。普通聊天不能代替参数修改。${mask ? '\n请先在桌面端准备遮罩并提供其素材编号，或直接在桌面端完成遮罩输入；飞书不能代替绘制和选择本地遮罩。' : ''}\n如需区分多个待处理提示，也可发送“输入 {token} {"参数名":"参数值"}”。`;
};
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export type PendingFeishuInteraction = Pick<FeishuInteraction, 'kind' | 'targetId' | 'fingerprint'> & { text: string };
/** Snapshot hashes store no tool parameters or local paths in the transport state. */
export const pendingFeishuInteractions = (run: AgentRun): PendingFeishuInteraction[] => {
  const result: PendingFeishuInteraction[] = [];
  if (run.state === 'waiting-approval') for (const approval of run.approvals ?? []) {
    if (approval.state !== 'pending') continue;
    const step = approval.stepId === 'planner' ? { id: 'planner', tool: 'planner', params: {} } : run.steps.find(entry => entry.id === approval.stepId);
    if (!step || approval.fingerprint !== JSON.stringify({ revision: run.revision, id: step.id, tool: step.tool, params: step.params })) continue;
    result.push({ kind: 'approval', targetId: approval.id, fingerprint: digest({ state: run.state, approval }), text: approvalText(approval, step.tool) });
  }
  if (['waiting-input', 'paused'].includes(run.state)) {
    const steps = run.steps.filter(step => step.state === 'waiting-input');
    for (const step of steps) result.push({ kind: 'input', targetId: step.id, fingerprint: digest({ revision: run.revision, state: run.state, step }), text: inputText(step) });
    if (!steps.length && run.state === 'waiting-input') result.push({ kind: 'clarification', targetId: 'clarification', fingerprint: digest({ revision: run.revision, state: run.state, reason: run.pauseReason, messageId: run.messages?.at(-1)?.id }), text: `${clarificationQuestions[run.pauseReason ?? ''] ?? '请补充你的具体要求。'}请直接回复本条消息。\n如需区分多个待处理提示，也可发送“补充 {token} 你的回答”。` });
  }
  if (['paused', 'partial', 'failed', 'completed', 'waiting-input'].includes(run.state)) for (const step of run.steps) {
    if (step.tool !== 'inspect-image' || step.state !== 'completed' || !step.acceptance || step.acceptance.status === 'passed') continue;
    result.push({ kind: 'acceptance', targetId: step.id, fingerprint: digest({ revision: run.revision, state: run.state, step }), text: `图片检查尚未通过（${({ partial: '部分通过', failed: '未通过', unverified: '尚未验证' } as Record<string, string>)[step.acceptance.status] ?? '待确认'}）。请查看图片后发送“验收 {token}”以人工接受检查结果；这与桌面端的人工验收相同。` });
  }
  return result;
};
export const feishuInteractionToken = (scope: { appId: string; ownerId: string; chatId: string; libraryId: string; projectId: string; runId: string }, pending: PendingFeishuInteraction) => 'fi-' + digest({ ...scope, kind: pending.kind, targetId: pending.targetId, fingerprint: pending.fingerprint }).slice(0, 32);
export type FeishuInteractionCommand = { action: 'approve' | 'reject' | 'input' | 'accept' | 'clarify'; target?: string; params?: Record<string, unknown>; text?: string; invalid?: boolean };
export const parseFeishuInteractionCommand = (content: string): FeishuInteractionCommand | undefined => {
  const confirmation = /^(确认|拒绝|验收|\/approve|\/reject|\/accept)(?:\s+([^\n]+))?$/u.exec(content);
  if (confirmation) return { action: ['确认', '/approve'].includes(confirmation[1]) ? 'approve' : ['拒绝', '/reject'].includes(confirmation[1]) ? 'reject' : 'accept', ...(confirmation[2] ? { target: confirmation[2].trim() } : {}) };
  const input = /^(输入|\/input)(?:\s+([\s\S]*))?$/u.exec(content);
  if (input) {
    const fields = /^(?:(\S+)\s+)?(\{[\s\S]*\})$/u.exec(input[2] ?? '');
    try { const params: unknown = fields ? JSON.parse(fields[2]) : undefined; return isAgentParams(params) ? { action: 'input', target: fields?.[1], params } : { action: 'input', invalid: true }; }
    catch { return { action: 'input', invalid: true }; }
  }
  const clarification = /^(?:补充|\/answer)\s+(fi-[a-f0-9]{32})\s+([\s\S]+)$/u.exec(content);
  if (clarification) return { action: 'clarify', target: clarification[1], text: clarification[2] };
  return undefined;
};
