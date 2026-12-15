import { imageTools } from '../image-tools/target';
import { agentRequestSteps, type AgentArtifact, type AgentDelivery, type AgentRun, type AgentStep } from './run-model';
import { agentStepImages } from './run-recovery';

export const producesAgentImage = (tool: string): boolean => tool === 'generate-image' || tool === 'edit-image' || (imageTools as readonly string[]).includes(tool);
const chineseNumber = (text: string): number => {
  if (/^\d+$/u.test(text)) return Number(text);
  const digits: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  if (text === '十') return 10;
  if (text.includes('十')) { const [tens, units] = text.split('十'); return (tens ? digits[tens] ?? 0 : 1) * 10 + (units ? digits[units] ?? 0 : 0); }
  return digits[text] ?? 0;
};
const explicitCount = (text: string): number | undefined => {
  if (/\bboth\s+(?:images|pictures|posters)\b/iu.test(text)) return 2;
  const chinese = /([0-9]{1,3}|[一二两三四五六七八九十]+)\s*(?:张|幅|份(?:独立)?文件)/u.exec(text);
  if (chinese) return chineseNumber(chinese[1]!);
  const english = /\b([0-9]{1,3}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:(?:independent|separate|product|different|portrait|landscape)\s+)*(?:images?|posters?|pictures?|files?|illustrations?|sizes|versions|variants)\b/iu.exec(text);
  const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
  return english ? /^\d+$/u.test(english[1]!) ? Number(english[1]) : words.indexOf(english[1]!.toLowerCase()) : undefined;
};

/** Only current user instructions can create a delivery requirement. Search/chat alone never does. */
export const resolveAgentDelivery = (run: AgentRun, firstTool?: string): AgentDelivery | undefined => {
  const message = run.messages?.at(-1);
  if (!message) return undefined;
  const text = message.text;
  const explicit = explicitCount(text);
  const negated = /(?:不要|无需|不用|别)(?:再)?(?:生成|生图|画|制作)|\b(?:do not|don't)\s+(?:generate|draw|create)\b/iu.test(text);
  const requested = !negated && /生成|生图|绘制|画(?:一|张|[二三四五六七八九十0-9])|制作|重绘|修改|编辑|调整|修正|修复|纠正|换.*背景|移除.*背景|\b(?:generate|draw|create|make|edit|fix|correct|repair|resize|replace|remove|upscale)\b/iu.test(text)
    && (explicit !== undefined || /海报|图片|图像|照片|插画|背景|号机|\b(?:image|poster|picture|photo|background|illustration)s?\b/iu.test(text) || Boolean(message.assetIds?.length));
  if (!requested && !(firstTool && producesAgentImage(firstTool))) return undefined;
  const current = agentRequestSteps(run);
  const generators = current.filter((step) => step.tool === 'generate-image' && step.attempt === 0 && step.state === 'pending');
  const sourceTargets = [...new Set(current.filter((step) => producesAgentImage(step.tool) && step.tool !== 'generate-image' && step.state === 'pending' && step.attempt === 0 && typeof step.params.sourceAssetId === 'string').map((step) => String(step.params.sourceAssetId)))];
  const inspectedTargets = current.filter((step) => step.tool === 'inspect-image' && step.params.purpose !== 'reference').flatMap((step) => Array.isArray(step.params.sourceAssetIds) ? step.params.sourceAssetIds.filter((id): id is string => typeof id === 'string') : typeof step.params.sourceAssetId === 'string' ? [step.params.sourceAssetId] : []);
  const knownTargets = [...new Set([...sourceTargets, ...inspectedTargets])];
  const plannedCount = generators.length + sourceTargets.length;
  const expectedImageCount = explicit ?? Math.max(run.preferences?.imageCount ?? 1, plannedCount);
  const attachments = message.assetIds?.length ? message.assetIds : knownTargets;

  const mode = /生成|生图|绘制|制作|\b(?:generate|draw|create|make)\b/iu.test(text) ? 'create' : /检查|核对|验收|\b(?:check|review|inspect)\b/iu.test(text) ? 'review' : 'edit';
  return {
    mode, messageId: message.id, expectedImageCount,
    slots: expectedImageCount > 0 && expectedImageCount <= 8 ? Array.from({ length: expectedImageCount }, (_, index) => ({
      id: `image-${index + 1}`, brief: `${text.slice(0, 1200)} (${index + 1}/${expectedImageCount})`,
      ...(attachments.length === expectedImageCount ? { sourceAssetId: attachments[index]! } : attachments.length === 1 ? { sourceAssetId: attachments[0]! } : {}),
    })) : [],
  };
};

export const agentImageInput = (run: AgentRun, step: Pick<AgentStep, 'params'>): string | undefined => {
  if (typeof step.params.sourceAssetId === 'string') return step.params.sourceAssetId;
  if (typeof step.params.sourceArtifactId === 'string') return run.artifacts.find((artifact) => artifact.id === step.params.sourceArtifactId)?.assetId;
  if (typeof step.params.sourceStepId === 'string') return agentStepImages(run, step.params.sourceStepId)[0]?.assetId;
  return undefined;
};

export const agentDeliveryOutputs = (run: AgentRun): Map<string, AgentArtifact> => {
  const outputs = new Map<string, AgentArtifact>();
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
  const outputs = agentDeliveryOutputs(run);
  return run.delivery.slots.filter((slot) => !outputs.has(slot.id)).map((slot) => slot.id);
};

/** Corrections and subsequent edits replace their input's slot; inspections never add outputs. */
export const bindAgentDeliverySlot = (run: AgentRun, step: AgentStep): void => {
  const delivery = run.delivery;
  if (!delivery || !producesAgentImage(step.tool)) return;
  const input = agentImageInput(run, step);
  const outputs = agentDeliveryOutputs(run);
  const producer = typeof step.params.sourceStepId === 'string' ? run.steps.find((entry) => entry.id === step.params.sourceStepId)
    : typeof step.params.sourceArtifactId === 'string' ? run.steps.find((entry) => entry.id === run.artifacts.find((artifact) => artifact.id === step.params.sourceArtifactId)?.sourceStepId) : undefined;
  const inherited = producer?.deliverySlotId ?? (input ? [...outputs].find(([, artifact]) => artifact.assetId === input)?.[0]
    ?? delivery.slots.find((slot) => slot.sourceAssetId === input)?.id : undefined);
  if (step.deliverySlotId && !delivery.slots.some((slot) => slot.id === step.deliverySlotId)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  const missing = delivery.slots.find((slot) => !outputs.has(slot.id))?.id;
  const branching = inherited && producer && outputs.has(inherited) && outputs.get(inherited)?.sourceStepId !== agentStepImages(run, producer.id)[0]?.sourceStepId && !step.correctionOf;
  const slotId = step.deliverySlotId ?? (branching && missing ? missing : inherited) ?? missing;
  if (!slotId || outputs.has(slotId) && step.tool === 'generate-image') throw new Error('AGENT_DELIVERY_SLOT_OCCUPIED');
  const requiredSource = delivery.slots.find((slot) => slot.id === slotId)?.sourceAssetId;
  const inheritedSource = delivery.slots.find((slot) => slot.id === inherited)?.sourceAssetId;
  if (input && requiredSource && input !== requiredSource && inheritedSource !== requiredSource) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  if (step.deliverySlotId && inherited && step.deliverySlotId !== inherited && (!missing || step.correctionOf)) throw new Error('AGENT_DELIVERY_SLOT_INVALID');
  step.deliverySlotId = slotId;
};

/** A model may clarify separate targets before dispatch; explicit user file quantities stay authoritative. */
export const resolvePlannedAgentDelivery = (run: AgentRun, value: unknown): AgentDelivery => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_DELIVERY_INVALID');
  const spec = value as Record<string, unknown>;
  const message = run.messages?.at(-1);
  if (!message || !Number.isSafeInteger(spec.expectedImageCount) || Number(spec.expectedImageCount) < 1 || Number(spec.expectedImageCount) > 8 || !Array.isArray(spec.slots) || spec.slots.length !== spec.expectedImageCount) throw new Error('AGENT_DELIVERY_INVALID');
  const requested = explicitCount(message.text);
  if (requested !== undefined && requested !== spec.expectedImageCount) throw new Error('AGENT_DELIVERY_INVALID');
  const slots = spec.slots.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AGENT_DELIVERY_INVALID');
    const slot = value as Record<string, unknown>;
    if (typeof slot.id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u.test(slot.id) || typeof slot.brief !== 'string' || !slot.brief.trim() || slot.brief.length > 2000 || slot.sourceAssetId !== undefined && (typeof slot.sourceAssetId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/u.test(slot.sourceAssetId))) throw new Error('AGENT_DELIVERY_INVALID');
    return { id: slot.id, brief: slot.brief, ...(typeof slot.sourceAssetId === 'string' ? { sourceAssetId: slot.sourceAssetId } : {}) };
  });
  if (new Set(slots.map((slot) => slot.id)).size !== slots.length) throw new Error('AGENT_DELIVERY_INVALID');
  return { messageId: message.id, mode: resolveAgentDelivery(run, 'edit-image')?.mode ?? 'create', expectedImageCount: Number(spec.expectedImageCount), slots };
};
