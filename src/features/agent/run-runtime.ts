import { evaluateDelivery, recordProgress } from './agent-plan';
import { parseRequest } from './request-spec';
import { agentCostPauseReason, reservedAgentCost } from './execution-budget';
import { plannerRetryDelay, waitForProviderRetry } from './execution-policy';
import { agentDeliveryLocked, agentImageInput, agentMissingDeliverySlots, maxDeliveryItems, bindAgentDeliverySlot, failedIndependentCutoutSlots, invalidAgentDelivery, isAgentDeliveryValidationError, producesAgentImage, resolvePlannedAgentDelivery, reviseAgentDelivery } from './run-delivery';
import { agentEffectiveStep, agentRecoveredStepIds, agentUnresolvedSteps } from './run-recovery';
import { diagnosticError, type AgentDiagnostic, type TraceContext } from './diagnostics';
import { agentRunActivity, agentRequestSteps, agentRequestUsage, agentBudgetKeys, defaultAgentBudgetLimits, isAcceptanceReport, isAgentArtifact, isAgentIdentifier, isAgentParams, isAgentRun, isAgentRunPreferences, isAgentCanvasContext, isAgentExecutionLimits, isAgentRetryCommand, type AgentExecutionLimits, type AgentCanvasContext, type AcceptanceReport, type AgentBudgetCost, type AgentBudgetLimits, type AgentDelivery, type AgentRun, type AgentRunActivity, type AgentRunProgress, type AgentRunSubmitInput, type AgentRunPreferences, type AgentRunTool, type AgentStep, type AgentStepInput, type ApprovalRequest, type AgentContextCompaction, type AgentContextSummary, type AgentContextUsage } from './run-model';
import { abortable } from '../tasks/cancellation';

export type AgentPlannerResult =
  | { type: 'tool'; step: AgentStepInput; projectName?: string; delivery?: AgentDelivery }
  | { type: 'delivery'; delivery: AgentDelivery; projectName?: string }
  | { type: 'final'; text: string; projectName?: string }
  | { type: 'complete'; projectName?: string }
  /** Compatibility for existing runtime integrations; DesignAgentService emits only one action. */
  | AgentStepInput[]
  | { steps: AgentStepInput[]; projectName?: string };
export type AgentPlannerContextUpdate = { contextSummary?: AgentContextSummary; contextUsage?: AgentContextUsage; contextCompactions?: AgentContextCompaction[] };
export type AgentRunRuntimeOptions = { loadExecutionLimits?: () => Promise<AgentExecutionLimits | undefined>; initializeDelivery?: (run: AgentRun, firstTool?: string) => AgentDelivery | undefined; onDiagnostic?: (event: AgentDiagnostic) => void | Promise<void>; withDiagnosticContext?: <T>(context: TraceContext, operation: () => Promise<T>) => Promise<T>; readOnly?: boolean; initialRuns?: readonly AgentRun[]; persist: (run: AgentRun) => Promise<void>; onChanged?: (run: AgentRun) => void; onProjectName?: (run: AgentRun, name: string) => Promise<boolean>; tools: readonly AgentRunTool[]; planner?: (run: AgentRun, signal: AbortSignal, publishProgress: (progress: string | Omit<AgentRunProgress, 'messageId'>) => Promise<void>, updateContext: (patch: AgentPlannerContextUpdate) => Promise<boolean>, reserveReasoningCall: () => Promise<boolean>, plannerCallId: string) => Promise<AgentPlannerResult>; canRecoverPaidStep?: (step: AgentStep, run: AgentRun) => boolean; summarizeAcceptance?: (run: AgentRun) => AcceptanceReport; verifyExport?: (run: AgentRun, exportId: string, signal: AbortSignal) => Promise<boolean>; getStepStopReason?: (run: AgentRun, step: AgentStepInput) => string | undefined };
export type AgentRunRuntime = { get: (id: string) => AgentRun | undefined; list: (projectId?: string) => AgentRun[]; listActivity: (libraryId: string) => AgentRunActivity[]; submit: (input: AgentRunSubmitInput) => Promise<AgentRun>; sendMessage: (id: string, text: string, assetIds?: string[], preferences?: AgentRunPreferences, messageId?: string, canvas?: AgentCanvasContext) => Promise<AgentRun>; pause: (id: string) => Promise<AgentRun>; resume: (id: string) => Promise<AgentRun>; stop: (id: string) => Promise<AgentRun>; updateGoal: (id: string, goal: string) => Promise<AgentRun>; acceptStep: (id: string, stepId: string) => Promise<AgentRun>; provideInput: (id: string, stepId: string, paramsPatch: Record<string, unknown>) => Promise<AgentRun>; adjustBudget: (id: string, limits: Partial<AgentBudgetLimits>) => Promise<AgentRun>; approve: (id: string, approvalId: string, approved?: boolean) => Promise<AgentRun>; flush: () => Promise<void>; shutdown: () => Promise<void>; hasActiveWork: () => boolean };
const clone = <T>(value: T): T => structuredClone(value);
const sameAttachments = (left?: string[], right?: string[]) =>
  JSON.stringify([...new Set(left)]) === JSON.stringify([...new Set(right)]);
const now = () => new Date().toISOString();
const activeStates = new Set(['running', 'paused', 'waiting-input', 'waiting-approval']);
const fingerprint = (run: AgentRun, step: Pick<AgentStep, 'id' | 'tool' | 'params'>) => JSON.stringify({ revision: run.revision, id: step.id, tool: step.tool, params: step.params });
const errorCode = (error: unknown) => diagnosticError(error).code;
const loopGuardErrors = new Set(['AGENT_CORRECTION_LINEAGE_INVALID', 'AGENT_TOOL_PARAMS_INVALID', 'AGENT_DUPLICATE_READ']);
const executionPauses = new Set(['AGENT_RUN_TIME_EXCEEDED', 'AGENT_COST_RATE_REQUIRED', 'AGENT_COST_LIMIT_EXCEEDED']);
const plannerInterruptions = new Set(['PROVIDER_HTTP_ERROR', 'PROVIDER_STAGE_TIMEOUT', 'PROVIDER_RATE_LIMITED', 'AGENT_CONTEXT_COMPACTION_TIMEOUT']);
const validateLimits = (limits: Partial<AgentBudgetLimits>) => {
  if (!limits || typeof limits !== 'object' || Array.isArray(limits) || Object.entries(limits).some(([key, count]) => !agentBudgetKeys.includes(key as keyof AgentBudgetLimits) || !Number.isSafeInteger(count) || Number(count) < 0 || Number(count) > 1_000_000)) throw new Error('AGENT_BUDGET_INVALID');
};
const summarize = (run: AgentRun): AcceptanceReport => {
  run = { ...run, steps: agentRequestSteps(run) };
  const checks = run.steps.flatMap((step) => step.acceptance?.checks.map((check) => ({ ...check, id: `${step.id}-${check.id}`.slice(0, 200) })) ?? []);
  const statuses = run.steps.filter((step) => step.state === 'completed').map((step) => step.acceptance?.status ?? 'unverified');
  const interrupted = agentUnresolvedSteps(run).length > 0;
  const status = statuses.length && statuses.every((value) => value === 'passed') && !interrupted ? 'passed' : statuses.some((value) => value === 'passed') || statuses.includes('partial') ? 'partial' : statuses.includes('failed') || interrupted ? 'failed' : 'unverified';
  return { status, checks };
};

export const createAgentRunRuntime = (options: AgentRunRuntimeOptions): AgentRunRuntime => {
  const acceptanceFor = (run: AgentRun) => options.summarizeAcceptance?.(clone(run)) ?? summarize(run);
  const runs = new Map<string, AgentRun>();
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]));
  if (tools.size !== options.tools.length) throw new Error('AGENT_TOOL_DUPLICATE');
  const executions = new Map<string, Promise<void>>();
  const controllers = new Map<string, AbortController>();
  const planningControllers = new Map<string, AbortController>();
  const mutations = new Map<string, Promise<unknown>>();
  const writes = new Map<string, Promise<void>>();
  const writeErrors = new Map<string, unknown>();
  let closed = false;
  const writable = () => { if (options.readOnly) throw new Error('WORKSPACE_NOT_WRITABLE'); };
  const required = (id: string) => { const run = runs.get(id); if (!run) throw new Error('AGENT_RUN_NOT_FOUND'); return run; };
  const traceContext = (run: AgentRun, step?: AgentStep): TraceContext => {
    const messageId = step?.messageId ?? run.messages?.at(-1)?.id;
    return { purpose: 'agent', traceId: messageId ?? run.id, libraryId: run.libraryId, projectId: run.projectId, runId: run.id, ...(messageId ? { messageId } : {}), ...(step ? { stepId: step.id, callId: step.callId } : {}) };
  };
  const emit = async (run: AgentRun, event: string, details: Partial<AgentDiagnostic> = {}, context = traceContext(run)) => {
    try { void Promise.resolve(options.onDiagnostic?.({ ...context, timestamp: now(), event, ...details })).catch(() => undefined); }
    catch { /* Diagnostics cannot prevent a message or task from progressing. */ }
  };
  const inContext = <T>(context: TraceContext, operation: () => Promise<T>) => options.withDiagnosticContext ? options.withDiagnosticContext(context, operation) : operation();
  const lastStates = new Map<string, string>();
  const save = async (run: AgentRun, streaming = false) => {
    if (options.readOnly) return;
    run.updatedAt = new Date(Math.max(Date.now(), Date.parse(run.updatedAt) + 1)).toISOString();
    recordProgress(run);
    const snapshot = clone(run);
    const publish = () => { try { options.onChanged?.(clone(snapshot)); } catch { /* A closed renderer cannot fail execution. */ } };
    // Draft text can paint before storage finishes; accepted messages and execution
    // boundaries are delivered only after their durable write succeeds.
    if (streaming) publish();
    const write = (writes.get(run.id) ?? Promise.resolve()).catch(() => undefined).then(() => options.persist(snapshot));
    writes.set(run.id, write);
    try {
      await write;
      writeErrors.delete(run.id);
      if (!streaming) {
        publish();
        const state = JSON.stringify([snapshot.state, snapshot.pauseReason]);
        if (lastStates.get(run.id) !== state) {
          lastStates.set(run.id, state);
          await emit(snapshot, 'run.state', { state: snapshot.state, reason: snapshot.pauseReason });
        }
      }
    } catch (error) {
      writeErrors.set(run.id, error);
      await emit(snapshot, 'persistence.failed', { error: diagnosticError(error) });
      throw error;
    } finally { if (writes.get(run.id) === write) writes.delete(run.id); }
  };
  const mutate = async <T>(id: string, operation: () => Promise<T>): Promise<T> => {
    const pending = (mutations.get(id) ?? Promise.resolve()).catch(() => undefined).then(operation);
    mutations.set(id, pending);
    try { return await pending; } finally { if (mutations.get(id) === pending) mutations.delete(id); }
  };
  const assertProjectAvailable = (scope: { libraryId: string; projectId: string }, currentId?: string) => {
    for (const other of runs.values()) if (other.id !== currentId && other.libraryId === scope.libraryId && other.projectId === scope.projectId && activeStates.has(other.state)) throw new Error('AGENT_PROJECT_BUSY');
  };
  const mutateActive = <T>(id: string, operation: () => Promise<T>) => mutate(id, () => {
    assertProjectAvailable(required(id), id);
    return operation();
  });
  // These controls run after execution drains. A failed write must leave the decision actionable.
  const saveControl = async (run: AgentRun, previous: AgentRun) => {
    try { await save(run); }
    catch (error) {
      const interrupted = run.pauseReason === 'AGENT_PAUSED' || run.pauseReason === 'AGENT_STOPPED';
      const control = interrupted ? { state: run.state, pauseReason: run.pauseReason } : undefined;
      for (const key of Object.keys(run)) if (!(key in previous)) Reflect.deleteProperty(run, key);
      Object.assign(run, previous, control);
      if (run.state === 'stopped') {
        for (const entry of run.approvals) if (entry.state === 'pending') entry.state = 'expired';
        for (const step of run.steps) step.unknownRetryAuthorized = false;
      }
      throw error;
    }
  };
  const installPlan = (run: AgentRun, proposed: AgentStepInput[]) => {
    if (!Array.isArray(proposed) || proposed.length + run.steps.length > 512) throw new Error('AGENT_PLAN_INVALID');
    const ids = new Set(run.steps.map((step) => step.id));
    const allIds = new Set([...ids, ...proposed.map((step) => step.id)]);
    for (const step of proposed) {
      if (step.id === 'planner' || !isAgentIdentifier(step.id) || !isAgentIdentifier(step.tool) || ids.has(step.id) || !isAgentParams(step.params) || step.correctionOf !== undefined && !isAgentIdentifier(step.correctionOf) || step.dependsOn !== undefined && (!Array.isArray(step.dependsOn) || step.dependsOn.some((id) => !isAgentIdentifier(id) || !allIds.has(id) || id === step.id))) throw new Error('AGENT_PLAN_INVALID');
      ids.add(step.id);
      const tool = tools.get(step.tool);
      if (!tool) throw new Error('AGENT_TOOL_UNAVAILABLE');
      if (!tool.validate(clone(step.params), clone(run))) throw new Error('AGENT_TOOL_PARAMS_INVALID');
    }
    for (const step of proposed) {
      const comparable = (params: Record<string, unknown>) => JSON.stringify(canonical(Object.fromEntries(Object.entries(params).filter(([key]) => key !== 'title'))));
      const failed = step.recoveryOf ? run.steps.find((entry) => entry.id === step.recoveryOf)
        : [...agentRequestSteps(run)].reverse().find((entry) => entry.state === 'failed' && entry.attempt > 0 && entry.tool === step.tool && !(entry.logicalActionId && step.logicalActionId && entry.logicalActionId !== step.logicalActionId) && comparable(entry.params) === comparable(step.params));
      if (step.deliverySlotId !== undefined && !isAgentIdentifier(step.deliverySlotId)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
      if (step.recoveryOf !== undefined && (!isAgentIdentifier(step.recoveryOf) || !failed)) throw new Error('AGENT_RECOVERY_INVALID');
      if (failed) {
        const sameSource = !(failed.logicalActionId && step.logicalActionId && failed.logicalActionId !== step.logicalActionId) && (comparable(failed.params) === comparable(step.params) || step.tool === 'search-web' && Boolean(failed.logicalActionId && failed.logicalActionId === step.logicalActionId)
          || Boolean(tools.get(step.tool)?.imageEdit && JSON.stringify(failed.params.referenceAssetIds ?? []) === JSON.stringify(step.params.referenceAssetIds ?? []) && imageEditLineage(run, failed.params) && imageEditLineage(run, failed.params) === imageEditLineage(run, step.params)));
        if (failed.state !== 'failed' || failed.tool !== step.tool || !agentRequestSteps(run).includes(failed) || !sameSource) throw new Error('AGENT_RECOVERY_INVALID');
        step.recoveryOf = failed.id;
        step.dependsOn = step.dependsOn?.filter((id) => id !== failed.id);
      }
    }
    const combined = [...run.steps, ...proposed.map((step) => ({ ...clone(step), messageId: run.messages?.at(-1)?.id, dependsOn: [...new Set([...(step.dependsOn ?? []), ...(step.correctionOf && allIds.has(step.correctionOf) ? [step.correctionOf] : [])])], state: 'pending' as const, attempt: 0, paid: tools.get(step.tool)?.paid ?? false }))];
    const visiting = new Set<string>(); const visited = new Set<string>();
    const visit = (id: string): void => {
      if (visiting.has(id)) throw new Error('AGENT_PLAN_INVALID');
      if (visited.has(id)) return;
      visiting.add(id); combined.find((step) => step.id === id)?.dependsOn.forEach(visit); visiting.delete(id); visited.add(id);
    };
    combined.forEach((step) => visit(step.id));
    run.steps = combined;
  };
  const imageEditLineage = (run: AgentRun, params: Record<string, unknown>, seen = new Set<string>()): string | undefined => {
    const sourceStepId = typeof params.sourceStepId === 'string' ? params.sourceStepId : undefined;
    const sourceArtifactId = typeof params.sourceArtifactId === 'string' ? params.sourceArtifactId : undefined;
    const sourceAssetId = typeof params.sourceAssetId === 'string' ? params.sourceAssetId : undefined;
    const artifact = sourceArtifactId ? run.artifacts.find((entry) => entry.id === sourceArtifactId)
      : sourceAssetId ? [...run.artifacts].reverse().find((entry) => entry.kind === 'image' && entry.assetId === sourceAssetId) : undefined;
    const producerId = sourceStepId ?? artifact?.sourceStepId;
    if (producerId && !seen.has(producerId)) {
      seen.add(producerId);
      const producer = run.steps.find((entry) => entry.id === producerId);
      if (producer) {
        const producedArtifact = run.artifacts.find((entry) => entry.kind === 'image' && entry.sourceStepId === producer.id);
        if (!tools.get(producer.tool)?.imageEdit) return `step:${producer.id}`;
        return imageEditLineage(run, producer.params, seen) ?? (producedArtifact?.assetId ? `asset:${producedArtifact.assetId}` : `step:${producer.id}`);
      }
    }
    if (artifact?.sourceStepId) return `step:${artifact.sourceStepId}`;
    return sourceAssetId ? `asset:${sourceAssetId}` : undefined;
  };
  const canonical = (value: unknown): unknown => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ')
    : Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, canonical(entry)])) : value;
  const operationSignature = (step: AgentStepInput, run?: AgentRun) => {
    const params = Object.fromEntries(Object.entries(step.params).filter(([key]) => !['sourceAssetId', 'sourceArtifactId', 'sourceStepId', 'title'].includes(key)));
    if (run && params.referenceAssetIds === undefined) {
      const source = agentImageInput(run, step);
      const references = run.delivery?.slots.find(entry => entry.id === step.deliverySlotId)?.referenceAssetIds?.filter(id => id !== source);
      if (references?.length) params.referenceAssetIds = references;
    }
    return JSON.stringify([step.tool, canonical(params)]);
  };
  const declinedHistoricalRetry = (run: AgentRun, step: AgentStep) => step.state === 'unknown'
    && !agentRequestSteps(run).includes(step)
    && [...run.approvals].reverse().find(entry => entry.kind === 'retry-unknown' && entry.stepId === step.id)?.state === 'rejected';
  const savedOutputToResume = (run: AgentRun) => {
    if (run.state !== 'paused') return undefined;
    const steps = agentRequestSteps(run);
    const last = steps.at(-1);
    const cutout = run.pauseReason === 'AGENT_REPEATED_PLAN_FAILURE' ? steps.slice().reverse().find(step =>
      step.tool === 'remove-background' && step.state === 'failed' && step.errorCode === 'RESULT_ASPECT_RATIO_INVALID') : undefined;
    const step = cutout ?? (last?.errorCode === run.pauseReason ? last : undefined);
    return step?.state === 'failed' && options.canRecoverPaidStep?.(clone(step), clone(run)) ? step : undefined;
  };
  const repeatedSuccessfulImageEdit = (run: AgentRun, candidate: AgentStepInput): AgentStep | undefined => {
    if (!tools.get(candidate.tool)?.imageEdit || candidate.correctionOf) return undefined;
    const lineage = imageEditLineage(run, candidate.params);
    return lineage ? agentRequestSteps(run).find((step) => step.state === 'completed' && !step.reusedFrom && tools.get(step.tool)?.imageEdit
      && imageEditLineage(run, step.params) === lineage && operationSignature(step, run) === operationSignature(candidate, run)) : undefined;
  };
  const requestApproval = (run: AgentRun, kind: ApprovalRequest['kind'], step: Pick<AgentStep, 'id' | 'tool' | 'params'>, reason: string, requestedLimits?: Partial<AgentBudgetLimits>) => {
    const key = fingerprint(run, step);
    if (!run.approvals.some((entry) => entry.state === 'pending' && entry.kind === kind && entry.stepId === step.id && entry.fingerprint === key)) run.approvals.push({ id: `approval-${crypto.randomUUID()}`, kind, stepId: step.id, fingerprint: key, reason, state: 'pending', createdAt: now(), ...(requestedLimits ? { requestedLimits } : {}) });
    run.state = 'waiting-approval'; run.pauseReason = reason;
  };
  const reserve = (run: AgentRun, step: Pick<AgentStep, 'id' | 'tool' | 'params'>, cost: AgentBudgetCost, correctionOf?: string): boolean => {
    validateLimits(cost);
    const costPause = agentCostPauseReason(run, cost);
    if (costPause) {
      run.state = 'paused'; run.pauseReason = costPause; run.progress = undefined;
      return false;
    }
    const requestedLimits: Partial<AgentBudgetLimits> = {};
    if (correctionOf && !isAgentIdentifier(correctionOf)) throw new Error('AGENT_CORRECTION_TARGET_INVALID');
    if (correctionOf && (run.corrections?.[correctionOf] ?? 0) >= run.budget.limits.correctionsPerImage) requestedLimits.correctionsPerImage = (run.corrections?.[correctionOf] ?? 0) + 1;
    const requestUsage = agentRequestUsage(run.budget);
    for (const [key, count] of Object.entries(cost) as Array<[keyof AgentBudgetCost, number]>) if ((key !== 'toolExecutions' || run.budget.enforceToolLimit === true) && requestUsage[key] + count > run.budget.limits[key]) requestedLimits[key] = requestUsage[key] + count;
    if (requestedLimits.imageCalls !== undefined && step.tool === 'generate-image' && run.delivery?.mode === 'create') {
      const pendingImages = agentMissingDeliverySlots(run).length;
      requestedLimits.imageCalls = Math.max(requestedLimits.imageCalls, requestUsage.imageCalls + pendingImages);
    }
    if (Object.keys(requestedLimits).length) { requestApproval(run, 'budget', step, 'AGENT_BUDGET_EXCEEDED', requestedLimits); return false; }
    const reserved = run.executionLimits?.maxCostMicros !== undefined ? reservedAgentCost(run, cost) : undefined;
    for (const [key, count] of Object.entries(cost) as Array<[keyof AgentBudgetCost, number]>) run.budget.used[key] += count;
    if (reserved !== undefined && reserved <= run.executionLimits!.maxCostMicros!) run.budget.costReservation = { micros: reserved, usage: clone(run.budget.used) };
    if (correctionOf) {
      run.corrections ??= {};
      const previousMaximum = Math.max(0, ...Object.values(run.corrections));
      run.corrections[correctionOf] = (run.corrections[correctionOf] ?? 0) + 1;
      run.budget.used.correctionsPerImage += Math.max(...Object.values(run.corrections)) - previousMaximum;
    }
    return true;
  };
  const applyGuidance = (run: AgentRun) => {
    for (const step of run.steps) if (step.unknownRetryAuthorized && step.state !== 'completed') { step.state = 'unknown'; step.errorCode = 'PROVIDER_RESULT_UNKNOWN'; }
    run.steps = run.steps.filter((step) => step.state === 'completed' || step.state === 'unknown');
    const retainedIds = new Set(run.steps.map((step) => step.id));
    for (const step of run.steps) {
      step.unknownRetryAuthorized = false;
      step.dependsOn = step.dependsOn.filter((id) => retainedIds.has(id));
      if (step.recoveryOf && !retainedIds.has(step.recoveryOf)) delete step.recoveryOf;
    }
    for (const approval of run.approvals) if (approval.state === 'pending' || approval.state === 'approved') { approval.state = 'expired'; approval.resolvedAt = now(); }
    run.revision++;
    run.budget.requestStart = clone(run.budget.used);
    delete run.budget.costReservation;
    run.corrections = {};
    run.consecutivePlanFailures = 0;
    const revision = reviseAgentDelivery(run);
    if (revision !== 'ambiguous') run.delivery = revision ?? options.initializeDelivery?.(clone(run));
    run.pendingGuidance = false;
    run.progress = undefined;
    run.planningComplete = !options.planner;
    run.pauseReason = revision === 'ambiguous' ? 'AGENT_REVISION_TARGET_AMBIGUOUS' : undefined;
    if (revision === 'ambiguous') run.state = 'waiting-input';
    run.acceptance = { status: 'unverified', checks: [] };
  };
  const interruptCompactions = (run: AgentRun) => {
    let compactionInterrupted = false;
    for (const compaction of run.contextCompactions ?? []) if (compaction.status === 'running') {
      compaction.status = 'failed';
      compaction.errorCode = 'AGENT_CONTEXT_COMPACTION_INTERRUPTED';
      compaction.finishedAt = now();
      compactionInterrupted = true;
    }
    return compactionInterrupted;
  };
  const persistedInitial: Promise<void>[] = [];
  for (const initial of options.initialRuns ?? []) {
    if (!isAgentRun(initial) || runs.has(initial.id)) throw new Error('AGENT_RUN_INVALID');
    const run = clone(initial);
    let budgetPolicyChanged = false;
    const compactionInterrupted = interruptCompactions(run);
    if (run.budget.enforceToolLimit !== true) {
      for (const approval of run.approvals) {
        if (approval.state !== 'pending' || approval.kind !== 'budget' || approval.requestedLimits?.toolExecutions === undefined) continue;
        delete approval.requestedLimits.toolExecutions;
        budgetPolicyChanged = true;
        if (!Object.keys(approval.requestedLimits).length) { approval.state = 'expired'; approval.resolvedAt = now(); }
      }
      if (budgetPolicyChanged && run.state === 'waiting-approval' && !run.approvals.some((approval) => approval.state === 'pending')) { run.state = 'paused'; run.pauseReason = 'AGENT_BUDGET_POLICY_UPDATED'; }
    }
    if (run.state === 'running') { run.state = 'paused'; run.pauseReason = 'AGENT_RESTART_PAUSED'; }
    let interrupted = false;
    const pendingApproval = run.approvals.find((entry) => entry.state === 'pending');
    for (const step of run.steps) {
      if (step.state !== 'running' && step.state !== 'unknown' || declinedHistoricalRetry(run, step)) continue;
      const waitingForBudget = pendingApproval?.kind === 'budget' && pendingApproval.stepId === step.id && pendingApproval.fingerprint === fingerprint(run, step);
      const recoverable = waitingForBudget || options.canRecoverPaidStep?.(clone(step), clone(run));
      if (step.state === 'unknown' && !recoverable) continue;
      const unknown = step.paid && !recoverable;
      step.state = unknown ? 'unknown' : 'pending';
      step.errorCode = unknown ? 'PROVIDER_RESULT_UNKNOWN' : undefined;
      interrupted = true;
    }
    if (interrupted) { run.state = 'paused'; run.pauseReason = 'AGENT_RESTART_PAUSED'; }
    if (pendingApproval && (run.state === 'paused' || run.state === 'waiting-approval')) {
      run.state = 'waiting-approval'; run.pauseReason = pendingApproval.reason;
    }
    runs.set(run.id, run);
    if (run.state !== initial.state || interrupted || budgetPolicyChanged || compactionInterrupted) persistedInitial.push(save(run));
  }
  const initialization = Promise.all(persistedInitial).then(() => undefined);
  // Attach immediately; callers observe a rejected initialization through flush/submit.
  void initialization.catch(() => undefined);

  const execute = async (id: string, controller: AbortController): Promise<void> => {
    const run = required(id);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const loadLimits = async () => {
      if (deadline !== undefined) clearTimeout(deadline);
      if (options.loadExecutionLimits) {
        const limits = await abortable(controller.signal, options.loadExecutionLimits);
        if (limits !== undefined && !isAgentExecutionLimits(limits)) throw new Error('AGENT_EXECUTION_LIMITS_INVALID');
        run.executionLimits = limits ? clone(limits) : undefined;
      }
      const seconds = run.executionLimits?.maxDurationSeconds;
      if (seconds === undefined || run.state !== 'running' || controller.signal.aborted) return;
      const expire = () => {
        if (run.state !== 'running' || controller.signal.aborted) return;
        run.state = 'paused'; run.pauseReason = 'AGENT_RUN_TIME_EXCEEDED'; run.progress = undefined;
        controller.abort(new Error('AGENT_RUN_TIME_EXCEEDED'));
      };
      const remaining = Date.parse(run.messages?.at(-1)?.createdAt ?? run.createdAt) + seconds * 1000 - Date.now();
      if (remaining <= 0) expire();
      else deadline = setTimeout(expire, remaining);
    };
    const ensureDelivery = (firstTool?: string) => {
      if (!run.delivery) run.delivery = options.initializeDelivery?.(clone(run), firstTool);
      if (run.delivery?.mode === 'review') {
        const refreshed = options.initializeDelivery?.(clone(run), firstTool);
        for (const slot of run.delivery.slots) if (!slot.sourceAssetId) slot.sourceAssetId = refreshed?.slots.find((entry) => entry.id === slot.id)?.sourceAssetId;
      }
      // Old records get slot links only when execution is explicitly resumed.
      if (run.delivery) for (const step of agentRequestSteps(run)) if (step.state === 'completed' && !step.deliverySlotId && !step.reusedFrom && producesAgentImage(step.tool)) {
        try { bindAgentDeliverySlot(run, step); } catch { /* Extra historical outputs do not authorize new image requests. */ }
      }
    };
    const allowFinalization = async (): Promise<boolean> => {
      if (run.steps.some((step) => step.state === 'waiting-input')) return true;
      ensureDelivery();
      if (!run.delivery) return true;
      if (run.delivery.expectedImageCount < 1 || run.delivery.expectedImageCount > maxDeliveryItems) {
        run.state = 'waiting-input'; run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION'; run.progress = undefined;
        await save(run); return false;
      }
      const report = evaluateDelivery(run);
      const failedCutouts = failedIndependentCutoutSlots(run);
      const onlyFailedCutoutsRemain = report.missing.length > 0 && report.missing.every(id => failedCutouts.has(id))
        && !report.unchecked.length && !report.unexported.length;
      if (report.complete || onlyFailedCutoutsRemain) {
        const exportIds = run.plan?.items.flatMap(item => item.exportIds) ?? [];
        if (options.verifyExport) {
          for (const exportId of exportIds) {
            if (await options.verifyExport(clone(run), exportId, controller.signal)) continue;
            controller.signal.throwIfAborted();
            const artifact = run.artifacts.find(entry => entry.kind === 'export' && entry.exportId === exportId);
            const step = run.steps.find(entry => entry.id === artifact?.sourceStepId);
            if (step) { step.state = 'failed'; step.errorCode = 'AGENT_EXPORT_RECEIPT_MISMATCH'; }
            run.acceptance = acceptanceFor(run);
            run.state = 'partial'; run.pauseReason = 'AGENT_EXPORT_RECEIPT_MISMATCH'; run.progress = undefined;
            await save(run);
            return false;
          }
        }
        return true;
      }
      run.acceptance = acceptanceFor(run);
      const outputCount = run.delivery.expectedImageCount * 3 - report.missing.length * 3 - report.unchecked.length * 2 - report.unexported.length;
      const previous = run.delivery.completionAttempts;
      const count = previous?.outputCount === outputCount ? previous.count + 1 : 1;
      run.delivery.completionAttempts = { count, outputCount };
      run.progress = undefined; run.planningComplete = false;
      if (count >= 3 || !options.planner) {
        run.state = agentRequestSteps(run).some(step => step.state === 'completed' || step.state === 'failed') ? 'partial' : 'waiting-input';
        run.pauseReason = 'AGENT_DELIVERY_INCOMPLETE';
      }
      await emit(run, 'delivery.completion.rejected', { reason: 'AGENT_DELIVERY_INCOMPLETE', attempt: count });
      await save(run); return false;
    };
    const rejectPlan = async (step: Pick<AgentStep, 'tool' | 'errorCode'>) => {
      run.consecutivePlanFailures = Math.min(3, (run.consecutivePlanFailures ?? 0) + 1);
      if (run.consecutivePlanFailures >= 3) {
        run.state = 'paused'; run.pauseReason = 'AGENT_REPEATED_PLAN_FAILURE';
        await emit(run, 'agent.loop-guard.triggered', { tool: step.tool, reason: step.errorCode, attempt: run.consecutivePlanFailures });
      }
    };
    const pauseOnRepeatedToolFailure = async (step: Pick<AgentStep, 'id' | 'tool' | 'errorCode'>): Promise<void> => {
      const webFailure = ['search-web', 'read-web'].includes(step.tool) && /^(?:SEARCH_|PROVIDER_SEARCH_)/u.test(step.errorCode ?? '');
      if (!step.errorCode || !loopGuardErrors.has(step.errorCode) && !webFailure) return;
      const matchingFailures = agentRequestSteps(run).filter((entry) => entry.tool === step.tool && entry.state === 'failed' && (webFailure ? /^(?:SEARCH_|PROVIDER_SEARCH_)/u.test(entry.errorCode ?? '') : entry.errorCode === step.errorCode));
      if (matchingFailures.length < 2) return;
      run.state = 'paused';
      run.pauseReason = 'AGENT_REPEATED_TOOL_FAILURE';
      await emit(run, 'agent.loop-guard.triggered', { tool: step.tool, reason: step.errorCode, attempt: matchingFailures.length }, traceContext(run, 'id' in step ? run.steps.find((entry) => entry.id === step.id) : undefined));
    };
    try {
      await initialization;
      let plannerTransportRetries = 0;
      if (!run.pendingGuidance) await loadLimits();
      if (controller.signal.aborted || run.state !== 'running') { await save(run); return; }
      while (run.state === 'running' && !controller.signal.aborted) {
        // Message persistence and plan invalidation share a queue. No old operation may
        // cross this boundary before every accepted message has been saved.
        await mutate(id, async () => {
          if (run.pendingGuidance && run.state === 'running' && !controller.signal.aborted) {
            applyGuidance(run); plannerTransportRetries = 0;
            if (run.state === 'running') await loadLimits();
            await save(run);
          }
        });
        if (run.state !== 'running' || controller.signal.aborted) break;
        for (const step of run.steps) if (step.state === 'pending' && step.dependsOn.some((dependency) => {
          const source = agentEffectiveStep(run, dependency)!;
          return ['failed', 'blocked', 'unknown'].includes(source.state) || source.state === 'completed' && source.acceptance?.status !== 'passed' && tools.get(step.tool)?.requiresAcceptedDependencies !== false;
        })) { step.state = 'blocked'; step.errorCode = 'AGENT_DEPENDENCY_UNACCEPTED'; await emit(run, 'tool.blocked', { tool: step.tool, reason: step.errorCode }, traceContext(run, step)); }
        for (const blocked of run.steps) if (blocked.state === 'blocked' && blocked.dependsOn.length && blocked.dependsOn.every((dependency) => { const source = agentEffectiveStep(run, dependency); return source?.state === 'completed' && (source.acceptance?.status === 'passed' || tools.get(blocked.tool)?.requiresAcceptedDependencies === false); })) { blocked.state = 'pending'; blocked.errorCode = undefined; }
        const unknown = run.steps.find((step) => step.state === 'unknown' && !declinedHistoricalRetry(run, step));
        if (unknown) { requestApproval(run, 'retry-unknown', unknown, 'PROVIDER_RESULT_UNKNOWN'); await save(run); break; }
        const step = run.steps.find((entry) => entry.state === 'pending' && entry.dependsOn.every((dependency) => agentEffectiveStep(run, dependency)?.state === 'completed'));
        if (!step) {
          const last = run.steps.at(-1);
          if (last?.tool === 'discuss' && last.params.purpose === 'reply' && last.state === 'completed' && (!last.messageId || last.messageId === run.messages?.at(-1)?.id)) run.planningComplete = true;
          if (!run.planningComplete && options.planner && !run.steps.some((entry) => entry.state === 'waiting-input')) {
            const planningStep = { id: 'planner', tool: 'planner', params: {} };
            if (!reserve(run, planningStep, { reasoningCalls: 1 })) { await save(run); break; }
            run.progress = undefined;
            await save(run);
            // Guidance cancels thinking, while the execution controller remains reserved
            // for explicit pause/stop. A late planner result cannot install stale steps.
            const planningController = new AbortController();
            const abortPlanning = () => planningController.abort();
            controller.signal.addEventListener('abort', abortPlanning, { once: true });
            planningControllers.set(id, planningController);
            const planningRevision = run.revision;
            const messageId = run.messages?.at(-1)?.id;
            const publishProgress = async (value: string | Omit<AgentRunProgress, 'messageId'>) => {
              await mutate(id, async () => {
                if (planningController.signal.aborted || controller.signal.aborted || run.state !== 'running' || run.pendingGuidance || run.revision !== planningRevision || planningControllers.get(id) !== planningController) return;
                const progress = typeof value === 'string' ? { text: value } : value;
                if (!progress || typeof progress.text !== 'string' || progress.text.length > 12_000 || progress.kind !== undefined && !['thinking', 'reply'].includes(progress.kind) || progress.stepId !== undefined && !isAgentIdentifier(progress.stepId)) throw new Error('AGENT_PROGRESS_INVALID');
                if (progress.kind === 'reply' && !evaluateDelivery(run).complete) return;
                run.progress = { ...progress, ...(messageId ? { messageId } : {}) };
                await save(run, true);
              });
            };
            const updateContext = async (patch: AgentPlannerContextUpdate): Promise<boolean> => mutate(id, async () => {
                if (planningController.signal.aborted || controller.signal.aborted || run.state !== 'running' || run.pendingGuidance || run.revision !== planningRevision || planningControllers.get(id) !== planningController) return false;
                if (!patch || typeof patch !== 'object' || Object.keys(patch).some((key) => !['contextSummary', 'contextUsage', 'contextCompactions'].includes(key))) throw new Error('AGENT_CONTEXT_PATCH_INVALID');
                const next: AgentPlannerContextUpdate = {};
                if (patch.contextSummary !== undefined) next.contextSummary = clone(patch.contextSummary);
                if (patch.contextUsage !== undefined) next.contextUsage = clone(patch.contextUsage);
                if (patch.contextCompactions !== undefined) next.contextCompactions = clone(patch.contextCompactions).slice(-20);
                if (!isAgentRun({ ...run, ...next })) throw new Error('AGENT_CONTEXT_PATCH_INVALID');
                Object.assign(run, next);
                await save(run, true);
                return true;
              });
            const reserveReasoningCall = async (): Promise<boolean> => mutate(id, async () => {
              if (planningController.signal.aborted || controller.signal.aborted || run.state !== 'running' || run.pendingGuidance || run.revision !== planningRevision || planningControllers.get(id) !== planningController) return false;
              const reserved = reserve(run, { id: 'planner', tool: 'planner', params: {} }, { reasoningCalls: 1 });
              await save(run);
              return reserved;
            });
            const planningContext = { ...traceContext(run), callId: `plan-${crypto.randomUUID()}` };
            const planningStartedAt = Date.now();
            let proposed: AgentStepInput[];
            let projectName: string | undefined;
            let plannedDelivery = false;
            try {
              if (run.pendingGuidance || controller.signal.aborted) continue;
              await emit(run, 'planner.started', {}, planningContext);
              const result = await inContext(planningContext, () => abortable(planningController.signal, () => options.planner!(clone(run), planningController.signal, publishProgress, updateContext, reserveReasoningCall, planningContext.callId!)));
              plannerTransportRetries = 0;
              const plannerResult = Array.isArray(result) ? 'tool' : 'type' in result ? result.type : result.steps.length ? 'tool' : 'complete';
              if (Array.isArray(result)) { proposed = result; if (!result.length) run.planningComplete = true; }
              else if ('steps' in result) { proposed = result.steps; projectName = result.projectName; }
              else if (result.type === 'tool') {
                if (result.delivery) {
                  if (result.delivery.messageId !== run.messages?.at(-1)?.id || !producesAgentImage(result.step.tool)) throw invalidAgentDelivery('delivery-scope', 'Declare _meta.delivery for the current request on an image-producing tool call.');
                  const next = resolvePlannedAgentDelivery(run, result.delivery);
                  const dispatched = agentDeliveryLocked(run);
                  if (dispatched && JSON.stringify(canonical({ expectedImageCount: next.expectedImageCount, slots: next.slots })) !== JSON.stringify(canonical({ expectedImageCount: run.delivery?.expectedImageCount, slots: run.delivery?.slots }))) {
                    throw invalidAgentDelivery('delivery-locked', 'Keep the existing output plan after the first image operation. Omit _meta.delivery and use an existing _meta.deliverySlotId.');
                  }
                  if (!dispatched) run.delivery = next;
                }
                proposed = [result.step]; projectName = result.projectName;
              }
              else if (result.type === 'delivery') {
                if (run.pendingGuidance || run.revision !== planningRevision || planningController.signal.aborted) continue;
                if (agentDeliveryLocked(run)) throw invalidAgentDelivery('delivery-locked', 'Continue the saved delivery plan.');
                if (result.delivery.messageId !== messageId || result.delivery.planned !== true || !isAgentRun({ ...run, delivery: result.delivery })) {
                  throw invalidAgentDelivery('delivery-scope', 'Provide a valid delivery plan for the current request.');
                }
                run.delivery = result.delivery;
                run.consecutivePlanFailures = 0;
                run.progress = undefined;
                plannedDelivery = true;
                proposed = [];
                projectName = result.projectName;
              }
              else if (result.type === 'final') { proposed = [{ id: `reply-${crypto.randomUUID()}`, tool: 'discuss', params: { purpose: 'reply', message: result.text } }]; projectName = result.projectName; }
              else { proposed = []; run.planningComplete = true; projectName = result.projectName; }
              await emit(run, 'planner.completed', { durationMs: Date.now() - planningStartedAt, stepCount: Array.isArray(result) ? result.length : 'type' in result && result.type === 'tool' ? 1 : 'steps' in result ? result.steps.length : 0, plannerResult, tool: !Array.isArray(result) && 'type' in result && result.type === 'tool' ? result.step.tool : undefined }, planningContext);
            } catch (error) {
              const deliveryFailure = isAgentDeliveryValidationError(error) ? error : undefined;
              await emit(run, planningController.signal.aborted ? 'planner.cancelled' : 'planner.failed', { durationMs: Date.now() - planningStartedAt, error: diagnosticError(error), reason: deliveryFailure?.reason }, planningContext);
              if (planningController.signal.aborted && run.pendingGuidance && !controller.signal.aborted) continue;
              if (required(id).state !== 'running') { await save(run); break; }
              const retryDelay = plannerRetryDelay(error, plannerTransportRetries);
              if (retryDelay !== undefined && !controller.signal.aborted && !planningController.signal.aborted) {
                plannerTransportRetries++;
                await emit(run, 'planner.retrying', { attempt: plannerTransportRetries, durationMs: retryDelay, error: diagnosticError(error) }, planningContext);
                try { await waitForProviderRetry(planningController.signal, retryDelay); }
                catch (waitingError) {
                  if (planningController.signal.aborted && (run.pendingGuidance || controller.signal.aborted)) continue;
                  throw waitingError;
                }
                continue;
              }
              const code = errorCode(error);
              if (code === 'AGENT_CANVAS_TARGET_AMBIGUOUS') {
                run.state = 'waiting-input'; run.pauseReason = code; await save(run); break;
              }
              if (['AGENT_PLANNER_MULTIPLE_TOOLS', 'AGENT_TOOL_ARGUMENTS_INVALID', 'AGENT_PLANNER_RESPONSE_EMPTY', 'AGENT_DELIVERY_INVALID'].includes(code)) {
                if (run.steps.length >= 512) throw new Error('AGENT_PLAN_LIMIT');
                const rejected: AgentStep = { id: `rejected-${crypto.randomUUID()}`, tool: 'planner', params: {}, dependsOn: [], messageId, state: 'failed', attempt: 0, errorCode: code, ...(deliveryFailure ? { summary: deliveryFailure.feedback } : {}) };
                run.steps.push(rejected);
                await rejectPlan(rejected);
                await save(run);
                continue;
              } else throw error;
            } finally {
              controller.signal.removeEventListener('abort', abortPlanning);
              if (planningControllers.get(id) === planningController) planningControllers.delete(id);
              if (interruptCompactions(run)) await save(run);
            }
            if (controller.signal.aborted || run.state !== 'running') break;
            if (run.pendingGuidance) continue;
            if (!plannedDelivery && (!proposed.length || proposed.length === 1 && proposed[0]!.tool === 'discuss' && proposed[0]!.params.purpose === 'reply') && !await allowFinalization()) { if (run.state !== 'running') break; continue; }
            const stopReason = proposed.length === 1 ? options.getStepStopReason?.(clone(run), clone(proposed[0]!)) : undefined;
            if (stopReason) {
              if (!isAgentIdentifier(stopReason)) throw new Error('AGENT_PLAN_INVALID');
              run.state = 'waiting-input'; run.pauseReason = stopReason;
              await emit(run, 'agent.loop-guard.triggered', { tool: proposed[0]!.tool, reason: stopReason }, planningContext);
              await save(run); break;
            }
            if (proposed.length > 1) {
              const first = proposed[0]!;
              proposed = [{ ...first, id: isAgentIdentifier(first.id) ? first.id : `rejected-${crypto.randomUUID()}` }];
              const error = new Error('AGENT_PLAN_MULTIPLE_ACTIONS');
              const step: AgentStep = { id: isAgentIdentifier(first.id) && !run.steps.some((entry) => entry.id === first.id) ? first.id : `rejected-${crypto.randomUUID()}`, tool: isAgentIdentifier(first.tool) ? first.tool : 'invalid-tool', params: isAgentParams(first.params) ? clone(first.params) : {}, dependsOn: [], messageId: run.messages?.at(-1)?.id, state: 'failed', attempt: 0, errorCode: error.message, summary: 'Planner returned more than one action. Choose and return exactly one next tool action.' };
              if (run.steps.length >= 512) throw new Error('AGENT_PLAN_LIMIT');
              run.steps.push(step);
              await rejectPlan(step);
              proposed = [];
              await emit(run, 'plan.rejected', { plannerResult: 'invalid-action', tool: step.tool, error: diagnosticError(error) }, planningContext);
            }
            try { installPlan(run, proposed); } catch (error) {
              const reason = errorCode(error);
              const rejected = proposed[0];
              const safeTool = rejected && isAgentIdentifier(rejected.tool) ? rejected.tool : 'invalid-tool';
              const safeParams = rejected && isAgentParams(rejected.params) ? clone(rejected.params) : {};
              const step: AgentStep = { id: rejected && isAgentIdentifier(rejected.id) && !run.steps.some((entry) => entry.id === rejected.id) ? rejected.id : `rejected-${crypto.randomUUID()}`, tool: safeTool, params: safeParams, dependsOn: [], messageId: run.messages?.at(-1)?.id, state: 'failed', attempt: 0, errorCode: reason.slice(0, 200), summary: reason === 'AGENT_RECOVERY_INVALID' ? 'Recovery must refer to an actually failed step in the current user request using the same tool, source and reference images. Do not link to completed, unknown or rejected actions. Omit recoveryOf for a new request.' : `Planner action rejected locally (${reason.slice(0, 120)}). Choose one valid tool action and correct its arguments.` };
              if (run.steps.length >= 512) throw new Error('AGENT_PLAN_LIMIT');
              run.steps.push(step);
              await rejectPlan(step);
              await emit(run, 'plan.rejected', { plannerResult: 'invalid-action', tool: safeTool, error: diagnosticError(error) }, planningContext);
              await emit(run, 'tool.rejected', { tool: safeTool, reason }, traceContext(run, step));
            }
            const fallbackName = run.preferences?.automaticProjectName;
            const normalizedProjectName = projectName?.trim();
            if (run.messages?.length === 1 && fallbackName && normalizedProjectName && normalizedProjectName !== fallbackName
              && normalizedProjectName.length <= 80 && !/[\u0000-\u001f\u007f]/u.test(normalizedProjectName)) {
              try {
                if (await options.onProjectName?.(clone(run), normalizedProjectName)) run.generatedProjectName = normalizedProjectName;
              } catch { /* A failed automatic rename must not fail the user's design request. */ }
            }
            await save(run);
            continue;
          }
          if (!await allowFinalization()) { if (run.state === 'running') continue; break; }
          run.acceptance = acceptanceFor(run);
          const interrupted = agentUnresolvedSteps(run).length > 0 || (run.delivery !== undefined || !options.initializeDelivery) && run.acceptance.checks.some((check) => check.status === 'failed');
          run.state = run.steps.some((entry) => entry.state === 'waiting-input') ? 'waiting-input' : !interrupted ? 'completed' : run.steps.some((entry) => entry.state === 'completed') ? 'partial' : 'failed';
          await save(run); break;
        }
        if (producesAgentImage(step.tool) && parseRequest(run).forbidsImages) {
          run.state = 'waiting-input'; run.pauseReason = 'AGENT_IMAGE_FORBIDDEN'; await save(run); break;
        }
        const tool = tools.get(step.tool);
        if (!tool || !tool.validate(clone(step.params), clone(run))) { step.state = 'failed'; step.errorCode = tool ? 'AGENT_TOOL_PARAMS_INVALID' : 'AGENT_TOOL_UNAVAILABLE'; await emit(run, 'tool.rejected', { tool: step.tool, reason: step.errorCode }, traceContext(run, step)); await rejectPlan(step); await save(run); continue; }
        const approval = typeof tool.approval === 'function' ? tool.approval(clone(step), clone(run)) : tool.approval;
        const needsApproval = (reason: string) => !run.approvals.some((entry) => entry.kind === 'tool' && entry.reason === reason && entry.state === 'approved' && entry.stepId === step.id && entry.fingerprint === fingerprint(run, step));
        if (approval && needsApproval(approval)) { requestApproval(run, 'tool', step, approval); await save(run); break; }
        const duplicate = repeatedSuccessfulImageEdit(run, step);
        if (duplicate) {
          const alreadyReused = agentRequestSteps(run).some((entry) => entry.reusedFrom === duplicate.id);
          if (agentImageInput(run, duplicate) !== agentImageInput(run, step) || alreadyReused || step.deliverySlotId && duplicate.deliverySlotId && step.deliverySlotId !== duplicate.deliverySlotId) {
            run.state = 'waiting-input'; run.pauseReason = 'AGENT_DUPLICATE_OPERATION';
            await emit(run, 'agent.loop-guard.triggered', { tool: step.tool, reason: run.pauseReason }, traceContext(run, step));
            await save(run); break;
          }
          step.state = 'completed'; step.reusedFrom = duplicate.id; step.acceptance = clone(duplicate.acceptance);
          step.artifactIds = clone(duplicate.artifactIds); step.deliverySlotId = duplicate.deliverySlotId;
          step.summary = `Reused existing result from step ${duplicate.id}; no new image request was sent.`; step.finishedAt = now();
          await emit(run, 'tool.reused', { tool: step.tool }, traceContext(run, step));
          await save(run); continue;
        }
        ensureDelivery(step.tool);
        if (run.delivery && (run.delivery.expectedImageCount < 1 || run.delivery.expectedImageCount > maxDeliveryItems)) { await allowFinalization(); break; }
        try { bindAgentDeliverySlot(run, step); }
        catch (error) {
          step.state = 'failed'; step.errorCode = errorCode(error);
          if (run.delivery?.planned) step.summary = 'Use an unfinished output slot with its saved source and references, or edit the actual result in its current slot. Skip slots with a definitive cutout failure.';
          await rejectPlan(step); await save(run); continue;
        }
        const cost = typeof tool.budget === 'function' ? tool.budget(clone(step), clone(run)) : tool.budget ?? {};
        // A fresh plan must not silently recreate a paid request whose retry was declined.
        if ((tool.paid || cost.imageCalls) && run.steps.some(previous => declinedHistoricalRetry(run, previous)
          && operationSignature(previous) === operationSignature(step) && agentImageInput(run, previous) === agentImageInput(run, step))
          && needsApproval('PROVIDER_RESULT_UNKNOWN')) {
          requestApproval(run, 'tool', step, 'PROVIDER_RESULT_UNKNOWN'); await save(run); break;
        }
        const usageBeforeDispatch = clone(run.budget.used);
        const reservationBeforeDispatch = run.budget.costReservation;
        const correctionsBeforeDispatch = clone(run.corrections);
        if (!reserve(run, step, { ...cost, toolExecutions: Math.max(1, cost.toolExecutions ?? 1) }, tool.managesCorrectionBudget ? undefined : step.correctionOf)) { await save(run); break; }
        step.state = 'running'; step.imageResultStage = undefined; step.attempt++; step.callId = `call-${crypto.randomUUID()}`; step.paid = tool.paid === true || (cost.imageCalls ?? 0) > 0; step.startedAt = now(); step.errorCode = undefined;
        try { await save(run); }
        catch (error) { run.budget.used = usageBeforeDispatch; run.budget.costReservation = reservationBeforeDispatch; run.corrections = correctionsBeforeDispatch; step.state = 'pending'; step.attempt--; step.callId = undefined; step.startedAt = undefined; throw error; }
        if (controller.signal.aborted || run.state !== 'running' || run.pendingGuidance) { run.budget.used = usageBeforeDispatch; run.budget.costReservation = reservationBeforeDispatch; run.corrections = correctionsBeforeDispatch; step.state = 'pending'; step.attempt--; step.callId = undefined; step.startedAt = undefined; await save(run); if (run.pendingGuidance && !controller.signal.aborted && run.state === 'running') continue; break; }
        const toolContext = traceContext(run, step);
        await emit(run, 'tool.started', { tool: step.tool, attempt: step.attempt }, toolContext);
        try {
          const result = await inContext(toolContext, () => abortable(controller.signal, () => tool.execute({ run: clone(run), step: clone(step), signal: controller.signal, authorizedUnknownRetry: step.unknownRetryAuthorized === true, consumeUnknownRetry: async () => {
            controller.signal.throwIfAborted();
            if (!step.unknownRetryAuthorized || run.state !== 'running') throw new Error('APPROVAL_NOT_PENDING');
            step.unknownRetryAuthorized = false; await save(run);
          }, reserve: async (nestedCost, correctionOf) => {
            controller.signal.throwIfAborted();
            if (run.state !== 'running' || step.state !== 'running') throw new Error('AGENT_STEP_NOT_RUNNING');
            const used = clone(run.budget.used); const corrections = clone(run.corrections);
            const previousReservation = run.budget.costReservation;
            if (!reserve(run, step, nestedCost, correctionOf)) {
              step.state = 'pending';
              step.errorCode = run.pauseReason ?? 'AGENT_BUDGET_EXCEEDED';
              await save(run);
              throw Object.assign(new Error(step.errorCode), { safeToRetry: true });
            }
            try { await save(run); } catch (error) { run.budget.used = used; run.budget.costReservation = previousReservation; run.corrections = corrections; throw Object.assign(new Error('AGENT_RESERVATION_PERSIST_FAILED'), { cause: error, safeToRetry: true }); }
          }, updateStep: async (patch) => {
            controller.signal.throwIfAborted();
            if (run.state !== 'running' || step.state !== 'running') throw new Error('AGENT_STEP_NOT_RUNNING');
            if (patch.taskIds && (!Array.isArray(patch.taskIds) || !patch.taskIds.every(isAgentIdentifier) || new Set(patch.taskIds).size !== patch.taskIds.length)) throw new Error('AGENT_TASK_IDS_INVALID');
            if (patch.taskIds && step.taskIds?.length && JSON.stringify(step.taskIds) !== JSON.stringify(patch.taskIds)) throw new Error('AGENT_TASK_LINK_IMMUTABLE');
            if (patch.summary !== undefined && (typeof patch.summary !== 'string' || patch.summary.length > 12_000)) throw new Error('AGENT_STEP_PATCH_INVALID');
            if (patch.imageResultStage !== undefined && !['retrieving', 'saving'].includes(patch.imageResultStage)) throw new Error('AGENT_STEP_PATCH_INVALID');
            if (patch.imageResultStage) step.imageResultStage = patch.imageResultStage;
            if (patch.taskIds) step.taskIds = [...patch.taskIds];
            if (patch.summary !== undefined) step.summary = patch.summary;
            await save(run);
            if (patch.taskIds) await emit(run, 'tool.linked', { taskIds: [...patch.taskIds] }, toolContext);
          } })));
          if (controller.signal.aborted || run.state !== 'running') { step.state = step.paid ? 'unknown' : 'pending'; step.errorCode = step.paid ? 'PROVIDER_RESULT_UNKNOWN' : undefined; await save(run); break; }
          if (['read-project', 'read-canvas'].includes(step.tool) && result.summary !== undefined && agentRequestSteps(run).some((entry) => entry.id !== step.id && entry.tool === step.tool && entry.state === 'completed' && entry.summary === result.summary)) throw new Error('AGENT_DUPLICATE_READ');
          if (result.artifacts && (!Array.isArray(result.artifacts) || result.artifacts.some((artifact) => !isAgentArtifact(artifact) || artifact.projectId !== run.projectId || run.artifacts.some((existing) => existing.id === artifact.id)) || new Set(result.artifacts.map((artifact) => artifact.id)).size !== result.artifacts.length)) throw new Error('AGENT_ARTIFACT_SCOPE_INVALID');
          if (result.acceptance && !isAcceptanceReport(result.acceptance)) throw new Error('AGENT_ACCEPTANCE_INVALID');
          if (result.taskIds && (!Array.isArray(result.taskIds) || !result.taskIds.every(isAgentIdentifier))) throw new Error('AGENT_TASK_IDS_INVALID');
          if (result.taskIds && step.taskIds?.length && JSON.stringify(step.taskIds) !== JSON.stringify(result.taskIds)) throw new Error('AGENT_TASK_LINK_IMMUTABLE');
          step.summary = result.summary?.slice(0, 12_000) ?? step.summary; step.taskIds = result.taskIds ?? step.taskIds; step.acceptance = clone(result.acceptance ?? { status: 'unverified', checks: [] });
          step.artifactIds = result.artifacts?.map((artifact) => artifact.id) ?? [];
          run.artifacts.push(...clone(result.artifacts ?? []).map((artifact) => ({ ...artifact, sourceStepId: step.id })));
          if (!result.waitingInput && step.tool !== 'discuss') run.consecutivePlanFailures = 0;
          step.state = result.waitingInput ? 'waiting-input' : 'completed'; step.finishedAt = now();
          await emit(run, result.waitingInput ? 'tool.waiting-input' : 'tool.completed', { tool: step.tool, attempt: step.attempt, durationMs: Date.now() - Date.parse(step.startedAt!), reason: result.waitingInput, taskIds: step.taskIds }, toolContext);
          if (result.waitingInput) run.pauseReason = result.waitingInput.slice(0, 1000);
          if (step.paid && typeof result.actualCost === 'number' && Number.isFinite(result.actualCost) && result.actualCost >= 0) {
            step.providerReportedCost = result.actualCost;
          }
          if (result.estimatedCost !== undefined) run.budget.estimatedCost = result.estimatedCost === null || run.budget.estimatedCost === null ? null : run.budget.estimatedCost + result.estimatedCost;
        } catch (error) {
          await emit(run, controller.signal.aborted ? 'tool.cancelled' : 'tool.failed', { tool: step.tool, attempt: step.attempt, durationMs: Date.now() - Date.parse(step.startedAt!), error: diagnosticError(error) }, toolContext);
          step.errorCode = errorCode(error);
          const safeToRetry = error && typeof error === 'object' && 'safeToRetry' in error && error.safeToRetry === true;
          const pauseRun = error && typeof error === 'object' && 'pauseRun' in error && error.pauseRun === true;
          const definitiveProviderRefusal = step.errorCode === 'PROVIDER_CONTENT_POLICY_VIOLATION';
          step.state = (required(id).state === 'waiting-approval' || executionPauses.has(step.errorCode)) && safeToRetry ? 'pending' : definitiveProviderRefusal ? 'failed' : step.paid && !safeToRetry ? 'unknown' : controller.signal.aborted ? 'pending' : 'failed';
          if (definitiveProviderRefusal) { run.state = 'paused'; run.pauseReason = step.errorCode; }
          else if (pauseRun && !(step.deliverySlotId && failedIndependentCutoutSlots(run).has(step.deliverySlotId))) {
            run.state = 'paused'; run.pauseReason = step.errorCode;
            await emit(run, 'agent.loop-guard.triggered', { tool: step.tool, reason: 'AGENT_CHILD_RECOVERY_EXHAUSTED' }, toolContext);
          }
          else await pauseOnRepeatedToolFailure(step);
        }
        await mutations.get(id)?.catch(() => undefined);
        if (run.pendingGuidance && required(id).state === 'waiting-approval' && !controller.signal.aborted) { run.state = 'running'; run.pauseReason = undefined; }
        run.acceptance = acceptanceFor(run);
        await save(run);
      }
    } catch (error) {
      await emit(run, 'run.failed', { error: diagnosticError(error) });
      // A failed persistence boundary must stop dispatch, never continue with uncommitted reservations.
      for (const step of run.steps) if (step.state === 'running') { step.state = step.paid ? 'unknown' : 'pending'; step.errorCode = step.paid ? 'PROVIDER_RESULT_UNKNOWN' : errorCode(error); }
      if (!controller.signal.aborted) { run.state = 'paused'; run.pauseReason = errorCode(error); }
      await save(run).catch(() => undefined);
    } finally { if (deadline !== undefined) clearTimeout(deadline); }
  };
  const schedule = (id: string) => {
    if (closed || executions.has(id) || required(id).state !== 'running') return;
    const controller = new AbortController(); controllers.set(id, controller);
    const promise = execute(id, controller).finally(() => {
      if (controllers.get(id) === controller) controllers.delete(id);
      executions.delete(id);
      // A message can arrive while the previous execution is saving its final state.
      const run = required(id);
      if (run.pendingGuidance && run.state === 'paused' && run.pauseReason === 'AGENT_RUN_TIME_EXCEEDED') run.state = 'running';
      if (run.pendingGuidance && run.state === 'running') schedule(id);
    });
    executions.set(id, promise);
  };
  const pause = async (id: string, stopped = false): Promise<AgentRun> => {
    const run = required(id);
    if (activeStates.has(run.state) && (stopped || run.state !== 'waiting-approval')) { if (stopped) { for (const approval of run.approvals) if (approval.state === 'pending') approval.state = 'expired'; for (const step of run.steps) step.unknownRetryAuthorized = false; } run.state = stopped ? 'stopped' : 'paused'; run.pauseReason = stopped ? 'AGENT_STOPPED' : 'AGENT_PAUSED'; controllers.get(id)?.abort(); }
    await executions.get(id);
    await mutate(id, () => save(run));
    return clone(run);
  };
  const runtime: AgentRunRuntime = {
    get: (id) => { const run = runs.get(id); return run ? clone(run) : undefined; },
    list: (projectId) => [...runs.values()].filter((run) => !projectId || run.projectId === projectId).map(clone),
    listActivity: (libraryId) => [...runs.values()].filter((run) => run.libraryId === libraryId).map(agentRunActivity),
    submit: async (input) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      if (!isAgentIdentifier(input.libraryId) || !isAgentIdentifier(input.projectId) || typeof input.goal !== 'string' || !input.goal.trim() || input.goal.length > 12_000 || input.contextAssetIds !== undefined && (!Array.isArray(input.contextAssetIds) || input.contextAssetIds.length > 512 || !input.contextAssetIds.every(isAgentIdentifier))) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (input.messageId !== undefined && !isAgentIdentifier(input.messageId)) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (input.canvas !== undefined && !isAgentCanvasContext(input.canvas)) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (input.preferences !== undefined && !isAgentRunPreferences(input.preferences)) throw new Error('AGENT_RUN_INPUT_INVALID');
      validateLimits(input.budget ?? {});
      if (input.messageId) {
        const existing = [...runs.values()].find(run => run.libraryId === input.libraryId && run.projectId === input.projectId && run.messages?.[0]?.id === input.messageId);
        if (existing) {
          await initialization;
          if (existing.messages![0]!.text !== input.goal.trim() ||
            !sameAttachments(existing.messages![0]!.assetIds, input.contextAssetIds)) throw new Error('AGENT_MESSAGE_ID_DUPLICATE');
          return clone(existing);
        }
      }
      assertProjectAvailable(input);
      const time = now();
      const run: AgentRun = { version: 1, id: `run-${crypto.randomUUID()}`, libraryId: input.libraryId, projectId: input.projectId, goal: input.goal.trim(), ...(input.preferences ? { preferences: clone(input.preferences) } : {}), messages: [{ id: input.messageId ?? `message-${crypto.randomUUID()}`, role: 'user', text: input.goal.trim(), createdAt: time, ...(input.contextAssetIds?.length ? { assetIds: [...new Set(input.contextAssetIds)] } : {}), ...(input.canvas ? { canvas: clone(input.canvas) } : {}) }], ...(input.contextAssetIds ? { contextAssetIds: [...new Set(input.contextAssetIds)] } : {}), state: 'running', steps: [], artifacts: [], acceptance: { status: 'unverified', checks: [] }, budget: { limits: { ...defaultAgentBudgetLimits, ...input.budget }, enforceToolLimit: input.budget?.toolExecutions !== undefined, used: { toolExecutions: 0, imageCalls: 0, reasoningCalls: 0, searches: 0, extracts: 0, correctionsPerImage: 0 }, actualCost: null, estimatedCost: null }, approvals: [], createdAt: time, updatedAt: time, planningComplete: input.steps !== undefined || !options.planner, revision: 0 };
      run.delivery = options.initializeDelivery?.({ ...clone(run), steps: (input.steps ?? []).map((step) => ({ ...clone(step), dependsOn: step.dependsOn ?? [], messageId: run.messages?.at(-1)?.id, state: 'pending' as const, attempt: 0 })) }, input.steps?.find((step) => tools.get(step.tool)?.paid || tools.get(step.tool)?.imageEdit)?.tool);
      installPlan(run, input.steps ?? []);
      runs.set(run.id, run);
      try { await initialization; await save(run); } catch (error) { runs.delete(run.id); throw error; }
      await emit(run, 'message.accepted');
      schedule(run.id); return clone(run);
    },
    sendMessage: async (id, text, assetIds, preferences, messageId, canvas) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      if (typeof text !== 'string' || !text.trim() || text.length > 12_000 || assetIds !== undefined && (!Array.isArray(assetIds) || assetIds.length > 512 || !assetIds.every(isAgentIdentifier))) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (messageId !== undefined && !isAgentIdentifier(messageId)) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (canvas !== undefined && !isAgentCanvasContext(canvas)) throw new Error('AGENT_RUN_INPUT_INVALID');
      if (preferences !== undefined && !isAgentRunPreferences(preferences)) throw new Error('AGENT_RUN_INPUT_INVALID');
      await initialization;
      // A bare continuation must retain the original message, delivery slots and child task IDs.
      if (!assetIds?.length && (isAgentRetryCommand(text) || /^(?:继续|continue)[。.!！]?$/iu.test(text.trim()))) {
        const run = required(id);
        const deliveryPause = run.pauseReason === 'AGENT_REPEATED_PLAN_FAILURE' && (run.delivery?.planned || agentRequestSteps(run).at(-1)?.errorCode === 'AGENT_DELIVERY_INVALID');
        if (run.state === 'paused' && (deliveryPause || plannerInterruptions.has(run.pauseReason ?? '') || executionPauses.has(run.pauseReason ?? '') || savedOutputToResume(run))) return runtime.resume(id);
      }
      await mutateActive(id, async () => {
        const run = required(id);
        if (run.state === 'stopped') throw new Error('AGENT_RUN_NOT_RESUMABLE');
        // `goal` remains a bounded compatibility projection for tools that still
        // need an overall request string. Full history lives in `messages`.
        const goal = `${run.goal}\n\n${text.trim()}`.slice(-12_000);
        const contextAssetIds = [...new Set([...(run.contextAssetIds ?? []), ...(assetIds ?? [])])];
        const messages = run.messages ?? [{ id: `message-${crypto.randomUUID()}`, role: 'user' as const, text: run.goal, createdAt: run.createdAt }];
        const existing = messageId ? messages.find(message => message.id === messageId) : undefined;
        if (existing) {
          if (existing.text !== text.trim() || !sameAttachments(existing.assetIds, assetIds)) throw new Error('AGENT_MESSAGE_ID_DUPLICATE');
          return;
        }
        if (messages.length >= 512 || contextAssetIds.length > 512) throw new Error('AGENT_RUN_INPUT_INVALID');
        const previous = clone(run);
        run.goal = goal;
        run.messages = [...messages, { id: messageId ?? `message-${crypto.randomUUID()}`, role: 'user', text: text.trim(), createdAt: now(), ...(assetIds?.length ? { assetIds: [...new Set(assetIds)] } : {}), ...(canvas ? { canvas: clone(canvas) } : {}) }];
        run.contextAssetIds = contextAssetIds;
        run.pendingGuidance = true;
        run.state = 'running'; run.pauseReason = undefined;
        if (preferences) run.preferences = { ...run.preferences, ...clone(preferences) };
        try { await save(run); } catch (error) {
          // Tool completion and explicit controls can advance during this write. Undo
          // only the message fields; never replace their live step/result objects.
          run.goal = previous.goal;
          run.messages = previous.messages;
          run.contextAssetIds = previous.contextAssetIds;
          run.preferences = previous.preferences;
          run.pendingGuidance = previous.pendingGuidance;
          if (run.state === 'running') { run.state = previous.state; run.pauseReason = previous.pauseReason; }
          throw error;
        }
        await emit(run, 'message.accepted');
        // The message becomes actionable only after its history is durable.
        planningControllers.get(id)?.abort();
      });
      schedule(id); return clone(required(id));
    },
    pause: (id) => { writable(); return pause(id); },
    stop: (id) => { writable(); return pause(id, true); },
    resume: async (id) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      const run = required(id);
      await executions.get(id);
      await mutateActive(id, async () => {
        if (!['paused', 'waiting-input', 'waiting-approval', 'partial', 'failed'].includes(run.state)) throw new Error('AGENT_RUN_NOT_RESUMABLE');
        const previous = clone(run);
        if (run.pendingGuidance) applyGuidance(run);
        if (run.pauseReason === 'AGENT_REVISION_TARGET_AMBIGUOUS') { await saveControl(run, previous); return; }
        if (run.approvals.some((entry) => entry.state === 'pending')) return;
        for (const step of run.steps) if (step.state === 'unknown' && !declinedHistoricalRetry(run, step) && options.canRecoverPaidStep?.(clone(step), clone(run))) { step.state = 'pending'; step.errorCode = undefined; }
        if (!run.delivery) run.delivery = options.initializeDelivery?.(clone(run));
        const recovered = agentRecoveredStepIds(run);
        const savedOutput = savedOutputToResume(run);
        for (const step of run.steps) {
          if (savedOutput ? step !== savedOutput : plannerInterruptions.has(run.pauseReason ?? '') || executionPauses.has(run.pauseReason ?? '')) continue;
          // Rejected proposals never passed validation and may have lost their dependency metadata.
          if (recovered.has(step.id) || step.state === 'failed' && step.attempt === 0) continue;
          if (['waiting-input', 'failed', 'blocked'].includes(step.state)) { step.state = 'pending'; step.errorCode = undefined; }
        }
        for (const step of run.steps) if (step.state === 'pending' && step.correctionOf && run.steps.some((entry) => entry.id === step.correctionOf) && !step.dependsOn.includes(step.correctionOf)) step.dependsOn.push(step.correctionOf);
        if (run.pauseReason === 'AGENT_REPEATED_PLAN_FAILURE') run.consecutivePlanFailures = 0;
        run.state = 'running'; run.pauseReason = undefined; await saveControl(run, previous);
      });
      schedule(id); return clone(run);
    },
    updateGoal: async (id, goal) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      if (typeof goal !== 'string' || !goal.trim() || goal.length > 12_000) throw new Error('AGENT_RUN_INPUT_INVALID');
      await pause(id); const run = required(id);
      await mutateActive(id, async () => { run.goal = goal.trim(); run.state = 'paused'; run.revision++; for (const step of run.steps) step.unknownRetryAuthorized = false; run.steps = run.steps.filter((step) => step.state === 'completed' || step.state === 'unknown'); for (const entry of run.approvals) if (entry.state === 'pending' || entry.state === 'approved') entry.state = 'expired'; run.planningComplete = !options.planner; await save(run); });
      return clone(run);
    },
    acceptStep: async (id, stepId) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      await pause(id);
      return mutateActive(id, async () => {
        const run = required(id); const step = run.steps.find((entry) => entry.id === stepId);
        if (!step || step.tool !== 'inspect-image' || step.state !== 'completed' || !step.acceptance || step.acceptance.status === 'passed') throw new Error('AGENT_ACCEPTANCE_NOT_ALLOWED');
        step.acceptance = { status: 'passed', checks: step.acceptance.checks.map((check) => ({ ...check, status: 'passed', method: 'user-acceptance', description: `User accepted (${check.status}): ${check.description}` })) };
        for (const artifact of run.artifacts) if (artifact.sourceStepId === step.id && artifact.acceptance) {
          artifact.acceptance = { status: 'passed', checks: artifact.acceptance.checks.map((check) => ({ ...check, status: 'passed', method: 'user-acceptance', description: `User accepted (${check.status}): ${check.description}` })) };
        }
        for (const blocked of run.steps) if (blocked.state === 'blocked') { blocked.state = 'pending'; blocked.errorCode = undefined; }
        run.acceptance = acceptanceFor(run);
        if (run.state !== 'waiting-approval') { run.state = 'paused'; run.pauseReason = 'AGENT_USER_ACCEPTED'; } await save(run); return clone(run);
      });
    },
    provideInput: async (id, stepId, paramsPatch) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      if (!isAgentParams(paramsPatch)) throw new Error('AGENT_TOOL_PARAMS_INVALID');
      await pause(id);
      const run = required(id);
      await mutateActive(id, async () => {
        const step = run.steps.find((entry) => entry.id === stepId);
        if (!step || !['waiting-input', 'pending'].includes(step.state)) throw new Error('AGENT_STEP_INPUT_NOT_ALLOWED');
        const params = { ...step.params, ...clone(paramsPatch) };
        const tool = tools.get(step.tool);
        if (!isAgentParams(params) || !tool?.validate(params, clone(run))) throw new Error('AGENT_TOOL_PARAMS_INVALID');
        const previous = clone(run);
        step.params = params; step.state = 'pending'; step.errorCode = undefined; run.revision++;
        for (const entry of run.approvals) if (entry.state === 'pending' || entry.state === 'approved') entry.state = 'expired';
        for (const blocked of run.steps) if (blocked.state === 'blocked') { blocked.state = 'pending'; blocked.errorCode = undefined; }
        run.state = 'running'; run.pauseReason = undefined; await saveControl(run, previous);
      });
      schedule(id); return clone(run);
    },
    adjustBudget: async (id, limits) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED'); validateLimits(limits);
      return mutate(id, async () => { const run = required(id); for (const [key, count] of Object.entries(limits) as Array<[keyof AgentBudgetLimits, number]>) { if (count < agentRequestUsage(run.budget)[key]) throw new Error('AGENT_BUDGET_BELOW_USAGE'); } run.budget.limits = { ...run.budget.limits, ...limits }; if (limits.toolExecutions !== undefined) run.budget.enforceToolLimit = true; await save(run); return clone(run); });
    },
    approve: async (id, approvalId, approved = true) => {
      writable(); if (closed) throw new Error('AGENT_RUNTIME_CLOSED');
      await executions.get(id);
      const run = required(id);
      await mutate(id, async () => {
        const approval = run.approvals.find((entry) => entry.id === approvalId);
        if (!approval || approval.state !== 'pending' || run.state !== 'waiting-approval') throw new Error('APPROVAL_NOT_PENDING');
        assertProjectAvailable(run, id);
        const step = approval.stepId === 'planner' ? { id: 'planner', tool: 'planner', params: {} } : run.steps.find((entry) => entry.id === approval.stepId);
        if (!step || approval.fingerprint !== fingerprint(run, step)) { approval.state = 'expired'; await save(run); throw new Error('APPROVAL_EXPIRED'); }
        const previous = clone(run);
        approval.state = approved ? 'approved' : 'rejected'; approval.resolvedAt = now();
        if (!approved) { run.state = 'paused'; run.pauseReason = 'AGENT_APPROVAL_REJECTED'; await saveControl(run, previous); return; }
        if (approval.kind === 'budget') run.budget.limits = { ...run.budget.limits, ...approval.requestedLimits };
        if (approval.kind === 'retry-unknown' && 'state' in step) { step.state = 'pending'; step.unknownRetryAuthorized = true; step.errorCode = undefined; for (const blocked of run.steps) if (blocked.state === 'blocked') { blocked.state = 'pending'; blocked.errorCode = undefined; } }
        run.state = 'running'; run.pauseReason = undefined; await saveControl(run, previous);
      });
      schedule(id); return clone(run);
    },
    flush: async () => { await initialization; while (executions.size || mutations.size || writes.size) await Promise.allSettled([...executions.values(), ...mutations.values(), ...writes.values()]); if (writeErrors.size) throw writeErrors.values().next().value; },
    hasActiveWork: () => executions.size > 0,
    shutdown: async () => { closed = true; await Promise.all([...runs.values()].filter((run) => activeStates.has(run.state)).filter((run) => run.state === 'running').map((run) => pause(run.id))); await runtime.flush(); },
  };
  return runtime;
};
