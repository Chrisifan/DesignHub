import { abortable } from '../tasks/cancellation';
import { isDrawingImageCount, type DrawingImageCount } from './drawing-count';
import { createDesignGenerationSlots, type TaskRecord } from '../tasks/state';
import type { AgentTaskServiceOptions, ConversationInput } from './task-service';
import { buildDesignContextPrompt } from './context';
import type { ProjectGenerationRatio } from '../projects/size';
import { resolveGenerationRatioSize } from '../projects/size';

export type DrawingTurnInput = ConversationInput & { libraryId: string; projectId: string; generationRatio?: ProjectGenerationRatio; count?: 1 | 3; defaultImageCount?: DrawingImageCount };

export const drawingAncestors = (parent: TaskRecord | undefined, tasks: readonly TaskRecord[], projectId: string, libraryId?: string): TaskRecord[] => {
  const ancestors: TaskRecord[] = [];
  let cursor = parent;
  while (cursor && ancestors.length < 20 && !ancestors.some((entry) => entry.id === cursor!.id)) {
    if (cursor.source?.kind !== 'project' || cursor.source.id !== projectId || libraryId && cursor.designContext?.libraryId && cursor.designContext.libraryId !== libraryId) break;
    ancestors.push(cursor);
    cursor = tasks.find((entry) => entry.id === cursor!.conversationParentTaskId);
  }
  return ancestors;
};

export const drawingIntentPrompt = (task: TaskRecord, tasks: readonly TaskRecord[]): string => {
  const history = drawingAncestors(tasks.find((entry) => entry.id === task.conversationParentTaskId), tasks, task.source!.id, task.designContext?.libraryId).reverse();
  const historyEntries = history.map((entry) => ({
    taskId: entry.id, request: entry.requestText?.slice(0, 4000),
    plan: entry.agentPlan ? { action: entry.agentPlan.action, brief: entry.agentPlan.brief.slice(0, 1600), contextMode: entry.agentPlan.contextMode, relatedTaskId: entry.agentPlan.relatedTaskId, visualContext: entry.agentPlan.visualContext, outputCount: entry.agentPlan.outputCount } : undefined,
    answer: entry.result?.text?.slice(0, 1600),
    outputs: entry.generationSlots?.length ? entry.generationSlots.map((slot, index) => ({ assetId: slot.assetId, outputIndex: index + 1, state: slot.state, description: slot.review?.resultDescription?.slice(0, 240) ?? slot.direction.slice(0, 400) })) : entry.result?.assetIds?.map((assetId, index) => ({ assetId, outputIndex: index + 1 })),
  }));
  while (historyEntries.length > 1 && JSON.stringify(historyEntries).length > 32_000) historyEntries.shift();
  const catalog = (task.intentAssetIds ?? task.contextAssetIds ?? []).map((assetId) => {
    const source = [...history].reverse().find((entry) => entry.result?.assetIds?.includes(assetId));
    const slotIndex = source?.generationSlots?.findIndex((slot) => slot.assetId === assetId) ?? -1;
    return { assetId, explicit: task.explicitAssetIds?.includes(assetId) ?? task.contextAssetIds?.includes(assetId) ?? false, sources: source ? [{ taskId: source.id, outputIndex: slotIndex >= 0 ? slotIndex + 1 : source.result!.assetIds!.indexOf(assetId) + 1, description: (source.generationSlots?.[slotIndex]?.review?.resultDescription ?? source.generationSlots?.[slotIndex]?.direction ?? source.agentPlan?.brief ?? source.requestText)?.slice(0, 240) }] : [] };
  });
  return [
    `Current message: ${task.requestText}`,
    `Default output count: ${task.defaultImageCount ?? 1}. Explicit user quantity takes priority.`,
    `Explicit current image IDs: ${(task.explicitAssetIds ?? task.contextAssetIds ?? []).join(', ') || 'none'}`,
    `Selected ratio: ${task.designContext?.generationRatio ?? 'original'}`,
    `Project brief: ${task.designContext?.brief ?? ''}`,
    `Selected designer: ${JSON.stringify(task.designContext?.designerSnapshot ?? null)}`,
    `History for intent resolution ONLY (do not inherit unrelated requirements; older history may be omitted): ${JSON.stringify(historyEntries)}`,
    `Available image catalog (not attached): ${JSON.stringify(catalog)}`,
  ].join('\n\n');
};

export const prepareDrawingTurn = async (options: AgentTaskServiceOptions, input: DrawingTurnInput, preparation?: { id: string; signal: AbortSignal; replay?: boolean; parentTaskId?: string }): Promise<TaskRecord> => {
  if (input.defaultImageCount !== undefined && !isDrawingImageCount(input.defaultImageCount)) throw new Error('DRAWING_COUNT_INVALID');
  if (!input.libraryId.trim() || !input.projectId.trim() || !input.message.trim() || !input.connectionId.trim()) throw new Error('CONVERSATION_BINDING_REQUIRED');
  const projectTasks = options.runtime.list().filter((task) => task.source?.kind === 'project' && task.source.id === input.projectId);
  const parent = preparation?.replay ? options.runtime.get(preparation.parentTaskId ?? '') : input.conversationParentTaskId ? options.runtime.get(input.conversationParentTaskId) : projectTasks.filter((task) => task.agentTurn || task.capability === 'conversation').sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
  if (parent && (parent.source?.kind !== 'project' || parent.source.id !== input.projectId || parent.designContext?.libraryId && parent.designContext.libraryId !== input.libraryId)) throw new Error('CONVERSATION_CONTEXT_MISMATCH');
  if (input.conversationParentTaskId && !parent) throw new Error('CONVERSATION_CONTEXT_REQUIRED');
  if (projectTasks.some((task) => (task.agentTurn || task.capability === 'conversation') && ['queued', 'running'].includes(task.state))) throw new Error('CONVERSATION_THREAD_BUSY');
  const id = preparation?.id ?? `agent-${crypto.randomUUID()}`;
  const signal = preparation?.signal;
  options.runtime.start({ id, requestId: `request-${crypto.randomUUID()}`, requestText: input.message.trim(), agentTurn: true, source: { kind: 'project', id: input.projectId }, capability: 'design-generation', preparation: { kind: 'drawing', inputId: id, completed: false }, ...(parent ? { conversationParentTaskId: parent.id, analysisThreadId: parent.analysisThreadId } : {}), providerId: input.connectionId, agentEvents: [{ kind: 'context', at: new Date().toISOString() }], createdAt: new Date().toISOString() });
  await options.saveCheckpoint?.(id, input);
  signal?.throwIfAborted();
  const attachmentAssetIds = input.attachments?.length && options.persistConversationAttachments ? await options.persistConversationAttachments({ projectId: input.projectId, attachments: input.attachments }, signal) : [];
  if (input.attachments?.length && !attachmentAssetIds.length) throw new Error('CONTEXT_ASSET_MISSING');
  signal?.throwIfAborted();
  const context = await abortable(signal, async () => options.resolveDesignContext?.({ input: { ...input, execution: 'drawing-agent' }, attachmentAssetIds }, signal));
  if (!context || context.libraryId !== input.libraryId || context.projectId !== input.projectId) throw new Error('DESIGN_CONTEXT_UNAVAILABLE');
  const explicit = [...new Set([...attachmentAssetIds, ...(input.referencedAssetIds ?? [])])];
  const ancestors = drawingAncestors(parent, options.runtime.list(), input.projectId, input.libraryId);
  const legacyInherited = ancestors.find((entry) => entry.result?.assetIds?.length)?.result?.assetIds ?? [];
  const quality = Boolean(options.resolveDrawingReasoner);
  const contextAssetIds = quality ? explicit : explicit.length ? explicit : legacyInherited;
  const intentAssetIds = [...new Set([...explicit, ...ancestors.flatMap((entry) => [...(entry.result?.assetIds ?? []), ...(entry.contextAssetIds ?? []), ...(entry.intentAssetIds ?? [])]), ...context.canvas.currentImageAssetIds])].slice(0, 128);
  const generationRatio = input.generationRatio ?? context.generationRatio ?? 'original';
  const original = !quality && generationRatio === 'original' && contextAssetIds[0] && options.loadImageDimensions ? await abortable(signal, () => options.loadImageDimensions!({ projectId: input.projectId, assetId: contextAssetIds[0]! }, signal)) : null;
  const size = resolveGenerationRatioSize(generationRatio, original ?? context.canvas);
  signal?.throwIfAborted();
  return options.runtime.updatePreparation(id, {
    preparation: { kind: 'drawing', inputId: id, completed: true },
    requestText: input.message.trim(), agentTurn: true,
    ...(context.designerSnapshot?.id ? { designerVersionId: String(context.designerSnapshot.id) } : {}),
    source: { kind: 'project', id: input.projectId }, capability: 'design-generation', providerId: input.connectionId,
    ...(input.model ? { model: input.model } : {}),
    analysisThreadId: parent?.analysisThreadId ?? `thread-${crypto.randomUUID()}`,
    ...(parent ? { conversationParentTaskId: parent.id } : {}),
    explicitAssetIds: explicit, contextAssetIds, intentAssetIds, defaultImageCount: input.defaultImageCount ?? input.count ?? 1,
    ...(!quality ? { count: input.count ?? 1, generationSlots: createDesignGenerationSlots(input.count ?? 1) } : {}),
    baseRevisionId: input.baseRevisionId ?? null,
    designContext: { ...context, userMessage: input.message.trim(), attachmentAssetIds, canvas: { ...context.canvas, ...size }, generationRatio },
    // A previous output is the exact edit target; newly supplied images are references interpreted by the image model.
    ...(!quality ? { visualContextPlan: { version: 1, clarificationRequired: false, items: contextAssetIds.map((assetId, index) => ({ assetId, roles: [!explicit.length && legacyInherited.length && index === 0 ? 'edit-target' as const : 'visual-reference' as const], confidence: 1 })), ...(contextAssetIds[0] ? { sizeReferenceAssetId: contextAssetIds[0] } : {}) } } : {}),
  })!;
};

export const drawingTurnPrompt = (task: TaskRecord, tasks: readonly TaskRecord[]): string => {
  if (task.agentPlan) return [
    'Produce one independent finished image for this output. Follow the resolved task only.',
    `Latest user request: ${task.requestText}`,
    `Resolved drawing brief (use within the scope and degree of the user request): ${task.agentPlan.brief}`,
    `Acceptance checks: ${task.agentPlan.checks.join('; ')}`,
    task.designContext?.designerSnapshot ? `Designer style (unless overridden in the resolved brief): ${JSON.stringify(task.designContext.designerSnapshot)}` : '',
    `Required output size: ${task.designContext?.canvas.width}x${task.designContext?.canvas.height}px. Preserve this aspect ratio.`,
    task.agentPlan.action === 'edit' ? 'Edit the declared target only and preserve details that are not requested to change.' : 'Create a new composition. Use only the declared references, if any.',
  ].filter(Boolean).join('\n\n');

  const history: TaskRecord[] = [];
  let parentId = task.conversationParentTaskId;
  const seen = new Set<string>([task.id]);
  while (parentId && history.length < 20 && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = tasks.find((entry) => entry.id === parentId && entry.source?.kind === 'project' && entry.source.id === task.source?.id);
    if (!parent) break;
    history.unshift(parent); parentId = parent.conversationParentTaskId;
  }
  return [
    'Execute this drawing request directly. Interpret intent, composition, text and supplied image roles yourself. Return the finished image; no separate analysis or confirmation is required.',
    task.designContext ? buildDesignContextPrompt(task.designContext).replace(/Return concise, actionable design direction[^\n]*/gu, 'Produce the requested finished image.') : '',
    history.length ? `Earlier requests (context only; the latest request takes priority):\n${history.map((entry) => `User: ${entry.requestText?.slice(0, 4000)}\nAgent plan: ${entry.agentPlan?.brief ?? ''}\nImage roles: ${JSON.stringify(entry.agentPlan?.visualContext ?? null)}\nOutput asset IDs: ${entry.result?.assetIds?.join(', ') ?? ''}\nAgent response: ${entry.result?.text ?? ''}`).join('\n')}` : '',
    `Latest user request: ${task.requestText}`,
    `Selected output ratio: ${task.designContext?.generationRatio ?? 'original'}`,
    `Required output size: ${task.designContext?.canvas.width}x${task.designContext?.canvas.height}px. Preserve this aspect ratio.`,
    'When editing, preserve all content and visual details the user did not ask to change. When multiple reference images are supplied, follow the user descriptions of their roles.',
  ].filter(Boolean).join('\n\n');
};
