import { agentRequestSteps } from '../../features/agent/run-model';
import type { AcceptanceReport, AgentArtifact, AgentRun, AgentStep } from '../../features/agent/run-model';
import { isAllowedAgentTool, type AgentTool } from '../../features/agent/tool-contracts';
import { isGeneratedImageDownloadError } from '../../features/tasks/state';
import type { Locale } from '../i18n';
import { t } from './ui';

const interruptionCopy: Record<string, [zh: string, en: string]> = {
  AGENT_REPEATED_PLAN_FAILURE: ['连续三次规划无效，已暂停自动执行。请调整要求或检查模型的工具调用兼容性。', 'Three consecutive plans were invalid. Automatic execution is paused; revise the request or check tool-call compatibility.'],
  AGENT_DUPLICATE_OPERATION: ['重复编辑已停止，已有结果保留。请明确下一步需要的不同修改。', 'Repeated editing was stopped and existing results were retained. Specify the next distinct change.'],
  SEARCH_NOT_CONFIGURED: ['联网搜索未启用，请在设置中启用后继续。', 'Web search is disabled. Enable it in settings before continuing.'],
  SEARCH_CONFIG_INVALID: ['搜索服务地址配置有误，请检查设置后继续。', 'The search service configuration is invalid. Check settings before continuing.'],
  SEARCH_CREDENTIAL_REQUIRED: ['备用搜索与网页读取服务缺少密钥，请配置 Tavily 密钥后继续；增加搜索额度无法解决此问题。', 'The fallback search and page reader need a Tavily key. Configure it before continuing; a higher search allowance will not resolve this.'],
  SEARCH_HTTP_401: ['搜索服务密钥无效，请更新后继续。', 'The search service key is invalid. Update it before continuing.'],
  SEARCH_HTTP_403: ['搜索服务拒绝了访问，请检查账号权限后继续。', 'The search service denied access. Check account permissions before continuing.'],
  AGENT_STOPPED: ['已按你的操作停止本轮处理。你可以发送新的要求。', 'This request was stopped as requested. You can send a new request.'],
  AGENT_PAUSED: ['本轮处理已暂停。发送“继续”可接着处理，也可以补充或调整要求。', 'This request is paused. Send “continue” to proceed, or add or change your requirements.'],
  AGENT_CONTEXT_COMPACTION_TIMEOUT: ['整理历史对话超时，原对话已保留。请稍后重试。', 'Conversation summarization timed out. Your history is intact. Try again later.'],
  LOCAL_STORAGE_WRITE_FAILED: ['本地保存失败。请检查存储空间和写入权限后发送“继续”。', 'Local save failed. Check free space and write permissions, then send “continue”.'],
  AGENT_RESTART_PAUSED: ['上次处理在应用退出或中断后暂停。发送“继续”可接着处理。', 'The previous request was paused after the app closed or was interrupted. Send “continue” to proceed.'],
  PROVIDER_STAGE_TIMEOUT: ['模型响应超时，本轮处理已暂停。请稍后发送“继续”重试。', 'The model response timed out and this request is paused. Send “continue” to retry later.'],
  PROVIDER_RESPONSE_INVALID: ['模型服务已返回响应，但内容无法解析。本轮已暂停；请检查模型或 API 兼容设置，调整后再继续。', 'The model returned a response that could not be parsed. This request is paused; check model or API compatibility settings before continuing.'],
  PROVIDER_HTTP_ERROR: ['模型请求失败或连接超时。本轮已暂停；请检查网络、API 地址和服务状态，确认恢复后再继续。', 'The model request failed or timed out connecting. This request is paused; check the network, API address, and service status before continuing.'],
  GENERATED_IMAGE_DOWNLOAD_TIMEOUT: ['图片已生成，但下载结果超时。本轮已暂停；发送“继续”会重试取回已生成图片，不会重新生图。', 'The image was generated, but downloading it timed out. This request is paused; send “continue” to retry fetching the existing image without generating it again.'],
  AGENT_RUN_TIME_EXCEEDED: ['本轮已到时间上限。可在对话设置中提高上限后发送“继续”。', 'This request reached its time limit. Raise the limit in conversation settings and send “continue”.'],
  AGENT_COST_LIMIT_EXCEEDED: ['下一次调用会超过本轮费用上限。可在对话设置中调整上限后发送“继续”。', 'The next call would exceed the request cost cap. Adjust it in conversation settings and send “continue”.'],
  AGENT_COST_RATE_REQUIRED: ['下一次调用缺少费用上限。请在对话设置中补充对应费率后发送“继续”。', 'The next call has no configured ceiling. Add it in conversation settings and send “continue”.'],
  AGENT_PLAN_INVALID: ['模型返回的执行方案无法使用，本轮处理已暂停。发送“继续”可重新规划。', 'The model returned an unusable plan and this request is paused. Send “continue” to plan again.'],
  PROVIDER_TOOL_RESPONSE_INVALID: ['模型返回的执行方案无法使用，本轮处理已暂停。发送“继续”可重新规划。', 'The model returned an unusable plan and this request is paused. Send “continue” to plan again.'],
  AGENT_TOOL_PARAMS_INVALID: ['模型提供的操作参数无法使用，本轮处理已暂停。发送“继续”可重新规划。', 'The model supplied unusable operation parameters and this request is paused. Send “continue” to plan again.'],
  TRANSPARENCY_REQUIRED: ['抠图服务没有返回带透明背景和可见前景的图片，本轮已暂停。', 'The cutout service did not return an image with a transparent background and visible foreground. This request is paused.'],
  GENERATED_IMAGE_URL_NOT_IMAGE: ['结果链接未提供可读取的图片。发送“继续”会重新检查同一个链接。', 'The result link did not provide a readable image. Send “continue” to check the same link again.'],
  AGENT_REPEATED_TOOL_FAILURE: ['同一操作连续失败，已暂停自动重试以避免重复执行。请补充或调整要求后继续。', 'The same operation failed repeatedly. Automatic retries are paused to prevent a loop. Clarify or change the request before continuing.'],
  AGENT_CORRECTION_NO_PROGRESS: ['无法确认这次修正改善了原问题，已暂停重复编辑。请提供参考图，或明确指出需要修改的部位和目标效果。', 'The correction did not show verified improvement, so further edits are paused. Provide a reference image or specify the area and desired change.'],
  AGENT_TOOL_UNAVAILABLE: ['本轮需要的工具当前不可用，处理已暂停。你可以调整要求后继续。', 'A tool needed for this request is unavailable and processing is paused. Change your requirements to proceed.'],
  AGENT_APPROVAL_REJECTED: ['你已拒绝本次确认，后续处理已暂停。可以发送新的要求或调整处理方式。', 'You declined the confirmation, so further processing is paused. Send a new request or change the approach.'],
  AGENT_BUDGET_POLICY_UPDATED: ['执行额度规则已更新，旧任务已暂停。发送“继续”可按当前规则接着处理。', 'Execution limits have changed and the previous request is paused. Send “continue” to proceed under the current rules.'],
  CONTEXT_REQUIRED_TOO_LARGE: ['本轮要求和必要上下文超出模型容量，处理已暂停。请精简要求，或在连接设置中调整上下文额度后继续。', 'The request and required context exceed the model capacity, so processing is paused. Shorten the request or adjust context limits in connection settings before continuing.'],
  AGENT_USER_ACCEPTED: ['已接受当前结果，后续处理已暂停。你可以继续说明下一步要求。', 'The current result was accepted and further processing is paused. Tell me what to do next.'],
};

export const agentRunInterruptionCopy = (locale: Locale, run: AgentRun): string => {
  if (run.pauseReason === 'PROVIDER_RESULT_UNKNOWN' || run.steps.some((step) => step.state === 'unknown' && step.paid)) return t(locale, '本轮处理已中断，但有图片请求的结果尚未确认。请先核对已有结果；再次提交图片请求可能产生额外费用。', 'This request was interrupted, but an image request still has an unconfirmed result. Check the available results first; submitting another image request may incur an additional charge.');
  const currentSteps = agentRequestSteps(run);
  const savedImage = run.artifacts.some((artifact) => artifact.kind === 'image' && currentSteps.some((step) => step.id === artifact.sourceStepId && step.tool !== 'inspect-image' && step.state === 'completed'));
  if (savedImage && ['PROVIDER_HTTP_ERROR', 'PROVIDER_STAGE_TIMEOUT', 'PROVIDER_RATE_LIMITED'].includes(run.pauseReason ?? '')) return t(locale, '图片已生成并保存到画布，后续规划因连接异常暂停。发送“继续”可接着处理，已有图片会保留。', 'The image was generated and saved to the canvas. A connection problem paused subsequent planning. Send “continue” to proceed; the saved image will be retained.');
  const copy = run.pauseReason && Object.hasOwn(interruptionCopy, run.pauseReason) ? interruptionCopy[run.pauseReason] : undefined;
  if (copy) return t(locale, ...copy);
  if (isGeneratedImageDownloadError(run.pauseReason)) return t(locale, '图片已生成，但下载结果失败。本轮已暂停；请检查网络后发送“继续”，重试取回已有图片，不会重新生图。', 'The image was generated, but downloading it failed. This request is paused; check the network and send “continue” to retrieve the existing image without generating it again.');
  if (run.state === 'stopped') return t(locale, '本轮处理已停止。你可以发送新的要求。', 'This request has stopped. You can send a new request.');
  if (run.state === 'partial') return t(locale, '本轮仅完成了部分处理。你可以查看已有结果，继续说明需要调整的地方。', 'Only part of this request was completed. Review the available results and tell me what to adjust.');
  if (run.state === 'failed') return t(locale, '本轮处理未能完成。你可以发送“继续”重试，或调整要求。', 'This request could not be completed. Send “continue” to retry, or change your requirements.');
  return t(locale, '本轮处理遇到问题，已暂停。你可以发送“继续”重试，或补充要求。', 'This request encountered a problem and is paused. Send “continue” to retry, or add requirements.');
};

const operationLabels: Record<AgentTool, [zh: string, en: string]> = {
  'read-project': ['读取项目上下文', 'Read project context'],
  'read-canvas': ['读取画布', 'Read canvas'],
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
  ['Current project context loaded', ['已读取项目上下文', 'Project context loaded']],
  ['Checked image exported', ['已导出通过检查的图片', 'Checked image exported']],
  ['Memory recorded with source provenance', ['已保存项目记忆和出处', 'Project memory and its source saved']],
  ['Response provided', ['已回复', 'Response provided']],
  ['Public evidence retrieved; claims require source verification', ['已获取公开来源，相关事实待核实', 'Public sources retrieved and claims await verification']],
]);

export const agentRunCompletionCopy = (locale: Locale, run: AgentRun): string => {
  const exports = run.artifacts.filter((artifact) => artifact.kind === 'export').length;
  if (exports) return t(locale, `已导出 ${exports} 个文件。`, `Exported ${exports} ${exports === 1 ? 'file' : 'files'}.`);
  const completed = run.steps.filter((step) => step.state === 'completed' && step.tool !== 'discuss');
  const imageTools: Record<string, [string, string]> = {
    'generate-image': ['已生成图片', 'Image generated'], 'edit-image': ['已编辑图片', 'Image edited'],
    'remove-background': ['已移除背景', 'Background removed'], 'replace-background': ['已替换背景', 'Background replaced'],
    inpaint: ['已完成局部重绘', 'Inpainting complete'], expand: ['已扩展画面', 'Image expanded'],
    'smart-crop': ['已智能裁剪', 'Image cropped'], upscale: ['已放大图片', 'Image upscaled'],
    resize: ['已调整尺寸', 'Image resized'], 'remove-watermark': ['已移除水印', 'Watermark removed'],
  };
  const operations = [...new Set(completed.filter((step) => Object.hasOwn(imageTools, step.tool)).map((step) => t(locale, ...imageTools[step.tool])))];
  if (operations.length) return t(locale, `${operations.join('；')}，可在画布查看结果。`, `${operations.join('; ')}. View the result on the canvas.`);
  const meaningful = completed.filter((step) => step.tool !== 'export-image');
  if (meaningful.length) return t(locale, `已完成：${[...new Set(meaningful.map((step) => agentRunStepLabel(locale, step)))].join('、')}。`, `Completed: ${[...new Set(meaningful.map((step) => agentRunStepLabel(locale, step)))].join(', ')}.`);
  return t(locale, '已完成本轮处理。', 'This request is complete.');
};

export const agentRunStepLabel = (locale: Locale, step: AgentStep): string => {
  if (step.tool === 'discuss' && step.summary) return step.summary;
  if (step.tool === 'inspect-image' && step.params.purpose === 'reference') return t(locale, '理解参考图', 'Understand reference images');
  if (step.tool === 'inspect-image' && step.params.purpose === 'output') return t(locale, '检查生成结果', 'Check generated result');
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
