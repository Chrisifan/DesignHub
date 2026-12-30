import type { ChatToolDefinition } from '../providers/adapter';
import type { Region } from '../canvas/selection';

export type AgentRunState = 'running' | 'paused' | 'waiting-input' | 'waiting-approval' | 'completed' | 'partial' | 'failed' | 'stopped';
export type AgentStepState = 'pending' | 'running' | 'waiting-input' | 'completed' | 'failed' | 'blocked' | 'unknown';
export type AcceptanceStatus = 'passed' | 'partial' | 'failed' | 'unverified';
export type AcceptanceReport = {
  status: AcceptanceStatus;
  checks: Array<{ id: string; description: string; status: 'passed' | 'failed' | 'unverified'; method?: string; evidence?: string; evidenceIds?: string[] }>;
};
export type AgentArtifact = { id: string; projectId: string; kind: 'image' | 'export' | 'evidence' | 'text'; title: string; assetId?: string; designId?: string; sourceStepId?: string; sourceTaskId?: string; exportId?: string; evidenceId?: string; acceptance?: AcceptanceReport };
export const agentBudgetKeys = ['toolExecutions', 'imageCalls', 'reasoningCalls', 'searches', 'extracts', 'correctionsPerImage'] as const;
export type AgentBudgetKey = typeof agentBudgetKeys[number];
export type AgentBudgetLimits = Record<AgentBudgetKey, number>;
export type AgentBudgetCost = Partial<Omit<AgentBudgetLimits, 'correctionsPerImage'>>;
export const agentPricedOperations = ['reasoningCalls', 'imageCalls', 'searches', 'extracts'] as const;
export type AgentPricedOperation = typeof agentPricedOperations[number];
export type AgentExecutionLimits = {
  maxDurationSeconds?: number;
  maxCostMicros?: number;
  ratesMicros?: Partial<Record<AgentPricedOperation, number>>;
};
export type AgentBudget = { limits: AgentBudgetLimits; used: AgentBudgetLimits; requestStart?: AgentBudgetLimits; enforceToolLimit?: boolean; actualCost: number | null; estimatedCost: number | null; costReservation?: { micros: number; usage: AgentBudgetLimits } };
/** used remains cumulative; automatic allowances apply only since the latest user request. */
export const agentRequestUsage = (budget: AgentBudget): AgentBudgetLimits => Object.fromEntries(agentBudgetKeys.map((key) => [key, budget.used[key] - (budget.requestStart?.[key] ?? 0)])) as AgentBudgetLimits;
// toolExecutions is a compatibility value for explicitly limited internal callers.
// Normal conversations do not enforce this counter; reasoning/image allowances bound automation.
export const defaultAgentBudgetLimits: Readonly<AgentBudgetLimits> = Object.freeze({ toolExecutions: 12, imageCalls: 8, reasoningCalls: 96, searches: 10, extracts: 20, correctionsPerImage: 1 });
export type ApprovalRequest = { id: string; kind: 'budget' | 'tool' | 'retry-unknown'; stepId: string; fingerprint: string; reason: string; state: 'pending' | 'approved' | 'rejected' | 'expired'; requestedLimits?: Partial<AgentBudgetLimits>; createdAt: string; resolvedAt?: string };
export type AgentRequestSpec = {
  intent: 'create' | 'edit' | 'review' | 'export' | 'discuss';
  forbidsImages: boolean; target?: number; count?: number; ratios: string[]; sizes: Array<{width:number; height:number}>;
  series: boolean; exporting: boolean; formats: string[]; requiredText: string[]; constraints: string[]; visual: boolean;
};
export type AgentDeliverySlot = { id: string; brief: string; sourceAssetId?: string; referenceAssetIds?: string[]; ratio?: string; size?: {width:number; height:number}; requiredText?: string[]; visualChecks?: string[]; transparency?: boolean; scoped?: boolean; visual?: boolean; formats?: string[]; retainedArtifactId?: string; deferred?: boolean };
export type AgentPlanItem = { id: string; dependsOn: string[]; state: 'pending'|'running'|'blocked'|'review'|'export'|'completed'|'deferred'; artifactId?: string; errorCode?: string; exportIds: string[] };
export type AgentPlan = { version: 1; messageId: string; items: AgentPlanItem[]; completed: number; spec: AgentRequestSpec };
export type AgentDeliveryReport = { missing: string[]; unchecked: string[]; unexported: string[]; complete: boolean };
export type AgentExecutionRecord = { messageId:string; startedAt:string; elapsedMs:number; attempts:number; interventions:number; imageCalls:number; reasoningCalls:number; searches:number; extracts:number; cost:number|null; reservedCostMicros?: number };
export type AgentDelivery = { mode?: 'create' | 'edit' | 'review' | 'export'; planned?: true; series?: boolean; textMappingUnclear?: boolean; revisionTargetId?: string; messageId: string; expectedImageCount: number; slots: AgentDeliverySlot[]; completionAttempts?: { count: number; outputCount: number } };
export type AgentStepInput = { id: string; tool: string; params: Record<string, unknown>; dependsOn?: string[]; correctionOf?: string; deliverySlotId?: string; logicalActionId?: string; recoveryOf?: string };
export type AgentImageResultStage = 'retrieving' | 'saving';
export type AgentStep = Omit<AgentStepInput, 'dependsOn'> & { dependsOn: string[]; messageId?: string; state: AgentStepState; imageResultStage?: AgentImageResultStage; providerReportedCost?: number; callId?: string; attempt: number; paid?: boolean; unknownRetryAuthorized?: boolean; summary?: string; errorCode?: string; reusedFrom?: string; taskIds?: string[]; artifactIds?: string[]; acceptance?: AcceptanceReport; startedAt?: string; finishedAt?: string };
export type AgentRunPreferences = { imageCount?: number; generationRatio?: string; automaticProjectName?: string };
export type AgentCanvasContext = {
  selectedDesignIds: string[];
  positions?: Record<string, { x: number; y: number }>;
  selection?: { designId: string; regions: Region[] };
};
export type AgentRunMessage = { id: string; role: 'user'; text: string; createdAt: string; assetIds?: string[]; canvas?: AgentCanvasContext };
export const isAgentRetryCommand = (text: string): boolean => /^(?:重试|再试一次|retry|try again)[。.!！]?$/iu.test(text.trim());

export const agentRequestMessage = (run: Pick<AgentRun, 'messages'>, messageId?: string): AgentRunMessage | undefined => {
  const messages = run.messages ?? [];
  const index = messageId ? messages.findIndex(message => message.id === messageId) : messages.length - 1;
  const message = messages[index];
  if (!message || message.assetIds?.length || !isAgentRetryCommand(message.text)) return message;
  // Older runs stored a bare retry as a new message. Keep its step and history ID.
  const original = messages.slice(0, index).reverse().find(entry => entry.assetIds?.length || !isAgentRetryCommand(entry.text));
  return original ? { ...original, id: message.id } : message;
};
export type AgentRunActivity = Pick<AgentRun, 'id' | 'libraryId' | 'projectId' | 'state' | 'revision' | 'updatedAt'> & {
  childTaskIds: string[];
};
export const agentRunActivity = (run: AgentRun): AgentRunActivity => ({
  id: run.id,
  libraryId: run.libraryId,
  projectId: run.projectId,
  state: run.state,
  revision: run.revision,
  updatedAt: run.updatedAt,
  childTaskIds: run.steps.flatMap((step) => step.taskIds ?? []),
});
export type AgentRunProgress = { text: string; messageId?: string; kind?: 'thinking' | 'reply'; stepId?: string };
export type AgentContextSummary = { text: string; coveredThroughMessageId: string; revision: number; createdAt: string };
export type AgentContextUsage = { inputTokens: number; inputBudget?: number; capacitySource?: 'provider' | 'catalog' | 'manual' | 'fallback'; outputTokens?: number; totalTokens?: number; contextWindow: number; source: 'provider' | 'estimated'; model?: string; requestId?: string; plannerCallId?: string; timestamp: string };
export type AgentContextCompaction = { id: string; status: 'running' | 'completed' | 'failed'; triggerMessageId?: string; messageIds: string[]; beforeTokens: number; afterTokens?: number; summaryRequestInputTokens?: number; summaryRequestOutputTokens?: number; summaryRequestTotalTokens?: number; summaryRequestId?: string; summaryModel?: string; summary?: string; errorCode?: string; startedAt: string; finishedAt?: string };
export type AgentRun = { version: 1; id: string; libraryId: string; projectId: string; goal: string; progress?: AgentRunProgress; messages?: AgentRunMessage[]; contextSummary?: AgentContextSummary; contextUsage?: AgentContextUsage; contextCompactions?: AgentContextCompaction[]; pendingGuidance?: boolean; contextAssetIds?: string[]; preferences?: AgentRunPreferences; generatedProjectName?: string; state: AgentRunState; steps: AgentStep[]; artifacts: AgentArtifact[]; acceptance: AcceptanceReport; budget: AgentBudget; executionLimits?: AgentExecutionLimits; approvals: ApprovalRequest[]; corrections?: Record<string, number>; createdAt: string; updatedAt: string; pauseReason?: string; delivery?: AgentDelivery; plan?: AgentPlan; execution?: AgentExecutionRecord; consecutivePlanFailures?: number; planningComplete: boolean; revision: number };
/** Legacy steps without a message ID belong only to the first request. */
export const agentRequestSteps = (run: AgentRun): AgentStep[] => run.steps.filter((step) => step.messageId === run.messages?.at(-1)?.id || step.messageId === undefined && (run.messages?.length ?? 0) <= 1);
export type AgentToolResult = { artifacts?: AgentArtifact[]; acceptance?: AcceptanceReport; summary?: string; taskIds?: string[]; waitingInput?: string; actualCost?: number | null; estimatedCost?: number | null };
export type AgentRunToolContext = { run: AgentRun; step: AgentStep; signal: AbortSignal; authorizedUnknownRetry?: boolean; consumeUnknownRetry?: () => Promise<void>; updateStep?: (patch: { taskIds?: string[]; summary?: string; imageResultStage?: AgentImageResultStage }) => Promise<void>; reserve?: (cost: AgentBudgetCost, correctionOf?: string) => Promise<void> };
export type AgentRunTool = { name: string; definition?: ChatToolDefinition; paid?: boolean; imageEdit?: boolean; requiresAcceptedDependencies?: boolean; managesCorrectionBudget?: boolean; budget?: AgentBudgetCost | ((step: AgentStep, run: AgentRun) => AgentBudgetCost); approval?: string | ((step: AgentStep, run: AgentRun) => string | undefined); validate: (params: Record<string, unknown>, run: AgentRun) => boolean; execute: (context: AgentRunToolContext) => Promise<AgentToolResult> };
export type AgentRunSubmitInput = { messageId?: string; libraryId: string; projectId: string; goal: string; contextAssetIds?: string[]; canvas?: AgentCanvasContext; preferences?: AgentRunPreferences; steps?: AgentStepInput[]; budget?: Partial<AgentBudgetLimits> };

const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
export const isAgentIdentifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u.test(value);
const finiteCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1_000_000;
const finiteTokenCount = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 2_000_000;
const boundedText = (value: unknown, max = 12_000): value is string => typeof value === 'string' && value.length <= max;
const stringList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 512 && value.every(isAgentIdentifier);
export const isAgentCanvasContext = (value: unknown): value is AgentCanvasContext => {
  if (!record(value) || Object.keys(value).some(key => !['selectedDesignIds', 'positions', 'selection'].includes(key)) ||
    !stringList(value.selectedDesignIds) || value.selectedDesignIds.length > 64 ||
    new Set(value.selectedDesignIds).size !== value.selectedDesignIds.length) return false;
  const selection = value.selection;
  if (selection !== undefined && (!record(selection) || Object.keys(selection).length !== 2 ||
    !isAgentIdentifier(selection.designId) || !value.selectedDesignIds.includes(selection.designId) ||
    !Array.isArray(selection.regions) || !selection.regions.length || selection.regions.length > 64 ||
    !selection.regions.every(isAgentCanvasRegion))) return false;
  return value.positions === undefined || record(value.positions) && Object.keys(value.positions).length <= 128 &&
    Object.entries(value.positions).every(([id, point]) => isAgentIdentifier(id) && record(point) &&
      Object.keys(point).length === 2 && [point.x, point.y].every(n => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1_000_000));
};
export const isAgentCanvasRegion = (value: unknown): value is Region =>
  record(value) && Object.keys(value).length === 4 &&
  ['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(value[key]) &&
    Number(value[key]) >= (key === 'x' || key === 'y' ? 0 : 1) && Number(value[key]) <= 100_000);
const safeJson = (value: unknown, depth = 0): boolean => {
  if (depth > 20) return false;
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return true;
  if (typeof value === 'string') return value.length <= 64_000;
  if (Array.isArray(value)) return value.length <= 512 && value.every((entry) => safeJson(entry, depth + 1));
  return record(value) && Object.keys(value).length <= 128 && Object.entries(value).every(([key, entry]) => !['__proto__', 'prototype', 'constructor'].includes(key) && safeJson(entry, depth + 1));
};
export const isAgentParams = (value: unknown): value is Record<string, unknown> => record(value) && safeJson(value) && JSON.stringify(value).length <= 128_000;
export const isAgentRunPreferences = (value: unknown): value is AgentRunPreferences => record(value) && Object.keys(value).every((key) => ['imageCount', 'generationRatio', 'automaticProjectName'].includes(key)) && (value.imageCount === undefined || finiteCount(value.imageCount) && value.imageCount > 0 && value.imageCount <= 512) && (value.generationRatio === undefined || typeof value.generationRatio === 'string' && value.generationRatio.length > 0 && value.generationRatio.length <= 100) && (value.automaticProjectName === undefined || typeof value.automaticProjectName === 'string' && Boolean(value.automaticProjectName.trim()) && value.automaticProjectName.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(value.automaticProjectName));
export const isAgentBudgetLimits = (value: unknown): value is AgentBudgetLimits => record(value) && agentBudgetKeys.every((key) => finiteCount(value[key]));
export const isAcceptanceReport = (value: unknown): value is AcceptanceReport => record(value) && ['passed', 'partial', 'failed', 'unverified'].includes(String(value.status)) && Array.isArray(value.checks) && value.checks.length <= 256 && value.checks.every((check) => record(check) && isAgentIdentifier(check.id) && boundedText(check.description) && ['passed', 'failed', 'unverified'].includes(String(check.status)) && (check.method === undefined || boundedText(check.method, 200)) && (check.evidence === undefined || boundedText(check.evidence)) && (check.evidenceIds === undefined || stringList(check.evidenceIds))) && (value.status !== 'passed' || value.checks.every((check) => (check as Record<string, unknown>).status === 'passed'));
export const isAgentArtifact = (value: unknown): value is AgentArtifact => record(value) && isAgentIdentifier(value.id) && isAgentIdentifier(value.projectId) && ['image', 'export', 'evidence', 'text'].includes(String(value.kind)) && boundedText(value.title, 1000) && ['assetId', 'designId', 'sourceStepId', 'sourceTaskId', 'exportId', 'evidenceId'].every((key) => value[key] === undefined || isAgentIdentifier(value[key])) && (value.acceptance === undefined || isAcceptanceReport(value.acceptance));
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const imageSize = (value: unknown) => record(value) && [value.width, value.height].every(n => finiteCount(n) && Number(n) > 0 && Number(n) <= 99_999);
const textList = (value: unknown, count: number, size: number) => Array.isArray(value) && value.length <= count && value.every(item => boundedText(item, size));
const exportFormats = (value: unknown) => Array.isArray(value) && value.length <= 5 && value.every(format => ['png', 'jpeg', 'webp', 'pdf', 'psd'].includes(format));
const outputRatio = (value: unknown) => typeof value === 'string' && /^[1-9]\d?:[1-9]\d?$/u.test(value);
export const isAgentDeliverySlot = (value: unknown): value is AgentDeliverySlot => record(value) && isAgentIdentifier(value.id) && boundedText(value.brief, 2000) &&
  [value.sourceAssetId, value.retainedArtifactId].every(id => id === undefined || isAgentIdentifier(id)) &&
  (value.referenceAssetIds === undefined || stringList(value.referenceAssetIds) && value.referenceAssetIds.length <= 8) &&
  (value.ratio === undefined || outputRatio(value.ratio)) && (value.size === undefined || imageSize(value.size)) &&
  (value.deferred === undefined || typeof value.deferred === 'boolean') && (value.visual === undefined || typeof value.visual === 'boolean') && (value.formats === undefined || exportFormats(value.formats)) &&
  (value.scoped === undefined || typeof value.scoped === 'boolean') &&
  (value.requiredText === undefined || textList(value.requiredText, 24, 2000)) &&
  (value.visualChecks === undefined || textList(value.visualChecks, 6, 500)) &&
  (value.transparency === undefined || typeof value.transparency === 'boolean');
const isAgentRequestSpec = (value: unknown) => record(value) && ['create', 'edit', 'review', 'export', 'discuss'].includes(String(value.intent)) &&
  ['forbidsImages', 'series', 'exporting', 'visual'].every(key => typeof value[key] === 'boolean') &&
  [value.count, value.target].every(n => n === undefined || finiteCount(n) && Number(n) <= 999) &&
  Array.isArray(value.ratios) && value.ratios.length <= 64 && value.ratios.every(outputRatio) &&
  Array.isArray(value.sizes) && value.sizes.length <= 64 && value.sizes.every(imageSize) &&
  exportFormats(value.formats) && textList(value.requiredText, 24, 2000) && textList(value.constraints, 16, 12000);
const isAgentPlan = (value: unknown) => record(value) && value.version === 1 && isAgentIdentifier(value.messageId) &&
  isAgentRequestSpec(value.spec) && Array.isArray(value.items) && value.items.length <= 64 && finiteCount(value.completed) &&
  value.items.every(item => record(item) && isAgentIdentifier(item.id) && stringList(item.dependsOn) && stringList(item.exportIds) &&
    ['pending', 'running', 'blocked', 'review', 'export', 'completed', 'deferred'].includes(String(item.state)) &&
    (item.artifactId === undefined || isAgentIdentifier(item.artifactId)) && (item.errorCode === undefined || boundedText(item.errorCode, 200))) &&
  value.completed === value.items.filter(item => item.state === 'completed').length;
const validMicros = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= 1_000_000_000_000;
export const isAgentExecutionLimits = (value: unknown): value is AgentExecutionLimits => record(value) &&
  Object.keys(value).every(key => ['maxDurationSeconds', 'maxCostMicros', 'ratesMicros'].includes(key)) &&
  (value.maxDurationSeconds === undefined || Number.isSafeInteger(value.maxDurationSeconds) && Number(value.maxDurationSeconds) >= 1 && Number(value.maxDurationSeconds) <= 86_400) &&
  (value.maxCostMicros === undefined || validMicros(value.maxCostMicros)) &&
  (value.ratesMicros === undefined || record(value.ratesMicros) && Object.entries(value.ratesMicros).every(([key, cost]) =>
    (agentPricedOperations as readonly string[]).includes(key) && validMicros(cost)));
const isAgentExecution = (value: unknown) => record(value) && isAgentIdentifier(value.messageId) && timestamp(value.startedAt) &&
  ['elapsedMs','attempts','interventions','imageCalls','reasoningCalls','searches','extracts'].every(key =>
    Number.isSafeInteger(value[key]) && Number(value[key]) >= 0) &&
  (value.reservedCostMicros === undefined || Number.isSafeInteger(value.reservedCostMicros) && Number(value.reservedCostMicros) >= 0) &&
  (value.cost === null || typeof value.cost === 'number' && Number.isFinite(value.cost) && value.cost >= 0);
const isAgentContextSummary = (value: unknown): value is AgentContextSummary => record(value) && boundedText(value.text) && Boolean(value.text.trim()) && isAgentIdentifier(value.coveredThroughMessageId) && finiteCount(value.revision) && timestamp(value.createdAt);
const isAgentContextUsage = (value: unknown): value is AgentContextUsage => record(value) && finiteTokenCount(value.inputTokens) && (value.inputBudget === undefined || finiteTokenCount(value.inputBudget) && value.inputBudget > 0) && (value.capacitySource === undefined || ['provider', 'catalog', 'manual', 'fallback'].includes(String(value.capacitySource))) && (value.outputTokens === undefined || finiteTokenCount(value.outputTokens)) && (value.totalTokens === undefined || finiteTokenCount(value.totalTokens)) && finiteTokenCount(value.contextWindow) && value.contextWindow > 0 && ['provider', 'estimated'].includes(String(value.source)) && (value.model === undefined || boundedText(value.model, 200)) && (value.requestId === undefined || isAgentIdentifier(value.requestId)) && (value.plannerCallId === undefined || isAgentIdentifier(value.plannerCallId)) && timestamp(value.timestamp);
const isAgentContextCompaction = (value: unknown): value is AgentContextCompaction => record(value) && isAgentIdentifier(value.id) && ['running', 'completed', 'failed'].includes(String(value.status)) && (value.triggerMessageId === undefined || isAgentIdentifier(value.triggerMessageId)) && Array.isArray(value.messageIds) && value.messageIds.length > 0 && value.messageIds.length <= 512 && value.messageIds.every(isAgentIdentifier) && finiteTokenCount(value.beforeTokens) && (value.afterTokens === undefined || finiteTokenCount(value.afterTokens)) && ['summaryRequestInputTokens', 'summaryRequestOutputTokens', 'summaryRequestTotalTokens'].every((key) => value[key] === undefined || finiteTokenCount(value[key])) && (value.summaryRequestId === undefined || isAgentIdentifier(value.summaryRequestId)) && (value.summaryModel === undefined || boundedText(value.summaryModel, 200)) && (value.summary === undefined || boundedText(value.summary)) && (value.errorCode === undefined || boundedText(value.errorCode, 200)) && timestamp(value.startedAt) && (value.finishedAt === undefined || timestamp(value.finishedAt));
export const isAgentRun = (value: unknown): value is AgentRun => {
  if (!record(value) || value.version !== 1 || !isAgentIdentifier(value.id) || !isAgentIdentifier(value.libraryId) || !isAgentIdentifier(value.projectId) || !boundedText(value.goal) || !value.goal.trim() || !['running', 'paused', 'waiting-input', 'waiting-approval', 'completed', 'partial', 'failed', 'stopped'].includes(String(value.state)) || !timestamp(value.createdAt) || !timestamp(value.updatedAt) || !finiteCount(value.revision) || typeof value.planningComplete !== 'boolean' || !isAcceptanceReport(value.acceptance) || value.pauseReason !== undefined && !boundedText(value.pauseReason) || value.generatedProjectName !== undefined && (typeof value.generatedProjectName !== 'string' || !value.generatedProjectName.trim() || value.generatedProjectName.length > 80 || /[\u0000-\u001f\u007f]/u.test(value.generatedProjectName))) return false;
  if (value.progress !== undefined && (!record(value.progress) || !boundedText(value.progress.text, 12_000) || value.progress.kind !== undefined && !['thinking', 'reply'].includes(String(value.progress.kind)) || value.progress.stepId !== undefined && !isAgentIdentifier(value.progress.stepId) || value.progress.messageId !== undefined && !isAgentIdentifier(value.progress.messageId))) return false;
  if (value.contextSummary !== undefined) {
    const contextSummary = value.contextSummary;
    if (!isAgentContextSummary(contextSummary) || !Array.isArray(value.messages) || !value.messages.some((message: unknown) => record(message) && message.id === contextSummary.coveredThroughMessageId)) return false;
  }
  if (value.contextUsage !== undefined && !isAgentContextUsage(value.contextUsage)) return false;
  if (value.contextCompactions !== undefined && (!Array.isArray(value.contextCompactions) || value.contextCompactions.length > 20 || !value.contextCompactions.every(isAgentContextCompaction))) return false;
  if (value.preferences !== undefined && !isAgentRunPreferences(value.preferences)) return false;
  if (value.consecutivePlanFailures !== undefined && (!finiteCount(value.consecutivePlanFailures) || Number(value.consecutivePlanFailures) > 3)) return false;
  if (value.pendingGuidance !== undefined && typeof value.pendingGuidance !== 'boolean' || value.contextAssetIds !== undefined && !stringList(value.contextAssetIds)) return false;
  if (value.messages !== undefined && (!Array.isArray(value.messages) || value.messages.length > 512 || !value.messages.every((message) => record(message) && isAgentIdentifier(message.id) && message.role === 'user' && boundedText(message.text) && Boolean(message.text.trim()) && timestamp(message.createdAt) && (message.assetIds === undefined || stringList(message.assetIds)) && (message.canvas === undefined || isAgentCanvasContext(message.canvas))) || new Set(value.messages.map((message) => message.id)).size !== value.messages.length)) return false;
  if (!record(value.budget) || !isAgentBudgetLimits(value.budget.limits) || !isAgentBudgetLimits(value.budget.used) || !['actualCost', 'estimatedCost'].every((key) => value.budget && record(value.budget) && (value.budget[key] === null || typeof value.budget[key] === 'number' && Number.isFinite(value.budget[key]) && Number(value.budget[key]) >= 0))) return false;
  const budget = value.budget;
  if (value.executionLimits !== undefined && !isAgentExecutionLimits(value.executionLimits)) return false;
  const reservation = budget.costReservation;
  if (reservation !== undefined && (!record(reservation) || !validMicros(reservation.micros) ||
    !isAgentBudgetLimits(reservation.usage) || agentPricedOperations.some(key =>
      Number((reservation.usage as AgentBudgetLimits)[key]) > Number((budget.used as AgentBudgetLimits)[key])))) return false;
  if (budget.enforceToolLimit !== undefined && typeof budget.enforceToolLimit !== 'boolean' || budget.requestStart !== undefined && (!isAgentBudgetLimits(budget.requestStart) || agentBudgetKeys.some((key) => Number((budget.requestStart as AgentBudgetLimits)[key]) > Number((budget.used as AgentBudgetLimits)[key])))) return false;
  if (!Array.isArray(value.steps) || value.steps.length > 512 || !value.steps.every((step) => record(step) && isAgentIdentifier(step.id) && isAgentIdentifier(step.tool) && isAgentParams(step.params) && stringList(step.dependsOn) && ['pending', 'running', 'waiting-input', 'completed', 'failed', 'blocked', 'unknown'].includes(String(step.state)) && finiteCount(step.attempt) && (step.imageResultStage === undefined || step.imageResultStage === 'retrieving' || step.imageResultStage === 'saving') && (step.providerReportedCost === undefined || typeof step.providerReportedCost === 'number' && Number.isFinite(step.providerReportedCost) && step.providerReportedCost >= 0) && (step.messageId === undefined || isAgentIdentifier(step.messageId)) && (step.callId === undefined || isAgentIdentifier(step.callId)) && (step.correctionOf === undefined || isAgentIdentifier(step.correctionOf)) && (step.paid === undefined || typeof step.paid === 'boolean') && (step.unknownRetryAuthorized === undefined || typeof step.unknownRetryAuthorized === 'boolean') && (step.summary === undefined || boundedText(step.summary)) && (step.errorCode === undefined || boundedText(step.errorCode, 200)) && (step.reusedFrom === undefined || isAgentIdentifier(step.reusedFrom)) && (step.deliverySlotId === undefined || isAgentIdentifier(step.deliverySlotId)) && (step.logicalActionId === undefined || isAgentIdentifier(step.logicalActionId)) && (step.recoveryOf === undefined || isAgentIdentifier(step.recoveryOf)) && (step.taskIds === undefined || stringList(step.taskIds)) && (step.artifactIds === undefined || stringList(step.artifactIds)) && (step.acceptance === undefined || isAcceptanceReport(step.acceptance)) && (step.startedAt === undefined || timestamp(step.startedAt)) && (step.finishedAt === undefined || timestamp(step.finishedAt)))) return false;
  if (value.delivery !== undefined) {
    const delivery = value.delivery;
    if (!record(delivery) || delivery.mode !== undefined && !['create', 'edit', 'review', 'export'].includes(String(delivery.mode)) || !isAgentIdentifier(delivery.messageId) || !finiteCount(delivery.expectedImageCount) || Number(delivery.expectedImageCount) > 999 || !Array.isArray(delivery.slots) || delivery.slots.length > 64 || !delivery.slots.every(isAgentDeliverySlot) || delivery.series !== undefined && typeof delivery.series !== 'boolean' || new Set(delivery.slots.map((slot) => slot.id)).size !== delivery.slots.length || Number(delivery.expectedImageCount) > 0 && Number(delivery.expectedImageCount) <= 64 && (delivery.slots.length > 0 || Number(delivery.expectedImageCount) <= 8) && delivery.slots.length !== delivery.expectedImageCount || delivery.completionAttempts !== undefined && (!record(delivery.completionAttempts) || !finiteCount(delivery.completionAttempts.count) || !finiteCount(delivery.completionAttempts.outputCount))) return false;
    if (delivery.textMappingUnclear !== undefined && typeof delivery.textMappingUnclear !== 'boolean') return false;
    if (delivery.planned !== undefined && delivery.planned !== true) return false;
    if (delivery.revisionTargetId !== undefined && (!isAgentIdentifier(delivery.revisionTargetId) || !delivery.slots.some(slot => slot.id === delivery.revisionTargetId && !slot.deferred))) return false;
    if (!Array.isArray(value.messages) || !value.messages.some((message: unknown) => record(message) && message.id === delivery.messageId)) return false;
  }
  if (value.plan !== undefined && !isAgentPlan(value.plan) || value.execution !== undefined && !isAgentExecution(value.execution)) return false;
  for (let index = 0; index < value.steps.length; index++) {
    const step = value.steps[index] as AgentStep;
    for (const field of ['reusedFrom', 'recoveryOf'] as const) {
      const target = step[field] && (value.steps as AgentStep[]).slice(0, index).find((entry) => entry.id === step[field]);
      if (step[field] && (!target || target.messageId !== step.messageId || target.tool !== step.tool || field === 'reusedFrom' && target.state !== 'completed' || field === 'recoveryOf' && target.logicalActionId !== undefined && step.logicalActionId !== undefined && target.logicalActionId !== step.logicalActionId)) return false;
    }
  }
  const ids = new Set(value.steps.map((step) => (step as Record<string, unknown>).id));
  if (ids.size !== value.steps.length || value.steps.some((step) => (step as AgentStep).dependsOn.some((id) => !ids.has(id) || id === (step as AgentStep).id))) return false;
  const visiting = new Set<string>(); const visited = new Set<string>();
  const visit = (id: string): boolean => { if (visiting.has(id)) return false; if (visited.has(id)) return true; visiting.add(id); if (!(value.steps as AgentStep[]).find((step) => step.id === id)!.dependsOn.every(visit)) return false; visiting.delete(id); visited.add(id); return true; };
  if (![...ids].every((id) => visit(String(id)))) return false;
  if (value.corrections !== undefined && (!record(value.corrections) || Object.entries(value.corrections).some(([id, count]) => !isAgentIdentifier(id) || !finiteCount(count)))) return false;
  if (!Array.isArray(value.artifacts) || value.artifacts.length > 4096 || !value.artifacts.every((artifact) => isAgentArtifact(artifact) && artifact.projectId === value.projectId) || new Set(value.artifacts.map((artifact) => artifact.id)).size !== value.artifacts.length) return false;
  return Array.isArray(value.approvals) && value.approvals.length <= 4096 && new Set(value.approvals.map((approval) => record(approval) ? approval.id : undefined)).size === value.approvals.length && value.approvals.every((approval) => record(approval) && isAgentIdentifier(approval.id) && ['budget', 'tool', 'retry-unknown'].includes(String(approval.kind)) && isAgentIdentifier(approval.stepId) && boundedText(approval.fingerprint, 128_500) && boundedText(approval.reason, 1000) && ['pending', 'approved', 'rejected', 'expired'].includes(String(approval.state)) && timestamp(approval.createdAt) && (approval.resolvedAt === undefined || timestamp(approval.resolvedAt)) && (approval.requestedLimits === undefined || record(approval.requestedLimits) && Object.entries(approval.requestedLimits).every(([key, count]) => agentBudgetKeys.includes(key as AgentBudgetKey) && finiteCount(count))));
};
