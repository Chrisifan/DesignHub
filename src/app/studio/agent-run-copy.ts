import type { AcceptanceReport, AgentArtifact, AgentStep } from '../../features/agent/run-model';
import { isAllowedAgentTool, type AgentTool } from '../../features/agent/tool-contracts';
import type { Locale } from '../i18n';
import { t } from './ui';

const operationLabels: Record<AgentTool, [zh: string, en: string]> = {
  'read-project': ['读取项目', 'Read project'],
  'generate-image': ['生成图片', 'Generate image'],
  'edit-image': ['编辑图片', 'Edit image'],
  'remove-background': ['移除背景', 'Remove background'],
  'replace-background': ['替换背景', 'Replace background'],
  inpaint: ['局部重绘', 'Inpaint'],
  expand: ['扩展画面', 'Expand image'],
  'smart-crop': ['智能裁剪', 'Smart crop'],
  upscale: ['放大图片', 'Upscale image'],
  resize: ['调整尺寸', 'Resize image'],
  'remove-watermark': ['移除水印', 'Remove watermark'],
  'inspect-image': ['检查图片', 'Inspect image'],
  'export-image': ['导出图片', 'Export image'],
  'remember-requirement': ['保存项目要求', 'Save project requirement'],
  discuss: ['回复', 'Respond'],
  'search-web': ['查找来源', 'Find sources'],
  'read-web': ['读取来源', 'Read sources'],
};

const checkCopy = new Map<string, [zh: string, en: string]>([
  ['Image can be decoded', ['图片可解码', 'Image can be decoded']],
  ['Required pixel dimensions', ['核对像素尺寸', 'Check required pixel dimensions']],
  ['Contains transparent pixels', ['包含透明像素', 'Contains transparent pixels']],
  ['Contains no transparent pixels', ['不含透明像素', 'Contains no transparent pixels']],
  ['Required exact text', ['核对指定文字', 'Check exact text']],
  ['Visual inspection unavailable', ['无法进行视觉检查', 'Visual inspection unavailable']],
  ['Image saved for inspection', ['图片已保存，等待检查', 'Image saved for inspection']],
  ['Intermediate image saved and used in the workflow', ['中间图片已用于后续步骤', 'Intermediate image used in a later step']],
  ['Image requirement resolved by a later inspection', ['后续检查已通过', 'Resolved by later inspection']],
  ['Current project context loaded', ['已读取项目信息', 'Project context loaded']],
  ['Checked image exported', ['已导出通过检查的图片', 'Checked image exported']],
  ['Memory recorded with source provenance', ['已保存项目记忆和出处', 'Project memory and its source saved']],
  ['Response provided', ['已回复', 'Response provided']],
  ['Public evidence retrieved; claims require source verification', ['已获取公开来源，相关事实待核实', 'Public sources retrieved and claims await verification']],
]);

export const agentRunStepLabel = (locale: Locale, step: AgentStep): string => {
  if (step.tool === 'discuss' && step.summary) return step.summary;
  if (step.tool === 'edit-image' && step.correctionOf) return t(locale, '修正图片', 'Correct image');
  return isAllowedAgentTool(step.tool) ? t(locale, ...operationLabels[step.tool]) : t(locale, '任务步骤', 'Task step');
};

export const agentRunCheckLabel = (locale: Locale, check: AcceptanceReport['checks'][number]): string => {
  const historical = check.method === 'user-acceptance' ? /^User accepted \((passed|failed|unverified)\): ([\s\S]+)$/u.exec(check.description) : undefined;
  const description = historical?.[2] ?? check.description;
  const pair = check.method === 'source-evidence' ? undefined : checkCopy.get(description);
  const label = pair ? t(locale, ...pair) : description;
  if (!historical) return label;
  const status = historical[1] === 'failed' ? t(locale, '失败', 'failed') : historical[1] === 'unverified' ? t(locale, '未验证', 'unverified') : t(locale, '通过', 'passed');
  return t(locale, `已手动接受（原状态：${status}）${label}`, `Accepted manually (${status}) · ${label}`);
};

export const agentRunArtifactTitle = (locale: Locale, artifact: AgentArtifact, source: AgentStep | undefined): string => {
  if (artifact.kind === 'export' && artifact.title === 'Exported image') return t(locale, '图片', 'Image');
  if (artifact.kind !== 'image') return artifact.title;
  if (artifact.title === 'Inspected image') return t(locale, '已检查的图片', 'Inspected image');
  if (artifact.title === 'Edited image') return t(locale, '已编辑的图片', 'Edited image');
  if (source && artifact.title === source.tool) return agentRunStepLabel(locale, source);
  return artifact.title;
};
