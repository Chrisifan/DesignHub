import { imageTools } from '../image-tools/target';
import { agentRequestMessage, agentRequestSteps, isAgentDeliverySlot, isAgentIdentifier, type AgentArtifact, type AgentDelivery, type AgentDeliverySlot, type AgentRun, type AgentStep } from './run-model';
import { agentStepImages } from './run-recovery';
import { outputInstructions, parseRequest, requestsImageEdit } from './request-spec';

export const producesAgentImage = (tool: string): boolean => tool === 'generate-image' || tool === 'edit-image' || (imageTools as readonly string[]).includes(tool);

export const maxDeliveryItems = 64;

type AgentDeliveryValidationError = Error & { reason: string; feedback: string };
export const invalidAgentDelivery = (reason: string, feedback: string): AgentDeliveryValidationError =>
  Object.assign(new Error('AGENT_DELIVERY_INVALID'), { reason, feedback });
export const isAgentDeliveryValidationError = (value: unknown): value is AgentDeliveryValidationError =>
  value instanceof Error && value.message === 'AGENT_DELIVERY_INVALID'
  && 'reason' in value && typeof value.reason === 'string' && 'feedback' in value && typeof value.feedback === 'string';

/** Only current user instructions can create a delivery requirement. Search/chat alone never does. */
export const resolveAgentDelivery = (run: AgentRun, firstTool?: string, plan?: { mode: 'create' | 'edit'; count: number }): AgentDelivery | undefined => {
  const message = agentRequestMessage(run);
  if (!message) return undefined;
  const text = message.text;
  const spec = parseRequest(run);
  if (spec.forbidsImages && !spec.exporting) return undefined;
  const reviewAndFix = spec.intent === 'review' && requestsImageEdit(text);
  if (!plan && spec.intent === 'review' && !spec.exporting && !reviewAndFix) return undefined;
  const requested = spec.exporting || reviewAndFix || ['create','edit'].includes(spec.intent)
    && (spec.count !== undefined || /海报|图片|图像|照片|插画|背景|号机|封面|\b(?:image|poster|picture|photo|background|illustration)s?\b/iu.test(text) || Boolean(message.assetIds?.length));
  if (!plan && !requested && !(firstTool && producesAgentImage(firstTool))) return undefined;
  const current = agentRequestSteps(run);
  const generators = current.filter((step) => step.tool === 'generate-image' && step.attempt === 0 && step.state === 'pending');
  const sourceTargets = [...new Set(current.filter((step) => producesAgentImage(step.tool) && step.tool !== 'generate-image' && step.state === 'pending' && step.attempt === 0 && typeof step.params.sourceAssetId === 'string').map((step) => String(step.params.sourceAssetId)))];
  const inspectedTargets = current.filter((step) => step.tool === 'inspect-image' && step.params.purpose !== 'reference').flatMap((step) => Array.isArray(step.params.sourceAssetIds) ? step.params.sourceAssetIds.filter((id): id is string => typeof id === 'string') : typeof step.params.sourceAssetId === 'string' ? [step.params.sourceAssetId] : []);
  const knownTargets = [...new Set([...sourceTargets, ...inspectedTargets])];
  const plannedCount = generators.length + sourceTargets.length;
  const targetIds = message.assetIds?.length ? message.assetIds : knownTargets;
  const mode = plan?.mode ?? (spec.forbidsImages ? 'export' : spec.intent === 'discuss' ? 'edit' : spec.intent);
  const expectedImageCount = plan?.count ?? spec.count ?? (mode === 'export' ? Math.max(1, targetIds.length) : Math.max(run.preferences?.imageCount ?? 1, plannedCount));
  const instructions = outputInstructions(text, Math.min(expectedImageCount, maxDeliveryItems), spec.target);
  const scoped = expectedImageCount > 1 && instructions.scoped && !instructions.ambiguous;
  const list = expectedImageCount > 0 && expectedImageCount <= maxDeliveryItems ? Array.from({length:expectedImageCount}, (_, index) => {
    const output = instructions.outputs[index]!;
    const source = mode === 'create' ? undefined : spec.target && expectedImageCount === 1 ? targetIds[spec.target-1] : targetIds.length === expectedImageCount ? targetIds[index] : targetIds.length === 1 ? targetIds[0] : undefined;
    const sizes = scoped ? parseRequest({ goal: output.brief }) : spec;
    const ratio = sizes.ratios.length === 1 ? sizes.ratios[0] : sizes.ratios[index];
    const size = sizes.sizes.length === 1 ? sizes.sizes[0] : sizes.sizes[index];
    return { id: 'image-' + (index+1), brief: scoped ? output.brief.slice(0, 2000) : text.slice(0, Math.min(1200,Math.floor(4800/expectedImageCount))) + ' (' + (index+1) + '/' + expectedImageCount + ')',
      ...(source ? {sourceAssetId:source} : {}),
      ...(mode === 'create' && message.assetIds?.length ? {referenceAssetIds:message.assetIds.slice(0,8)} : {}),
      ...(ratio ? {ratio} : {}), ...(size ? {size} : {}),
      ...(output.requiredText.length ? {requiredText:output.requiredText} : {}), ...(scoped ? {scoped:true} : {}),
      ...(output.visualChecks.length ? {visualChecks:output.visualChecks} : {}),
      ...(sizes.visual ? {visual:true} : {}), ...(spec.exporting ? {formats:spec.formats} : {}),
    };
  }) : [];
  return {mode, messageId:message.id, expectedImageCount, slots:list, ...(spec.series ? { series:true } : {}), ...(instructions.ambiguous ? { textMappingUnclear: true } : {})};
};

export const agentDeliveryLocked = (run: AgentRun): boolean => Boolean(run.delivery?.planned || run.delivery?.revisionTargetId
  || run.delivery?.slots.some(slot => slot.retainedArtifactId))
  || agentRequestSteps(run).some(step => producesAgentImage(step.tool) && step.attempt > 0);

export const failedIndependentCutoutSlots = (run: AgentRun): Set<string> => {
  const delivery = run.delivery;
  if (!delivery?.planned || delivery.series || delivery.revisionTargetId || delivery.slots.length < 2) return new Set();
  return new Set(agentRequestSteps(run).flatMap(step => step.deliverySlotId && step.tool === 'remove-background' && step.state === 'failed'
    && (step.errorCode === 'GENERATED_IMAGE_URL_NOT_IMAGE' || step.errorCode === 'TRANSPARENCY_REQUIRED') ? [step.deliverySlotId] : []));
};

/** The planner resolves meaning. Local checks enforce scope and executable output bindings. */
export const resolveAgentDeliveryPlan = (run: AgentRun, params: Record<string, unknown>, availableAssets: ReadonlySet<string>, canvasTarget?: string): AgentDelivery => {
  if (agentDeliveryLocked(run)) throw invalidAgentDelivery('delivery-locked', 'Continue the saved plan and use an existing deliverySlotId.');
  if (parseRequest(run).forbidsImages) throw invalidAgentDelivery('delivery-forbidden', 'The user has restricted image operations. Continue with the requested non-image action.');
  const { mode, slots } = params;
  if ((mode !== 'edit' && mode !== 'create') || !Array.isArray(slots) || slots.length < 1 || slots.length > maxDeliveryItems) {
    throw invalidAgentDelivery('delivery-shape', 'Provide a create or edit plan with 1 to 64 output slots.');
  }
  const allowedFields = ['id', 'brief', 'sourceAssetId', 'referenceAssetIds', 'ratio', 'size', 'requiredText', 'visualChecks', 'transparency'];
  const proposed: AgentDeliverySlot[] = slots.map(value => {
    if (!isAgentDeliverySlot(value) || !value.brief.trim() || Object.keys(value).some(key => !allowedFields.includes(key))) {
      throw invalidAgentDelivery('delivery-shape', 'Use the output slot schema with a unique ID and a nonempty brief.');
    }
    if (value.sourceAssetId && !availableAssets.has(value.sourceAssetId) || value.referenceAssetIds?.some(id => !availableAssets.has(id))) {
      throw invalidAgentDelivery('delivery-assets', 'Use source and reference image IDs that exist in this project.');
    }
    if (mode === 'edit' && !value.sourceAssetId || mode === 'create' && value.sourceAssetId || canvasTarget && value.sourceAssetId !== canvasTarget) {
      throw invalidAgentDelivery('delivery-source', 'Bind each edit to its intended source asset and preserve an explicitly selected canvas target. Use referenceAssetIds for image inputs to a new creation.');
    }
    if (value.referenceAssetIds?.includes(value.sourceAssetId ?? '')) {
      throw invalidAgentDelivery('delivery-references', 'List the base image only as sourceAssetId.');
    }
    return value;
  });
  if (new Set(proposed.map(slot => slot.id)).size !== proposed.length) throw invalidAgentDelivery('delivery-shape', 'Use a unique ID for each output slot.');
  const defaults = resolveAgentDelivery(run, undefined, { mode, count: proposed.length });
  if (!defaults) throw invalidAgentDelivery('delivery-scope', 'Save the plan for the current image request.');
  return { ...defaults, planned: true, slots: proposed.map((slot, index) => {
    const fixed = defaults.slots[index]!;
    return {
      ...slot,
      brief: fixed.scoped ? fixed.brief : slot.brief,
      scoped: fixed.scoped,
      ratio: fixed.ratio ?? (fixed.size || slot.size ? undefined : slot.ratio),
      size: fixed.size ?? (fixed.ratio ? undefined : slot.size),
      requiredText: fixed.requiredText ?? slot.requiredText,
      visualChecks: [...new Set([...(fixed.visualChecks ?? []), ...(slot.visualChecks ?? [])])].slice(0, 6),
      visual: fixed.visual,
      formats: fixed.formats,
    };
  }) };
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
  const revision = outputInstructions(text, 1, spec.target).outputs[0]!;
  return {
    ...previous, mode: 'edit', revisionTargetId: target.id, messageId: message.id, completionAttempts: undefined,
    slots: previous.slots.map(slot => {
      if (slot.id !== target.id) {
        const sibling = outputs.get(slot.id);
        return { ...slot, retainedArtifactId: sibling?.id, deferred: !sibling, formats: undefined };
      }
      return {
        ...slot, deferred: undefined, retainedArtifactId: undefined, sourceAssetId: source.assetId,
        brief: text.slice(0, 2000), scoped: true,
        ratio: spec.ratios.at(-1) ?? (spec.sizes.length ? undefined : slot.ratio),
        size: spec.sizes.at(-1) ?? (spec.ratios.length ? undefined : slot.size),
        requiredText: revision.requiredText.length ? revision.requiredText : slot.requiredText,
        visualChecks: revision.visualChecks.length ? revision.visualChecks : slot.visualChecks,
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
  const failedCutouts = failedIndependentCutoutSlots(run);
  const missing = delivery.slots.find((slot) => !slot.deferred && !outputs.has(slot.id) && !failedCutouts.has(slot.id))?.id;
  const branching = inherited && producer && outputs.has(inherited) && outputs.get(inherited)?.sourceStepId !== agentStepImages(run, producer.id)[0]?.sourceStepId && !step.correctionOf;
  const slotId = step.deliverySlotId ?? (branching && missing ? missing : inherited) ?? missing;
  const selectedSlot = delivery.slots.find(slot => slot.id === slotId);
  if (slotId && failedCutouts.has(slotId)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  if (selectedSlot?.retainedArtifactId || selectedSlot?.deferred ||
    delivery.revisionTargetId && (slotId !== delivery.revisionTargetId || step.tool === 'generate-image')) {
    throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  }
  if (!slotId || outputs.has(slotId) && step.tool === 'generate-image') throw new Error('AGENT_DELIVERY_SLOT_OCCUPIED');
  if (delivery.planned && selectedSlot) {
    const output = outputs.get(slotId);
    if (selectedSlot.sourceAssetId && !input) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
    if (output && output.assetId !== input) throw new Error('AGENT_DELIVERY_SLOT_OCCUPIED');
    const references = selectedSlot.referenceAssetIds?.filter(id => id !== input) ?? [];
    if (!output && step.params.referenceAssetIds !== undefined && JSON.stringify(step.params.referenceAssetIds) !== JSON.stringify(references)) {
      throw new Error('AGENT_DELIVERY_SLOT_INVALID');
    }
  }
  const primary = delivery.slots[0];
  if (delivery.series && !delivery.revisionTargetId && primary && slotId !== primary.id && !outputs.has(primary.id) &&
    !agentRequestSteps(run).some(entry => entry.deliverySlotId === primary.id && entry.state === 'failed')) {
    throw new Error('AGENT_DELIVERY_DEPENDENCY_PENDING');
  }
  const requiredSource = selectedSlot?.sourceAssetId;
  const inheritedSource = delivery.slots.find((slot) => slot.id === inherited)?.sourceAssetId;
  if (input && requiredSource && input !== requiredSource && inheritedSource !== requiredSource) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  if (step.deliverySlotId && inherited && step.deliverySlotId !== inherited && (!missing || step.correctionOf)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  step.deliverySlotId = slotId;
};

/** A model can map requested edit targets to files before dispatch. */
export const resolvePlannedAgentDelivery = (run: AgentRun, value: unknown): AgentDelivery => {
  const invalidShape = () => invalidAgentDelivery('delivery-shape', 'Provide a valid _meta.delivery with one unique slot ID and nonempty brief per output, or omit it to use the default plan.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidShape();
  const spec = value as Record<string, unknown>;
  const message = agentRequestMessage(run);
  if (!message || !Number.isSafeInteger(spec.expectedImageCount) || Number(spec.expectedImageCount) < 1 || Number(spec.expectedImageCount) > maxDeliveryItems || !Array.isArray(spec.slots) || spec.slots.length !== spec.expectedImageCount) throw invalidShape();
  const requested = parseRequest(run).count;
  if (requested !== undefined && requested !== spec.expectedImageCount) {
    throw invalidAgentDelivery('delivery-count', `expectedImageCount must match the user’s requested count of ${requested}. Use that many slots or omit _meta.delivery to use the default plan.`);
  }
  const defaults = resolveAgentDelivery(run, 'edit-image');
  const attachments = new Set(run.messages?.flatMap(entry => entry.assetIds ?? []));
  const slots = spec.slots.map((value: unknown, index: number) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidShape();
    const slot = value as Record<string, unknown>;
    if (!isAgentIdentifier(slot.id) || typeof slot.brief !== 'string' || !slot.brief.trim() || slot.brief.length > 2000 || slot.sourceAssetId !== undefined && !isAgentIdentifier(slot.sourceAssetId)) throw invalidShape();
    const fixed = defaults?.slots[index];
    if (fixed?.sourceAssetId && slot.sourceAssetId && fixed.sourceAssetId !== slot.sourceAssetId) {
      throw invalidAgentDelivery('delivery-source', 'Use the sourceAssetId already assigned to this output by the user.');
    }
    const references = slot.referenceAssetIds;
    if (references !== undefined && (!Array.isArray(references) || references.length > 8 || !references.every(id => typeof id === 'string' && attachments.has(id)))) {
      throw invalidAgentDelivery('delivery-references', 'Use up to eight attachment IDs from this conversation in each slot’s referenceAssetIds. Omit that field when a slot has no specific attached reference.');
    }
    const checks = slot.visualChecks;
    if (checks !== undefined && (!Array.isArray(checks) || checks.length > 6 || !checks.every(check => typeof check === 'string' && check.trim() && check.length <= 500))) {
      throw invalidAgentDelivery('delivery-visual-checks', 'Use up to six short verbatim excerpts from the latest user message for this output’s visualChecks. Put inherited or paraphrased guidance in the operation prompt.');
    }
    const groundedChecks = (Array.isArray(checks) ? checks as string[] : [])
      .filter(check => message.text.includes(check) && (!fixed?.scoped || fixed.brief.includes(check)));
    const visualChecks = [...new Set([...(fixed?.visualChecks ?? []), ...groundedChecks])].slice(0, 6);
    return { ...fixed, id: slot.id, brief: fixed?.scoped ? fixed.brief : slot.brief,
      ...(visualChecks.length ? { visualChecks } : {}),
      ...(Array.isArray(references) ? { referenceAssetIds: [...new Set(references as string[])] } : {}),
      ...(typeof slot.sourceAssetId === 'string' ? { sourceAssetId: slot.sourceAssetId } : {}) };
  });
  if (new Set(slots.map((slot) => slot.id)).size !== slots.length) throw invalidShape();
  if (requested === undefined && slots.length > (defaults?.expectedImageCount ?? 1)) {
    const distinctSources = new Set(slots.map(slot => slot.sourceAssetId));
    const explicitlySeparateTargets = /分别|各自|每(?:张|幅)|(?:全部|都)(?:要|得)?(?:修改|调整|编辑)|\b(?:each|separately)\b/iu.test(message.text)
      || new Set(message.text.match(/\d+\s*号机/gu)).size >= slots.length;
    const followUp = (run.messages?.length ?? 0) > 1
      && /(?:其他|其它)(?:的|几|各|那些|所有|\d)|其余|剩下|剩余|\b(?:the (?:other|remaining)|(?:other|remaining) (?:images|designs|versions|variants))\b/iu.test(message.text)
      && /搭配|组合|配上|补做|补上|修改|调整|编辑|替换|\b(?:pair|combine|apply|edit|update|make|create)\b/iu.test(message.text);
    const referenceUses = new Map<string, number>();
    if (followUp) for (const slot of slots) for (const id of slot.referenceAssetIds ?? []) referenceUses.set(id, (referenceUses.get(id) ?? 0) + 1);
    const separateSources = distinctSources.size === slots.length;
    const separateReferences = followUp && slots.every(slot => slot.referenceAssetIds?.some(id => id !== slot.sourceAssetId && referenceUses.get(id) === 1));
    if (!['edit', 'review'].includes(defaults?.mode ?? '') || distinctSources.has(undefined) ||
      !(separateSources && (explicitlySeparateTargets || followUp) || separateReferences)) {
      throw invalidAgentDelivery('delivery-targets', 'Map each requested output to its own sourceAssetId or, for a follow-up asking for remaining combinations, to a distinct reference attachment. Otherwise keep the current output count or ask which outputs are wanted.');
    }
  }
  if (defaults?.expectedImageCount === 1 && slots.length === 1) slots[0]!.brief = defaults.slots[0]!.brief;
  return { ...defaults, messageId: message.id, mode: defaults?.mode ?? 'create', expectedImageCount: Number(spec.expectedImageCount), slots };
};
