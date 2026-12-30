import { agentRecoveredStepIds } from '../../features/agent/run-recovery';
import { agentMissingDeliverySlots } from '../../features/agent/run-delivery';
import { isFaceOnlyEdit, preservesImageSubject } from '../../features/agent/image-edit-prompt';
import { useEffect, useRef, useState } from 'react';
import { ThinkingOrbCanvas, type ThinkingOrbMode } from '../../../experiments/thinking-orbs/ThinkingOrbs';
import { type AgentRun, type AgentStep } from '../../features/agent/run-model';
import type { EvidenceSource } from '../../features/agent/evidence';
import { AnalysisMessageBody } from './AnalysisPanel';
import type { ManagedAsset } from '../../features/assets/import-assets';
import { MaskEditor } from '../../features/canvas/MaskEditor';
import type { ImageSize, Region } from '../../features/canvas/selection';
import { rasterizeMask } from '../../features/image-tools/mask-rasterizer';
import { getDesktopApi } from '../../platform/runtime';
import { type AgentRunControl } from '../../platform/agent-contracts';
import type { Locale } from '../i18n';
import { Icon, Select, t } from './ui';
import { LoadingIndicator } from './overlay';
import { agentRunCompletionCopy, agentRunInterruptionCopy, agentRunStepLabel } from './agent-run-copy';
import { ExportFileLink } from './ExportFileLink';
import './conversation-run.css';
import { useStreamedText } from './use-streamed-text';
import { RunElapsedTime } from './RunElapsedTime';

type RunPatch = Omit<AgentRunControl, 'libraryId' | 'projectId' | 'runId'>;
type RunControl = (patch: RunPatch, onSuccess?: () => void) => Promise<void>;
const states: Record<string, [string, string]> = { running: ['运行中', 'Running'], paused: ['已暂停', 'Paused'], 'waiting-input': ['等待输入', 'Waiting for input'], 'waiting-approval': ['等待确认', 'Waiting for approval'], completed: ['已完成', 'Completed'], partial: ['部分完成', 'Partially completed'], failed: ['失败', 'Failed'], stopped: ['已停止', 'Stopped'], pending: ['待执行', 'Pending'], blocked: ['已阻塞', 'Blocked'], unknown: ['结果未知', 'Result unknown'], passed: ['通过', 'Passed'], unverified: ['未验证', 'Unverified'] };
const reasons: Record<string, [string, string]> = {
  AGENT_REPEATED_PLAN_FAILURE: ['连续三次无法形成有效操作，已暂停。请调整要求或检查模型的工具调用兼容性。', 'Three consecutive plans were invalid. Processing is paused; revise the request or check tool-call compatibility.'],
  AGENT_DUPLICATE_OPERATION: ['同一图片上的重复操作已停止，已有结果保留。请指出不同的修改目标。', 'A repeated operation on the same image was stopped. Existing results are retained; specify a different change.'],
  AGENT_DELIVERY_INCOMPLETE: ['本轮还有未完成的交付项。可以补充要求后继续。', 'Some deliverables are incomplete. Add guidance to continue.'],
  AGENT_EXPORT_RECEIPT_MISMATCH: ['无法验证导出文件，可能已移动、删除或修改。', 'An exported file could not be verified. It may have moved, changed, or been removed.'],
  AGENT_CANVAS_TARGET_AMBIGUOUS: ['请在画布上选中一张要处理的设计，再继续。', 'Select one design on the canvas to continue.'],
  AGENT_REVISION_TARGET_AMBIGUOUS: ['请用尺寸或序号指明一张已生成的图片。其他交付项仍会保留。', 'Specify a generated image by size or number. Other deliverables are retained.'],
  AGENT_CANVAS_TARGET_MISMATCH: ['当前操作对应的图片与画布选择不一致。', 'The operation does not match the canvas selection.'],
  AGENT_CANVAS_REGION_REQUIRED: ['请先在要编辑的图片上框选区域。', 'Mark the area on the image before editing.'],
  AGENT_CANVAS_REGION_INVALID: ['选区超出原图范围，请重新框选。', 'The selection extends beyond the source image. Select the area again.'],
  AGENT_IMAGE_FORBIDDEN: ['本次要求禁止生成或修改图片。', 'This request disallows generating or editing images.'],
  AGENT_DELIVERY_CLARIFICATION: ['请将单批图片数量设为 1 至 8 张，或说明如何分批。', 'Choose 1 to 8 images for this batch, or specify separate batches.'],
  AGENT_DELIVERY_TEXT_AMBIGUOUS: ['请重新发送出图要求，并注明每张图各用哪段文字。', 'Please restate the image request and specify the text for each output.'],
  SEARCH_IMAGE_INVALID: ['来源没有返回可解码的图片，请换一个图片链接或提供参考图。', 'The source did not return a decodable image. Use another image URL or provide a reference.'],
  SEARCH_RESPONSE_TOO_LARGE: ['来源内容超过读取大小限制，请改用较小的图片或其他来源。', 'The source exceeds the download size limit. Use a smaller image or another source.'],
  SEARCH_URL_NOT_PUBLIC: ['来源地址未通过公网检查，已阻止访问。请检查链接与代理设置，重复搜索不会修复地址问题。', 'The source failed the public address check. Check its URL and proxy settings; repeating the search will not fix it.'],
  SEARCH_CREDENTIAL_REQUIRED: ['网页读取与备用搜索需要 Tavily 密钥，请在连接设置中配置。', 'Page reading and fallback search need a Tavily key in connection settings.'],
  SEARCH_NOT_CONFIGURED: ['联网搜索未启用，请检查设置。', 'Web search is disabled. Check settings.'],
  SEARCH_CONFIG_INVALID: ['搜索服务地址配置有误，请检查设置。', 'The search service configuration is invalid. Check settings.'],
  SEARCH_NO_RESULTS: ['没有取得可用的来源内容，请改用其他来源或提供参考图。', 'No usable source content was retrieved. Use another source or provide a reference image.'],
  SEARCH_TIMEOUT: ['读取来源超时，请检查网络或改用其他来源。', 'Source retrieval timed out. Check the network or use another source.'],
  SEARCH_REQUEST_FAILED: ['搜索服务连接失败，请检查网络与服务状态。', 'The search service connection failed. Check the network and service status.'],
  SEARCH_HTTP_401: ['搜索服务密钥无效，请更新后继续。', 'The search service key is invalid. Update it before continuing.'],
  SEARCH_HTTP_403: ['搜索服务拒绝访问，请检查账号权限。', 'The search service denied access. Check account permissions.'],
  PROVIDER_SEARCH_TIMEOUT: ['模型联网搜索超时，请稍后重试。', 'The model web search timed out. Try again later.'],
  CONTEXT_REQUIRED_TOO_LARGE: ['目标和必要上下文超出模型窗口，请缩短目标或调整上下文额度。', 'The required context exceeds the model window. Shorten the goal or adjust context limits.'],
  PROVIDER_CONTEXT_LENGTH_EXCEEDED: ['模型拒绝了超出上下文窗口的请求；历史压缩后仍无法继续。请缩短要求或调整模型上下文额度。', 'The provider rejected the request for exceeding its context window. Compaction did not make it fit; shorten the request or adjust the configured context window.'],
  AGENT_CONTEXT_COMPACTION_FAILED: ['历史上下文整理失败，原对话已保留。请缩短较早要求或调整上下文额度后继续。', 'Conversation compaction failed; the original history was preserved. Shorten older requirements or adjust context limits before continuing.'],
  AGENT_CONTEXT_SUMMARY_INVALID: ['模型未能生成有效的历史摘要，原对话已保留。', 'The model did not produce a valid conversation summary; the original history was preserved.'],
  AGENT_CONTEXT_COMPACTION_INTERRUPTED: ['历史摘要已中断，原对话已保留。', 'Conversation summarization was interrupted. The original history was preserved.'],
  PROVIDER_CONTENT_POLICY_VIOLATION: ['图片服务因内容策略拒绝了这次修正，自动处理已暂停。请调整修正要求后再继续。', 'The image provider rejected this correction under its content policy. Automatic processing is paused; revise the correction request before continuing.'],
  AGENT_BUDGET_EXCEEDED: ['此步骤需要提高预算上限。', 'This step needs a higher budget limit.'],
  PROVIDER_RESULT_UNKNOWN: ['上次请求的结果未知。重试可能再次产生费用。', 'The previous request has an unknown result. Retrying may incur another charge.'],
  AGENT_MASK_REQUIRED: ['请为编辑选择遮罩图片。', 'Choose a mask image for this edit.'],
  AGENT_EXPORT_DIRECTORY_REQUIRED: ['请在设置中指定导出目录，或在此快捷选择，后续导出会自动使用。', 'Set an export folder in Settings or choose one here. Future exports will use it automatically.'],
  AGENT_EXPORT_DIRECTORY_INVALID: ['导出目录已失效或无法写入，请重新选择。', 'The export folder is unavailable or not writable. Choose it again.'],
  AGENT_EXPORT_UNVERIFIED: ['图片尚未通过检查，暂未导出。你可以继续说明需要调整的地方。', 'The image has not passed inspection and was not exported. Tell me what to adjust next.'],
  AGENT_EXPORT_NOT_REQUESTED: ['本次未要求导出，已阻止额外导出。图片仍保留在项目画布中。', 'No export was requested. The extra export was blocked; the image remains on the project canvas.'],
  AGENT_WATERMARK_RIGHTS_REQUIRED: ['仅在您有权移除水印时确认。', 'Approve only if you have the rights to remove the watermark.'],
  AGENT_APPROVAL_REJECTED: ['确认请求已拒绝。', 'The approval request was declined.'],
  AGENT_PROJECT_BUSY: ['请先完成或停止当前任务。', 'Finish or stop the current task first.'],
  AGENT_TOOL_FAILED: ['此步骤未能完成。', 'This step could not finish.'],
  AGENT_TOOL_PARAMS_INVALID: ['此步骤的输入无效。', 'The input for this step is invalid.'],
  AGENT_PAUSED: ['任务已暂停。', 'The task is paused.'],
  AGENT_STOPPED: ['任务已停止。', 'The task has stopped.'],
  AGENT_USER_ACCEPTED: ['已手动接受此结果。', 'You accepted this result.'],
};
const textFor = (locale: Locale, key: string) => {
  const copy = Object.hasOwn(states, key) ? states[key] : Object.hasOwn(reasons, key) ? reasons[key] : undefined;
  return copy ? t(locale, ...copy) : /^[A-Z][A-Z0-9_]+$/u.test(key) ? t(locale, '此步骤未能完成，请检查连接或补充要求。', 'This step could not finish. Check the connection or clarify the request.') : key;
};
const formatContextTokens = (count: number): string => new Intl.NumberFormat().format(count);
const drawingTools = new Set(['generate-image', 'edit-image', 'inpaint', 'replace-background']);
const orbModesByTool = new Map<string, ThinkingOrbMode>([
  ['search-web', 'search'],
  ['read-web', 'read'],
  ['read-project', 'read'],
  ['read-canvas', 'read'],
  ['inspect-image', 'analyze'],
  ['export-image', 'sync'],
  ['remember-requirement', 'write'],
]);

export const ConversationRunMessage = ({ run, locale, readOnly, otherActive = false, historical = false, waitingForPrevious = false, notify, onChanged }: { run: AgentRun; locale: Locale; readOnly: boolean; otherActive?: boolean; historical?: boolean; waitingForPrevious?: boolean; notify: (message: string) => void; onChanged?: () => void | Promise<void> }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const control: RunControl = async (patch, success) => {
    if (readOnly || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const result = await getDesktopApi().controlAgentRun?.({ libraryId: run.libraryId, projectId: run.projectId, runId: run.id, ...patch });
      if (!result) throw new Error('AGENT_ACTION_UNAVAILABLE');
      if (!mounted.current) return;
      success?.(); await onChanged?.();
    } catch (cause) {
      if (!mounted.current) return;
      const code = cause instanceof Error ? Object.keys(reasons).find((value) => cause.message.includes(value)) : undefined;
      const message = code ? textFor(locale, code) : t(locale, '操作未完成，请重试。', 'Could not complete the action. Try again.');
      setError(message); notify(message);
    } finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  };
  const chooseDirectory = async () => {
    if (readOnly || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const chosen = await getDesktopApi().chooseAgentExportDirectory?.({ libraryId: run.libraryId, projectId: run.projectId });
      if (!chosen || !mounted.current) return;
      if (run.state !== 'waiting-input' || !['AGENT_EXPORT_DIRECTORY_REQUIRED', 'AGENT_EXPORT_DIRECTORY_INVALID'].includes(run.pauseReason ?? '')) {
        notify(t(locale, '导出目录已保存，后续导出会自动使用。', 'Export folder saved. Future exports will use it automatically.'));
        return;
      }
      inFlight.current = false;
      await control({ action: 'resume' });
    } catch { if (mounted.current) setError(t(locale, '无法选择导出目录。', 'Could not select an export folder.')); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
  };
  return <div className="conversation-run-response">
    {error && <p role="alert">{error}</p>}
    <RunResponse run={run} locale={locale} disabled={readOnly || busy} otherActive={otherActive} control={control} historical={historical} waitingForPrevious={waitingForPrevious} />
    {!historical && ['AGENT_EXPORT_DIRECTORY_REQUIRED', 'AGENT_EXPORT_DIRECTORY_INVALID'].includes(run.pauseReason ?? '') && <button type="button" disabled={readOnly || busy || otherActive} onClick={() => { void chooseDirectory(); }}>{t(locale, '选择导出目录', 'Choose export folder')}</button>}
    {!historical && run.state === 'completed' && run.artifacts.some((artifact) => artifact.kind === 'export') && <button type="button" disabled={readOnly || busy || otherActive} onClick={() => { void chooseDirectory(); }}>{t(locale, '更改导出目录', 'Change export folder')}</button>}
  </div>;
};

const RunResponse = ({ run, locale, disabled, otherActive, control, historical, waitingForPrevious }: {
  run: AgentRun; locale: Locale; disabled: boolean; otherActive: boolean; control: RunControl; historical: boolean; waitingForPrevious: boolean;
}) => {
  const [processOpen, setProcessOpen] = useState<boolean>();
  const pending = historical ? [] : run.approvals.filter((approval) => approval.state === 'pending');
  const artifacts = run.artifacts.filter((artifact) => artifact.kind === 'export');
  const recovered = agentRecoveredStepIds(run);
  const missingSlots = agentMissingDeliverySlots(run);
  const hasImageOutput = run.artifacts.some((artifact) => artifact.kind === 'image' && run.steps.some((step) => step.id === artifact.sourceStepId && step.tool !== 'inspect-image'));
  const inspections = run.steps.filter(step => step.tool === 'inspect-image' && step.params.purpose !== 'reference' &&
    !step.acceptance?.checks.some(check => check.method === 'reference-observation'));
  const finishedInspection = inspections.some(step => step.state === 'completed');
  const failedInspection = inspections.some(step => step.state === 'failed');
  const hasEvidence = run.artifacts.some((artifact) => artifact.kind === 'evidence');
  const steps = run.steps.filter((step) => step.tool !== 'discuss' && step.state !== 'pending');
  const runningStep = steps.find((step) => step.state === 'running');
  const lastToolIndex = run.steps.reduce((last, step, index) => step.tool !== 'discuss' ? index : last, -1);
  const processSteps = run.steps.filter((step, index) => step.tool !== 'discuss' ? step.state !== 'pending' : step.state === 'completed' && step.summary && (index < lastToolIndex || step.params.purpose === 'progress'));
  const replies = run.steps.filter((step, index) => index > lastToolIndex && step.tool === 'discuss' && step.params.purpose !== 'progress' && step.summary &&
    (step.state === 'completed' || step.state === 'waiting-input' && step.params.purpose === 'clarify')).slice(-1);
  const thinking = !historical && run.state === 'running' && !runningStep && !waitingForPrevious && replies.length === 0;
  const replyingStep = thinking && run.steps.some((step) => step.state === 'running' && step.tool === 'discuss' && step.params.purpose === 'reply');
  const latestCompaction = !historical && run.state === 'running' ? run.contextCompactions?.at(-1) : undefined;
  const activeCompaction = latestCompaction?.status === 'running' ? latestCompaction : undefined;
  const processLive = run.state === 'running' && Boolean(activeCompaction || runningStep || thinking);
  const currentProgress = !historical && !run.pendingGuidance && (!run.progress?.messageId || run.progress.messageId === run.messages?.at(-1)?.id) ? run.progress : undefined;
  const textIdentity = `${run.id}:${run.messages?.at(-1)?.id ?? 'initial'}`;
  const replyText = useStreamedText(replies[0]?.summary || '', `${textIdentity}:reply`, false);
  const showPlannerProgress = Boolean(!activeCompaction && currentProgress && thinking);
  const thinkingText = useStreamedText(showPlannerProgress ? currentProgress?.text ?? '' : '', `${textIdentity}:thinking:${currentProgress?.stepId ?? run.revision}`, showPlannerProgress);
  const hasCompletedAction = steps.some((step) => step.state === 'completed');
  const waitingApproval = !historical && run.state === 'waiting-approval' && pending.length > 0;
  const resultStage = runningStep?.imageResultStage === 'retrieving' ? t(locale, '正在取回结果图片', 'Retrieving result image')
    : runningStep?.imageResultStage === 'saving' ? t(locale, '正在保存到画布', 'Saving to canvas') : undefined;
  const preparingReply = replyingStep || thinking && currentProgress?.kind === 'reply';
  const drawing = drawingTools.has(runningStep?.tool ?? '');
  const orbMode = activeCompaction ? 'analyze' : preparingReply ? 'write' : resultStage ? 'sync' : drawing ? 'generate' : orbModesByTool.get(runningStep?.tool ?? '') ?? 'reason';
  const processLabel = waitingApproval ? t(locale, '等待确认后继续', 'Waiting for approval to continue') : !processLive ? t(locale, '处理过程', 'Process') : activeCompaction ? t(locale, '正在压缩上下文', 'Compacting context') : preparingReply ? t(locale, '正在整理回复', 'Preparing a response') : thinking ? hasCompletedAction ? t(locale, '正在规划下一个步骤', 'Planning the next step') : t(locale, '正在规划处理步骤', 'Planning the steps') : runningStep?.tool === 'inspect-image' && runningStep.params.purpose === 'reference' ? t(locale, '正在理解参考图', 'Understanding reference images') : runningStep?.tool === 'inspect-image' ? t(locale, '正在检查生成结果', 'Checking generated result') : resultStage ?? (drawing ? t(locale, '正在作图', 'Drawing') : t(locale, '正在处理', 'Processing'));
  const needsInput = !historical && run.state === 'waiting-input';
  const waitingForClarification = needsInput && replies[0]?.params.purpose === 'clarify';
  const waitingSubjectEdit = needsInput && run.pauseReason === 'AGENT_MASK_REQUIRED' && run.steps.find((step) =>
    step.state === 'waiting-input' && step.tool === 'edit-image' && !isFaceOnlyEdit(step.params) &&
    preservesImageSubject((run.messages?.find((message) => message.id === step.messageId) ?? run.messages?.at(-1))?.text ?? run.goal));
  const plan = run.plan?.messageId === run.messages?.at(-1)?.id ? run.plan : undefined;
  const hasDeliveryProgress = plan && (plan.items.length > 1 || run.delivery?.slots.some(slot => slot.formats)) &&
    (plan.items.some(item => item.state !== 'pending') || needsInput || run.state === 'partial');
  const qualitySummary = (finishedInspection || failedInspection) && (run.state === 'completed' ||
    run.state === 'partial' && run.pauseReason === 'AGENT_DELIVERY_INCOMPLETE')
    ? !finishedInspection ? t(locale, '质量检查未能完成', 'Quality checks could not finish')
      : run.acceptance.status === 'passed' ? t(locale, '质量检查通过', 'Quality checks passed')
      : run.acceptance.status === 'unverified' ? t(locale, '已检查，部分要求仍无法确认', 'Reviewed; some requirements could not be verified')
        : t(locale, '质量检查发现待修正项', 'Quality checks found issues')
    : undefined;
  const qualityResult = qualitySummary && <p className="conversation-run__quality" data-passed={run.acceptance.status === 'passed'}>
    <Icon name={run.acceptance.status === 'passed' ? 'check' : 'circle-alert'} size={13} />{qualitySummary}
  </p>;
  const qualityAsReply = Boolean(qualityResult && !hasImageOutput && artifacts.length === 0 && replies.length === 0);
  const planStatus = {
    pending: t(locale, '待处理', 'Pending'), running: t(locale, '处理中', 'Running'),
    blocked: t(locale, '受阻', 'Blocked'), review: t(locale, '待检查', 'Needs review'),
    export: t(locale, '待导出', 'Needs export'), completed: t(locale, '已完成', 'Complete'),
    deferred: t(locale, '留待继续', 'Deferred'),
  };
  return <article className="conversation-run__run" aria-label={run.goal}>
    {(thinking || processSteps.length > 0 || Boolean(run.contextCompactions?.length) || !historical && run.state === 'running' || waitingApproval) && <details className={`agent-turn-process conversation-run__process${waitingApproval ? ' conversation-run__process--approval' : ''}`} open={processOpen ?? (processLive || needsInput || waitingApproval)}>
      <summary onClick={(event) => { event.preventDefault(); setProcessOpen((value) => !(value ?? (processLive || needsInput || waitingApproval))); }}>
        {waitingApproval && <Icon name="circle-alert" size={13} />}
        {processLive && <ThinkingOrbCanvas className="agent-process-orb" mode={orbMode} />}
        <span className={waitingApproval ? 'conversation-run__approval-status' : processLive ? 'agent-progress-text' : undefined} role={processLive || waitingApproval ? 'status' : undefined}>{processLabel}</span>
        <RunElapsedTime startedAt={activeCompaction?.startedAt ?? run.messages?.at(-1)?.createdAt ?? run.createdAt} locale={locale} active={!historical && run.state === 'running'} />
        <Icon name="chevron-down" size={13} />
      </summary>
      <ol className="conversation-run__steps">
      {(run.contextCompactions ?? []).map((compaction) => <li key={compaction.id} className={`conversation-run__compaction conversation-run__compaction--${compaction.status}`}>
        <div className="conversation-run__step-line"><Icon name={compaction.status === 'failed' ? 'circle-alert' : compaction.status === 'completed' ? 'check' : 'clock'} size={12} />
          <span>{compaction.status === 'running' ? t(locale, `正在为 ${compaction.messageIds.length} 条较早消息生成摘要`, `Summarizing ${compaction.messageIds.length} earlier ${compaction.messageIds.length === 1 ? 'message' : 'messages'}`) : compaction.status === 'completed' ? t(locale, '已压缩较早对话', 'Earlier conversation compacted') : t(locale, '上下文压缩未完成', 'Context compaction failed')}</span>
          <small>{compaction.afterTokens === undefined ? `~${formatContextTokens(compaction.beforeTokens)} ${t(locale, 'tokens', 'tokens')}` : `~${formatContextTokens(compaction.beforeTokens)} → ~${formatContextTokens(compaction.afterTokens)} ${t(locale, 'tokens', 'tokens')}`}</small>
        </div>
        {compaction.summary && <details className="conversation-run__compaction-summary"><summary>{t(locale, '查看保留的摘要', 'View retained summary')}</summary><p>{compaction.summary}</p></details>}
        {compaction.errorCode && <small>{textFor(locale, compaction.errorCode)}</small>}
      </li>)}
      {processSteps.map((step) => {
        if (step.tool === 'discuss') return <li key={step.id} className="conversation-run__thinking"><AnalysisMessageBody text={step.summary!} /></li>;
        const needsMask = needsInput && step !== waitingSubjectEdit && step.state === 'waiting-input' && (step.tool === 'inpaint' || step.tool === 'remove-watermark' || step.errorCode === 'AGENT_MASK_REQUIRED' || step.tool === 'edit-image' && run.pauseReason === 'AGENT_MASK_REQUIRED');
        return <li key={step.id} data-step-state={step.state}>
          <div className="conversation-run__step-line"><Icon name={step.state === 'completed' ? 'check' : ['failed', 'unknown', 'blocked'].includes(step.state) ? 'circle-alert' : 'clock'} size={12} />
          <span className={processLive && step.state === 'running' ? 'agent-progress-text' : undefined}>{agentRunStepLabel(locale, step)}</span><small>{recovered.has(step.id) ? t(locale, '已恢复', 'Recovered') : textFor(locale, step.state)}</small></div>
          {step.providerReportedCost !== undefined && <small>{t(locale, `供应商费用报值 ${step.providerReportedCost}`, `Provider-reported cost ${step.providerReportedCost}`)}</small>}
          {step.errorCode && (step.state !== 'failed' || /^(?:SEARCH_|PROVIDER_SEARCH_)/u.test(step.errorCode)) && <small>{textFor(locale, step.errorCode)}</small>}
          {needsMask && <MaskInput key={run.revision} run={run} step={step} locale={locale} disabled={disabled || otherActive} control={control} />}
        </li>;
      })}
      {showPlannerProgress && thinkingText && <li className="conversation-run__thinking"><span className="agent-progress-text">{thinkingText}</span></li>}
      {run.execution?.reservedCostMicros !== undefined && run.executionLimits?.maxCostMicros !== undefined && <li><small>{
        t(locale, '费用预留', 'Reserved cost')} {new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }).format(run.execution.reservedCostMicros / 1_000_000)} / {
        new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }).format(run.executionLimits.maxCostMicros / 1_000_000)}
      </small></li>}
      {qualityResult && !qualityAsReply && <li>{qualityResult}</li>}
    </ol></details>}
    {hasDeliveryProgress && <details className="conversation-run__delivery">
      <summary><span>{t(locale, '交付进度', 'Deliverables')}</span><small>{plan.completed}/{plan.items.length}</small><Icon name="chevron-down" size={13} /></summary>
      <ol>{plan.items.map((item, index) => {
        const slot = run.delivery?.slots.find(entry => entry.id === item.id);
        const label = slot?.size ? `${slot.size.width} × ${slot.size.height}` : slot?.ratio;
        return <li key={item.id}>
          <Icon name={item.state === 'completed' ? 'check' : item.state === 'blocked' ? 'circle-alert' : 'clock'} size={13} />
          <span>{label ?? t(locale, `图片 ${index + 1}`, `Image ${index + 1}`)}</span><small>{item.state === 'completed' && item.exportIds.length ? t(locale, '已导出', 'Exported') : planStatus[item.state]}</small>
          {item.errorCode && <small>{textFor(locale, item.errorCode)}</small>}
        </li>;
      })}</ol>
    </details>}
    {!historical && run.pendingGuidance && <p className="conversation-run__muted" role="status">{t(locale, '已收到补充要求，当前操作完成后采用新方向。', 'Guidance received. It will apply after the current operation.')}</p>}
    {waitingSubjectEdit && <button type="button" disabled={disabled || otherActive} onClick={() => { void control({ action: 'resume' }); }}>{t(locale, '继续编辑', 'Continue editing')}</button>}
    {!waitingSubjectEdit && !waitingForClarification && (needsInput || run.state === 'partial') && run.pauseReason && !pending.some((approval) => approval.reason === run.pauseReason) && <p>{textFor(locale, run.pauseReason)}</p>}
    {needsInput && !waitingSubjectEdit && !waitingForClarification && missingSlots.length > 0 && <p>{t(locale, `尚缺 ${missingSlots.length} 张图片，已有结果保留。`, `${missingSlots.length} requested images are still missing. Existing results are retained.`)}</p>}
    {run.state === 'completed' && plan?.items.some(item => item.state === 'deferred') &&
      <p className="conversation-run__muted">{t(locale, '其余待生成项已保留。发送“继续”可接着处理。', 'Remaining images are deferred. Send “continue” to finish them.')}</p>}
    {qualityAsReply && qualityResult}
    {replyText && <AnalysisMessageBody key="reply" text={replyText} />}
    {!historical && replies.length === 0 && ['partial', 'failed', 'paused', 'stopped'].includes(run.state) && <p>{agentRunInterruptionCopy(locale, run)}</p>}
    {replies.length === 0 && !qualityAsReply && (run.state === 'completed' || historical && steps.length > 0 && steps.every((step) => step.state === 'completed')) && <p>{agentRunCompletionCopy(locale, run)}</p>}
    {artifacts.length > 0 && <ul className="conversation-run__artifacts">{artifacts.map((artifact) => <li key={artifact.id}><ExportFileLink libraryId={run.libraryId} projectId={run.projectId} path={artifact.title} locale={locale} /></li>)}</ul>}
    {hasEvidence && <EvidenceList run={run} locale={locale} />}
  </article>;
};

const maskSourceAssetId = (run: AgentRun, step: AgentStep): string | undefined => {
  const { sourceAssetId, sourceArtifactId, sourceStepId } = step.params;
  if (typeof sourceAssetId === 'string') return sourceAssetId;
  return [...run.artifacts].reverse().find((artifact) => artifact.kind === 'image' && artifact.projectId === run.projectId && (typeof sourceArtifactId === 'string' ? artifact.id === sourceArtifactId : typeof sourceStepId === 'string' && artifact.sourceStepId === sourceStepId))?.assetId;
};

const maskPreviewUrl = async (bytes: Uint8Array, mimeType: string): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('IMAGE_READ_FAILED'));
  reader.onerror = () => reject(new Error('IMAGE_READ_FAILED'));
  reader.readAsDataURL(new Blob([new Uint8Array(bytes).buffer], { type: mimeType }));
});

const imageSize = (value: { width?: number; height?: number } | undefined): value is ImageSize => typeof value?.width === 'number' && typeof value.height === 'number' && Number.isSafeInteger(value.width) && Number.isSafeInteger(value.height) && value.width > 0 && value.height > 0;

const maskBounds = (regions: readonly Region[]): Region => {
  const x = Math.floor(Math.min(...regions.map((region) => region.x)));
  const y = Math.floor(Math.min(...regions.map((region) => region.y)));
  return { x, y, width: Math.ceil(Math.max(...regions.map((region) => region.x + region.width))) - x, height: Math.ceil(Math.max(...regions.map((region) => region.y + region.height))) - y };
};

const MaskInput = ({ run, step, locale, disabled, control }: { run: AgentRun; step: AgentStep; locale: Locale; disabled: boolean; control: RunControl }) => {
  const [assets, setAssets] = useState<ManagedAsset[]>();
  const [failed, setFailed] = useState(false);
  const [assetId, setAssetId] = useState('');
  const [drawing, setDrawing] = useState(false);
  const [preview, setPreview] = useState<(ImageSize & { url: string })>();
  const [regions, setRegions] = useState<Region[]>([]);
  const [error, setError] = useState<'load' | 'size' | 'import'>();
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const active = useRef(false);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const { libraryId, projectId } = run;
  const sourceId = maskSourceAssetId(run, step);
  const source = assets?.find((asset) => asset.id === sourceId);
  useEffect(() => {
    let current = true;
    void Promise.resolve(getDesktopApi().listAssets?.({ libraryId, projectId })).then((listed) => {
      if (!current) return;
      if (!listed) { setFailed(true); return; }
      setAssets(listed.filter((asset) => asset.managed && asset.mimeType.startsWith('image/')));
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [libraryId, projectId]);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!drawing || !sourceId) return;
    let current = true;
    setPreview(undefined); setError(undefined); setRegions([]);
    const load = async () => {
      const api = getDesktopApi();
      const bytes = await api.readAsset?.({ libraryId, projectId, assetId: sourceId });
      if (!current) return;
      if (!bytes?.length) throw new Error('IMAGE_READ_FAILED');
      const url = await maskPreviewUrl(bytes, source?.mimeType ?? 'image/png');
      if (!current) return;
      let dimensions = source?.decode;
      if (!imageSize(dimensions)) {
        const project = await api.getProjectMetadata?.(libraryId, projectId);
        if (!current) return;
        dimensions = project?.designs?.find((design) => design.assetId === sourceId);
      }
      if (!imageSize(dimensions)) {
        const image = new Image();
        image.src = url;
        await image.decode();
        dimensions = { width: image.naturalWidth, height: image.naturalHeight };
      }
      if (!current) return;
      if (!imageSize(dimensions)) throw new Error('IMAGE_READ_FAILED');
      if (dimensions.width > 8192 || dimensions.height > 8192) { setError('size'); return; }
      setPreview({ width: dimensions.width, height: dimensions.height, url });
    };
    void load().catch(() => { if (current) setError('load'); });
    return () => { current = false; };
  }, [drawing, libraryId, projectId, source, sourceId]);
  const applyMask = async (selectedRegions: Region[]) => {
    if (disabledRef.current || inFlight.current || !preview || !selectedRegions.length) return;
    inFlight.current = true; setSaving(true); setError(undefined);
    try {
      const mask = rasterizeMask({ width: preview.width, height: preview.height, shapes: selectedRegions.map((region) => ({ kind: 'rectangle', region })) });
      const items = await getDesktopApi().importAssets?.({ libraryId, projectId, items: [{ name: `agent-mask-${crypto.randomUUID()}.png`, mimeType: mask.mimeType, data: mask.bytes, metadata: { purpose: 'agent-mask', tool: step.tool } }] });
      if (!active.current || disabledRef.current) return;
      const saved = items?.find((item) => item.status === 'success');
      if (!saved) throw new Error('MASK_PERSISTENCE_FAILED');
      await control({ action: 'input', stepId: step.id, params: { maskAssetId: saved.asset.id, region: maskBounds(selectedRegions) } }, () => setDrawing(false));
    } catch { if (active.current) setError('import'); }
    finally { inFlight.current = false; if (active.current) setSaving(false); }
  };
  const selected = assets?.some((asset) => asset.id === assetId);
  return <><form className="conversation-run__step-action" onSubmit={(event) => {
    event.preventDefault();
    if (selected && !disabled && !saving) void control({ action: 'input', stepId: step.id, params: { maskAssetId: assetId } });
  }}>
    <label>{t(locale, '遮罩图片', 'Mask image')}<Select ariaLabel={t(locale, '遮罩图片', 'Mask image')} disabled={disabled || saving || !assets?.length} value={assetId} onChange={setAssetId} options={[
      { value: '', label: t(locale, '选择项目图片', 'Select a project image') },
      ...(assets ?? []).map((asset) => ({ value: asset.id, label: asset.name })),
    ]} /></label>
    {failed ? <p role="status">{t(locale, '无法加载项目图片。', 'Could not load project images.')}</p> : !assets ? <LoadingIndicator>{t(locale, '正在加载项目图片…', 'Loading project images…')}</LoadingIndicator> : assets.length === 0 && !sourceId && <p>{t(locale, '请先将遮罩图片导入项目。', 'Import a mask image into the project first.')}</p>}
    <div className="conversation-run__actions">
      <button type="submit" disabled={disabled || saving || !selected}>{t(locale, '使用遮罩并继续', 'Use mask and continue')}</button>
      {sourceId && !drawing && <button type="button" disabled={disabled || saving || (!assets && !failed)} onClick={() => setDrawing(true)}>{t(locale, '绘制遮罩', 'Draw mask')}</button>}
    </div>
  </form>
    {drawing && <div className="conversation-run__step-action">
      {preview ? <div style={{ width: `min(100%, ${320 * preview.width / preview.height}px, ${40 * preview.width / preview.height}vh)` }}>
        <MaskEditor locale={locale} image={preview} imageUrl={preview.url} regions={regions} readOnly={disabled || saving} onChange={setRegions} onApply={(selection) => { void applyMask(selection); }} onCancel={() => { if (!inFlight.current) setDrawing(false); }} />
      </div> : !error && <p role="status">{t(locale, '正在加载原图…', 'Loading source image…')}</p>}
      {error && <p role="alert">{error === 'size' ? t(locale, '绘制遮罩时，图片边长不得超过 8192 像素。', 'Mask drawing supports images up to 8192 pixels on each side.') : error === 'load' ? t(locale, '无法加载原图。', 'Could not load the source image.') : t(locale, '无法保存遮罩。请重试。', 'Could not save the mask. Try again.')}</p>}
      {!preview && error && <button type="button" onClick={() => setDrawing(false)}>{t(locale, '关闭', 'Close')}</button>}
    </div>}
  </>;
};

const isWebSource = (url: string) => {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
};

const EvidenceList = ({ run, locale }: { run: AgentRun; locale: Locale }) => {
  const [open, setOpen] = useState(false);
  const [sources, setSources] = useState<EvidenceSource[]>();
  const [error, setError] = useState<'load' | 'open'>();
  const { libraryId, projectId, id: runId } = run;
  const revision = run.artifacts.length;
  useEffect(() => {
    if (!open) return;
    let current = true;
    const scope = { libraryId, projectId, runId };
    void Promise.resolve(getDesktopApi().listAgentEvidence?.(scope)).then((entries) => {
      if (!current) return;
      if (!entries) { setError('load'); return; }
      setSources(entries);
      setError(undefined);
    }).catch(() => { if (current) setError('load'); });
    return () => { current = false; };
  }, [open, libraryId, projectId, runId, revision]);
  const openSource = async (source: EvidenceSource) => {
    if (!isWebSource(source.url)) return;
    try {
      const opened = await getDesktopApi().openAgentEvidence?.({ libraryId, projectId, runId, evidenceId: source.id });
      setError(opened ? undefined : 'open');
    } catch {
      setError('open');
    }
  };
  return <details open={open}>
    <summary onClick={(event) => { event.preventDefault(); setOpen((value) => !value); }}>{t(locale, '来源', 'Sources')}</summary>
    {open && <>
      {error === 'load' ? <p role="status">{t(locale, '无法加载来源。', 'Could not load sources.')}</p> : !sources && <p role="status">{t(locale, '正在加载来源…', 'Loading sources…')}</p>}
      {error === 'open' && <p role="status">{t(locale, '无法打开来源。', 'Could not open the source.')}</p>}
      {sources?.length === 0 && <p>{t(locale, '没有可查看的来源。', 'No sources are available.')}</p>}
      {sources && sources.length > 0 && <ul className="conversation-run__sources">{sources.map((source) => <li key={source.id}>
        {isWebSource(source.url) ? <button className="conversation-run__source-link" type="button" onClick={() => { void openSource(source); }}>{source.title || source.url}</button> : <strong>{source.title || source.url}</strong>}
        <small>{source.url}</small>
        {source.excerpt && <p>{source.excerpt}</p>}
        {Number.isFinite(Date.parse(source.retrievedAt)) && <time dateTime={source.retrievedAt}>{new Date(source.retrievedAt).toLocaleString(locale)}</time>}
      </li>)}</ul>}
    </>}
  </details>;
};
