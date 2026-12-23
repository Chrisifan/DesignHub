import { imageTools } from '../image-tools/target';
import { agentRequestSteps, type AgentArtifact, type AgentDelivery, type AgentRun, type AgentStep } from './run-model';
import { agentStepImages } from './run-recovery';
import { parseRequest, requestsImageEdit } from './request-spec';

export const producesAgentImage = (tool: string): boolean => tool === 'generate-image' || tool === 'edit-image' || (imageTools as readonly string[]).includes(tool);

export const maxDeliveryItems = 64;

/** Only current user instructions can create a delivery requirement. Search/chat alone never does. */
export const resolveAgentDelivery = (run: AgentRun, firstTool?: string): AgentDelivery | undefined => {
  const message = run.messages?.at(-1);
  if (!message) return undefined;
  const text = message.text;
  const spec = parseRequest(run);
  if (spec.forbidsImages && !spec.exporting) return undefined;
  const reviewAndFix = spec.intent === 'review' && requestsImageEdit(text);
  if (spec.intent === 'review' && !spec.exporting && !reviewAndFix) return undefined;
  const requested = spec.exporting || reviewAndFix || ['create','edit'].includes(spec.intent)
    && (spec.count !== undefined || /海报|图片|图像|照片|插画|背景|号机|封面|\b(?:image|poster|picture|photo|background|illustration)s?\b/iu.test(text) || Boolean(message.assetIds?.length));
  if (!requested && !(firstTool && producesAgentImage(firstTool))) return undefined;
  const current = agentRequestSteps(run);
  const generators = current.filter((step) => step.tool === 'generate-image' && step.attempt === 0 && step.state === 'pending');
  const sourceTargets = [...new Set(current.filter((step) => producesAgentImage(step.tool) && step.tool !== 'generate-image' && step.state === 'pending' && step.attempt === 0 && typeof step.params.sourceAssetId === 'string').map((step) => String(step.params.sourceAssetId)))];
  const inspectedTargets = current.filter((step) => step.tool === 'inspect-image' && step.params.purpose !== 'reference').flatMap((step) => Array.isArray(step.params.sourceAssetIds) ? step.params.sourceAssetIds.filter((id): id is string => typeof id === 'string') : typeof step.params.sourceAssetId === 'string' ? [step.params.sourceAssetId] : []);
  const knownTargets = [...new Set([...sourceTargets, ...inspectedTargets])];
  const plannedCount = generators.length + sourceTargets.length;
  const targetIds = message.assetIds?.length ? message.assetIds : knownTargets;
  const mode = spec.forbidsImages ? 'export' : spec.intent === 'discuss' ? 'edit' : spec.intent;
  const expectedImageCount = spec.count ?? (mode === 'export' ? Math.max(1, targetIds.length) : Math.max(run.preferences?.imageCount ?? 1, plannedCount));
  const list = expectedImageCount > 0 && expectedImageCount <= maxDeliveryItems ? Array.from({length:expectedImageCount}, (_, index) => {
    const source = mode === 'create' ? undefined : spec.target ? targetIds[spec.target-1] : targetIds.length === expectedImageCount ? targetIds[index] : targetIds.length === 1 ? targetIds[0] : undefined;
    const ratio = spec.ratios.length === 1 ? spec.ratios[0] : spec.ratios[index];
    const size = spec.sizes.length === 1 ? spec.sizes[0] : spec.sizes[index];
    return { id: 'image-' + (index+1), brief: text.slice(0, Math.min(1200,Math.floor(4800/expectedImageCount))) + ' (' + (index+1) + '/' + expectedImageCount + ')',
      ...(source ? {sourceAssetId:source} : {}),
      ...(mode === 'create' && message.assetIds?.length ? {referenceAssetIds:message.assetIds.slice(0,8)} : {}),
      ...(ratio ? {ratio} : {}), ...(size ? {size} : {}),
      ...(spec.requiredText.length ? {requiredText:spec.requiredText} : {}),
      ...(spec.visual ? {visual:true} : {}), ...(spec.exporting ? {formats:spec.formats} : {}),
    };
  }) : [];
  return {mode, messageId:message.id, expectedImageCount, slots:list, ...(spec.series ? { series:true } : {})};
};

export const agentImageInput = (run: AgentRun, step: Pick<AgentStep, 'params'>): string | undefined => {
  if (typeof step.params.sourceAssetId === 'string') return step.params.sourceAssetId;
  if (typeof step.params.sourceArtifactId === 'string') return run.artifacts.find((artifact) => artifact.id === step.params.sourceArtifactId)?.assetId;
  if (typeof step.params.sourceStepId === 'string') return agentStepImages(run, step.params.sourceStepId)[0]?.assetId;
  return undefined;
};

export const agentDeliveryOutputs = (run: AgentRun): Map<string, AgentArtifact> => {
  const outputs = new Map<string, AgentArtifact>();
  for (const slot of run.delivery?.slots ?? []) {
    if (!slot.retainedArtifactId) continue;
    const retained = run.artifacts.find(artifact => artifact.id === slot.retainedArtifactId && artifact.kind === 'image');
    if (retained) outputs.set(slot.id, retained);
  }
  if (run.delivery?.mode === 'review') {
    for (const slot of run.delivery.slots) {
      const accepted = [...run.artifacts].reverse().find((artifact) => artifact.kind === 'image' && artifact.assetId === slot.sourceAssetId && artifact.acceptance?.status === 'passed' && agentRequestSteps(run).some((step) => step.id === artifact.sourceStepId && step.tool === 'inspect-image' && step.params.purpose !== 'reference' && step.state === 'completed'));
      if (accepted) outputs.set(slot.id, accepted);
    }
  }
  for (const step of agentRequestSteps(run)) {
    if (step.state !== 'completed' || step.reusedFrom || !step.deliverySlotId || !producesAgentImage(step.tool)) continue;
    const artifact = agentStepImages(run, step.id)[0];
    if (artifact?.assetId) outputs.set(step.deliverySlotId, artifact);
  }
  return outputs;
};

export const agentMissingDeliverySlots = (run: AgentRun): string[] => {
  if (!run.delivery || run.delivery.messageId !== run.messages?.at(-1)?.id) return [];
  if (run.delivery.mode === 'export') return [];
  const outputs = agentDeliveryOutputs(run);
  return run.delivery.slots.filter((slot) => !slot.deferred && !outputs.has(slot.id)).map((slot) => slot.id);
};

export const reviseAgentDelivery = (run: AgentRun): AgentDelivery | 'ambiguous' | undefined => {
  const previous = run.delivery;
  const message = run.messages?.at(-1);
  if (!previous || previous.slots.length < 2 || !message || previous.messageId === message.id) return undefined;
  const priorMessage = run.messages?.at(-2);
  const selectorOnly = /^(?:[1-9]\d?\s*[:：比]\s*[1-9]\d?|第[0-9一二两三四五六七八九十]+[张幅版])[。.!！]?$/u.test(message.text.trim());
  const text = selectorOnly && priorMessage && priorMessage.id !== previous.messageId
    ? priorMessage.text + ' ' + message.text : message.text;
  const spec = parseRequest({ ...run, messages: [{ ...message, text }] });
  if ((/^(?:继续|continue)[。.!！]?$/iu.test(text.trim()) ||
    /^(?:继续(?:完成|生成|制作)?剩余|(?:continue|finish) (?:with )?the remaining)/iu.test(text.trim())) &&
    previous.slots.some(slot => slot.deferred)) {
    const outputs = previousDeliveryOutputs(run, previous);
    return {
      ...previous, messageId: message.id, mode: 'create', revisionTargetId: undefined, completionAttempts: undefined,
      slots: previous.slots.map(slot => ({
        ...slot, deferred: undefined,
        retainedArtifactId: outputs.get(slot.id)?.id, sourceAssetId: undefined,
        formats: !outputs.has(slot.id) && spec.exporting ? spec.formats : undefined,
      })),
    };
  }
  if (!['edit', 'review'].includes(spec.intent) || !/(?:只|仅|单独|\bonly\b|\bjust\b)/iu.test(text)) return undefined;
  const orientation = /竖版|竖图|\bportrait\b/iu.test(text) ? 'portrait'
    : /横版|横图|\blandscape\b/iu.test(text) ? 'landscape' : undefined;
  if (!spec.target && !spec.ratios.length && !orientation) return undefined;
  const candidates = previous.slots.filter((slot, index) => {
    if (spec.target !== undefined) return index === spec.target - 1;
    if (spec.ratios.length) return slot.ratio === spec.ratios[0];
    const ratio = slot.ratio?.split(':').map(Number);
    const width = slot.size?.width ?? ratio?.[0];
    const height = slot.size?.height ?? ratio?.[1];
    if (!width || !height) return false;
    return orientation === 'portrait' ? width < height : orientation === 'landscape' && width > height;
  });
  if (candidates.length !== 1) return 'ambiguous';
  const outputs = previousDeliveryOutputs(run, previous);
  const target = candidates[0]!;
  const source = outputs.get(target.id);
  if (!source?.assetId) return 'ambiguous';
  return {
    ...previous, mode: 'edit', revisionTargetId: target.id, messageId: message.id, completionAttempts: undefined,
    slots: previous.slots.map(slot => {
      if (slot.id !== target.id) {
        const sibling = outputs.get(slot.id);
        return { ...slot, retainedArtifactId: sibling?.id, deferred: !sibling, formats: undefined };
      }
      return {
        ...slot, deferred: undefined, retainedArtifactId: undefined, sourceAssetId: source.assetId,
        brief: [text, 'Original requirements: ' + slot.brief].join('\n').slice(0, 2000),
        requiredText: spec.requiredText.length ? spec.requiredText : slot.requiredText,
        formats: spec.exporting ? spec.formats : undefined,
      };
    }),
  };
};

const previousDeliveryOutputs = (run: AgentRun, delivery: AgentDelivery) => {
  const messages = run.messages!;
  const index = messages.findIndex(entry => entry.id === delivery.messageId);
  return index < 0 ? new Map<string, AgentArtifact>() : agentDeliveryOutputs({ ...run, messages: messages.slice(0, index + 1) });
};

/** Corrections and subsequent edits replace their input's slot; inspections never add outputs. */
export const bindAgentDeliverySlot = (run: AgentRun, step: AgentStep): void => {
  const delivery = run.delivery;
  if (!delivery || !producesAgentImage(step.tool)) return;
  const input = agentImageInput(run, step);
  const outputs = agentDeliveryOutputs(run);
  const producer = typeof step.params.sourceStepId === 'string' ? run.steps.find((entry) => entry.id === step.params.sourceStepId)
    : typeof step.params.sourceArtifactId === 'string' ? run.steps.find((entry) => entry.id === run.artifacts.find((artifact) => artifact.id === step.params.sourceArtifactId)?.sourceStepId) : undefined;
  const ownProducer = producer && agentRequestSteps(run).includes(producer) ? producer : undefined;
  const inherited = ownProducer?.deliverySlotId ?? (input ? [...outputs].find(([, artifact]) => artifact.assetId === input)?.[0]
    ?? delivery.slots.find((slot) => slot.sourceAssetId === input)?.id : undefined);
  if (step.deliverySlotId && !delivery.slots.some((slot) => slot.id === step.deliverySlotId)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  const missing = delivery.slots.find((slot) => !slot.deferred && !outputs.has(slot.id))?.id;
  const branching = inherited && producer && outputs.has(inherited) && outputs.get(inherited)?.sourceStepId !== agentStepImages(run, producer.id)[0]?.sourceStepId && !step.correctionOf;
  const slotId = step.deliverySlotId ?? (branching && missing ? missing : inherited) ?? missing;
  const selectedSlot = delivery.slots.find(slot => slot.id === slotId);
  if (selectedSlot?.retainedArtifactId || selectedSlot?.deferred ||
    delivery.revisionTargetId && (slotId !== delivery.revisionTargetId || step.tool === 'generate-image')) {
    throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  }
  if (!slotId || outputs.has(slotId) && step.tool === 'generate-image') throw new Error('AGENT_DELIVERY_SLOT_OCCUPIED');
  const primary = delivery.slots[0];
  if (delivery.series && !delivery.revisionTargetId && primary && slotId !== primary.id && !outputs.has(primary.id) &&
    !agentRequestSteps(run).some(entry => entry.deliverySlotId === primary.id && entry.state === 'failed')) {
    throw new Error('AGENT_DELIVERY_DEPENDENCY_PENDING');
  }
  const requiredSource = delivery.slots.find((slot) => slot.id === slotId)?.sourceAssetId;
  const inheritedSource = delivery.slots.find((slot) => slot.id === inherited)?.sourceAssetId;
  if (input && requiredSource && input !== requiredSource && inheritedSource !== requiredSource) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  if (step.deliverySlotId && inherited && step.deliverySlotId !== inherited && (!missing || step.correctionOf)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  step.deliverySlotId = slotId;
};

/** A model can map explicitly separate edit targets to files before dispatch. */
export const resolvePlannedAgentDelivery = (run: AgentRun, value: unknown): AgentDelivery => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_DELIVERY_INVALID');
  const spec = value as Record<string, unknown>;
  const message = run.messages?.at(-1);
  if (!message || !Number.isSafeInteger(spec.expectedImageCount) || Number(spec.expectedImageCount) < 1 || Number(spec.expectedImageCount) > maxDeliveryItems || !Array.isArray(spec.slots) || spec.slots.length !== spec.expectedImageCount) throw new Error('AGENT_DELIVERY_INVALID');
  const requested = parseRequest(run).count;
  if (requested !== undefined && requested !== spec.expectedImageCount) throw new Error('AGENT_DELIVERY_INVALID');
  const defaults = resolveAgentDelivery(run, 'edit-image');
  const slots = spec.slots.map((value: unknown, index: number) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_DELIVERY_INVALID');
    const slot = value as Record<string, unknown>;
    if (typeof slot.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u.test(slot.id) || typeof slot.brief !== 'string' || !slot.brief.trim() || slot.brief.length > 2000 || slot.sourceAssetId !== undefined && (typeof slot.sourceAssetId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u.test(slot.sourceAssetId))) throw new Error('AGENT_DELIVERY_INVALID');
    const fixed = defaults?.slots[index];
    if (fixed?.sourceAssetId && slot.sourceAssetId && fixed.sourceAssetId !== slot.sourceAssetId) throw new Error('AGENT_DELIVERY_INVALID');
    return { ...fixed, id: slot.id, brief: slot.brief, ...(typeof slot.sourceAssetId === 'string' ? { sourceAssetId: slot.sourceAssetId } : {}) };
  });
  if (new Set(slots.map((slot) => slot.id)).size !== slots.length) throw new Error('AGENT_DELIVERY_INVALID');
  if (requested === undefined && slots.length > (defaults?.expectedImageCount ?? 1)) {
    const distinctSources = new Set(slots.map(slot => slot.sourceAssetId));
    const explicitlySeparateTargets = /分别|各自|每(?:张|幅)|(?:全部|都)(?:要|得)?(?:修改|调整|编辑)|\b(?:each|separately)\b/iu.test(message.text)
      || new Set(message.text.match(/\d+\s*号机/gu)).size >= slots.length;
    if (!['edit', 'review'].includes(defaults?.mode ?? '') || !explicitlySeparateTargets
      || distinctSources.has(undefined) || distinctSources.size !== slots.length) throw new Error('AGENT_DELIVERY_INVALID');
  }
  if (defaults?.expectedImageCount === 1 && slots.length === 1) slots[0]!.brief = defaults.slots[0]!.brief;
  return { ...defaults, messageId: message.id, mode: defaults?.mode ?? 'create', expectedImageCount: Number(spec.expectedImageCount), slots };
};
