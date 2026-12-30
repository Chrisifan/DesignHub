import { agentRequestSteps, agentRequestUsage, type AgentRun, type AgentDeliveryReport, type AgentPlan, type AgentPlanItem, type AgentStep } from './run-model';
import { agentDeliveryOutputs, agentImageInput } from './run-delivery';
import { parseRequest } from './request-spec';
import { reservedAgentCost } from './execution-budget';

export const slotFor = (run: AgentRun, step?: AgentStep, assetId?: string) => {
  const assets = agentDeliveryOutputs(run);
  return run.delivery?.slots.find(slot => step?.deliverySlotId ? slot.id === step.deliverySlotId :
    assetId && (assets.get(slot.id)?.assetId === assetId || run.delivery?.mode === 'export' && slot.sourceAssetId === assetId));
};

export const buildPlan = (run: AgentRun): AgentPlan | undefined => {
  const delivery = run.delivery;
  if (!delivery || delivery.messageId !== run.messages?.at(-1)?.id) return undefined;
  const steps = agentRequestSteps(run);
  const outputs = agentDeliveryOutputs(run);
  const exports = steps.filter(step => step.tool === 'export-image' && step.state === 'completed');
  const used = new Set<string>();
  const items = delivery.slots.map((slot,index): AgentPlanItem => {
    const output = outputs.get(slot.id);
    const asset = output?.assetId ?? (delivery.mode === 'export' ? slot.sourceAssetId : undefined);
    const last = [...steps].reverse().find(s=>s.deliverySlotId === slot.id);
    const dependsOn = delivery.series && !delivery.revisionTargetId && index ? [delivery.slots[0]!.id] : [];
    if (slot.deferred) return { id: slot.id, dependsOn, state: 'deferred', exportIds: [] };
    const producer = output?.sourceStepId ? run.steps.find(step => step.id === output.sourceStepId) : undefined;
    const outputIndex = producer?.tool === 'inspect-image' ? -1 : run.steps.findIndex(step => step.id === output?.sourceStepId);
    const review = [...steps].reverse().find(s=>s.tool === 'inspect-image' && s.state === 'completed' && s.params.purpose !== 'reference'
      && run.steps.indexOf(s) > outputIndex
      && (outputIndex < 0 || typeof s.params.sourceStepId !== 'string' || s.params.sourceStepId === output?.sourceStepId)
      && run.artifacts.some(a=>a.sourceStepId===s.id && a.assetId === asset && a.acceptance));
    const reviewStatus = review && run.artifacts.find(a=>a.sourceStepId === review.id && a.assetId===asset)?.acceptance?.status;
    const reviewComplete = reviewStatus === 'passed' || reviewStatus === 'unverified' && !slot.formats;
    const expected = slot.formats ? slot.formats.length ? slot.formats : ['*'] : [];
    const exportIds = expected.flatMap(format=>{
      const saved = exports.find(s=>!used.has(s.id) && asset && agentImageInput(run,s) === asset
        && run.steps.indexOf(s) > outputIndex
        && (outputIndex < 0 || typeof s.params.sourceStepId !== 'string' || s.params.sourceStepId === output?.sourceStepId || run.steps.find(step => step.id === s.params.sourceStepId)?.reusedFrom === output?.sourceStepId)
        && (format === '*' || s.params.format === format) && run.artifacts.some(a=>a.sourceStepId===s.id && a.kind==='export' && a.assetId === asset && a.exportId && a.title));
      if (!saved) return [];
      used.add(saved.id);
      return [run.artifacts.find(a=>a.sourceStepId===saved.id && a.kind==='export')!.exportId!];
    });
    const needsReview = !slot.retainedArtifactId && (slot.visual || slot.transparency !== undefined || slot.visualChecks?.length || slot.requiredText?.length || output?.acceptance?.status === 'failed') && !reviewComplete;
    const state = last?.state === 'running' ? 'running'
      : !asset && delivery.mode !== 'export' ? last?.state === 'failed' || last?.state === 'unknown' || last?.state === 'blocked' ? 'blocked' : 'pending'
      : needsReview && !exportIds.length ? 'review'
      : exportIds.length !== expected.length ? 'export' : 'completed';
    return { id:slot.id, dependsOn, state, artifactId:output?.id, exportIds, errorCode:last?.errorCode };
  });
  const spec = parseRequest(run);
  if (delivery.planned && delivery.mode) {
    spec.intent = delivery.mode;
    spec.count = delivery.expectedImageCount;
  }
  return { version:1, messageId:delivery.messageId, spec, items, completed:items.filter(i=>i.state==='completed').length };
};

export const evaluateDelivery = (run: AgentRun): AgentDeliveryReport => {
  const plan = buildPlan(run);
  const items = plan?.items ?? [];
  return {
    missing:items.filter(i=>['blocked','pending','running'].includes(i.state)).map(i=>i.id),
    unchecked:items.filter(i=>i.state==='review').map(i=>i.id),
    unexported:items.filter(i=>i.state==='export').map(i=>i.id),
    complete:!plan || plan.completed + items.filter(item => item.state === 'deferred').length === run.delivery!.expectedImageCount,
  };
};

export const recordProgress = (run: AgentRun) => {
  const message = run.messages?.at(-1);
  if (!message || run.pendingGuidance) return;
  run.plan = buildPlan(run);
  const { imageCalls, reasoningCalls, searches, extracts } = agentRequestUsage(run.budget);
  const reservedCostMicros = run.executionLimits?.maxCostMicros !== undefined ? reservedAgentCost(run) : undefined;
  run.execution = { messageId:message.id, startedAt:message.createdAt, elapsedMs:Math.max(0,Date.now()-Date.parse(message.createdAt)),
    attempts:agentRequestSteps(run).reduce((n,s)=>n+s.attempt,0),
    interventions:run.approvals.filter(a=>a.createdAt>=message.createdAt).length,
    imageCalls, reasoningCalls, searches, extracts, cost:run.budget.actualCost,
    ...(reservedCostMicros === undefined ? {} : { reservedCostMicros }) };
};
