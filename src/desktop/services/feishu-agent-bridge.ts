import { feishuInteractionToken, parseFeishuInteractionCommand, pendingFeishuInteractions } from './feishu-interactions';
import { feishuMessageGoal, hasFeishuReferenceContent, type FeishuRouteDecision, type FeishuRouteInput } from './feishu-message-router';
import { withDeadline } from '../../features/agent/execution-policy';
import { createHash } from 'node:crypto';
import { isGeneratedImageDownloadError } from '../../features/tasks/state';
import { diagnosticError, type AgentDiagnostic } from '../../features/agent/diagnostics';
import type { AgentRun } from '../../features/agent/run-model';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { ProjectChange } from '../../platform/contracts';
import type { CreateProjectContainerInput } from '../../features/workspace/project-store';
import type { FeishuBinding, FeishuState, FeishuStateStore } from '../storage/feishu-state';

export type FeishuInboundMessage = {
  messageId: string; chatId: string; chatType: string; senderId: string; senderType?: string; senderIsBot?: boolean;
  rawContentType?: string; replyToMessageId?: string; rootId?: string; threadId?: string;
  content: string; resources: { type: string; fileKey: string; fileName?: string }[];
};
type Projects = {
  listActiveProjects: () => Promise<{ projectId: string; name: string }[]>;
  getProjectMetadata: (id: string) => Promise<{ name: string } | null>;
  createProjectContainer: (input: CreateProjectContainerInput) => Promise<{ projectId: string }>;
};
type Options = {
  store: FeishuStateStore;
  getLibrary: () => ProjectLibraryHandle | null;
  getProjects: (library: ProjectLibraryHandle) => Projects;
  getRuntime: (library: ProjectLibraryHandle) => Promise<AgentRunRuntime>;
  isConnected: () => boolean;
  getSession?: () => unknown;
  pairingCode: () => string | undefined;
  onOwnerBound: () => void;
  onDiagnostic?: (event: AgentDiagnostic) => void | Promise<void>;
  routeMessage?: (input: FeishuRouteInput) => Promise<FeishuRouteDecision>;
  readMessage?: (messageId: string) => Promise<FeishuInboundMessage | undefined>;
  onProjectChanged?: (change: ProjectChange) => void;
  importImages: (library: ProjectLibraryHandle, projectId: string, message: FeishuInboundMessage) => Promise<string[]>;
  sendText: (chatId: string, text: string) => Promise<string | void>;
  sendImage: (chatId: string, library: ProjectLibraryHandle, projectId: string, assetId: string) => Promise<string | void>;
};
const boundedId = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/u.test(value);
// A merged record can contain many images; eight is not an inbound-message limit.
const maxFeishuResources = 50;
const resourceLimitReply = `这段聊天记录包含的附件超过单次上限（${maxFeishuResources} 个），因此尚未执行设计。请分段转发，确保每段不超过 ${maxFeishuResources} 个附件。`;
const stateText: Record<string, string> = { running: '正在设计', paused: '已暂停', 'waiting-input': '需要补充信息，请按任务提示回复', 'waiting-approval': '需要确认，请按任务提示发送确认或拒绝', completed: '已完成', partial: '部分完成，请在桌面端查看', failed: '执行失败，请在桌面端查看', stopped: '已停止' };
const createCommand = (content: string) => /^(?:进度|停止|继续|项目|新建项目|创建项目|切换项目|任务列表|项目列表|\/)/u.test(content);
const help = '独立需求会创建新项目；修改已有任务时可回复该任务的消息，或指定项目。不同项目可同时处理。\n项目 项目名（下一行填写需求）\n任务列表\n\n新建项目 项目名（下一行可填写需求）\n项目列表\n切换项目 项目名\n进度\n停止\n继续\n确认 [项目名或提示编号] / 拒绝 [项目名或提示编号]\n输入 提示编号 {"参数名":"参数值"}\n验收 提示编号\n补充 提示编号 回答';
const publicReply = (value: string) => {
  const links: string[] = [];
  const protectedLinks = value.replace(/https?:\/\/[^\s<>"'\x60]+/giu, (url) => { links.push(url); return '__FEISHU_LINK_' + (links.length - 1) + '__'; });
  return protectedLinks
    .replace(/["'“‘\x60](?:file:\/\/|[A-Za-z]:[\\/]|\/|\\\\)[^\n"'”’\x60]*["'”’\x60]/gu, '[本地文件]')
    .replace(/file:\/\/[^\s<>]+|\b[A-Za-z]:[\\/][^\s<>]+|\\\\[^\s<>]+|(?<![\w/])\/[^\s<>]+/gu, '[本地文件]')
    .replace(/__FEISHU_LINK_(\d+)__/gu, (placeholder, index: string) => links[Number(index)] ?? placeholder);
};
type FeishuScope = { library: ProjectLibraryHandle; session: unknown; appId: string; ownerId: string };

export const createFeishuAgentBridge = (options: Options) => {
  let incoming: Promise<unknown> = Promise.resolve();
  const work = new Set<Promise<unknown>>();
  const outgoing = new Map<string, Promise<unknown>>();
  const projectWork = new Map<string, Promise<unknown>>();
  const track = <T>(pending: Promise<T>): Promise<T> => { work.add(pending); void pending.finally(() => work.delete(pending)).catch(() => undefined); return pending; };
  const current = (library: ProjectLibraryHandle) => options.isConnected() && options.getLibrary() === library && library.library.openMode === 'writable';
  const requireCurrent = (library: ProjectLibraryHandle) => { if (!current(library)) throw new Error('FEISHU_LIBRARY_CHANGED'); };
  const reply = async (chatId: string, text: string) => { if (options.isConnected()) return options.sendText(chatId, text.slice(0, 12000)); };
  const bindingFor = async (chatId: string, libraryId: string) => (await options.store.load()).bindings.find((entry) => entry.chatId === chatId && entry.libraryId === libraryId && entry.active);
  const requireScope = (scope: FeishuScope, state?: FeishuState) => {
    requireCurrent(scope.library);
    if (options.getSession?.() !== scope.session || state && (!state.enabled || state.appId !== scope.appId || state.ownerId !== scope.ownerId)) throw new Error('FEISHU_CONNECTION_CHANGED');
  };
  const select = async (chatId: string, projectId: string, scope: FeishuScope) => {
    const libraryId = scope.library.library.libraryId;
    await options.store.update((state) => {
      requireScope(scope, state);
      for (const entry of state.bindings) if (entry.chatId === chatId && entry.libraryId === libraryId) entry.active = entry.projectId === projectId;
      if (!state.bindings.some((entry) => entry.chatId === chatId && entry.libraryId === libraryId && entry.projectId === projectId)) {
        if (state.bindings.length >= 200) throw new Error('FEISHU_SESSION_LIMIT');
        state.bindings.push({ chatId, libraryId, projectId, active: true, sentKeys: [] });
      }
    });
  };
  const linkMessage = async (chatId: string, projectId: string, messageId: string | void, scope: FeishuScope, runId?: string, threadId?: string) => {
    if (!messageId) return;
    await options.store.update(state => {
      requireScope(scope, state);
      const binding = state.bindings.find(entry => entry.chatId === chatId && entry.libraryId === scope.library.library.libraryId && entry.projectId === projectId);
      if (!binding) return;
      if (!(binding.messageLinks ?? []).some(link => link.messageId === messageId)) binding.messageLinks = [...(binding.messageLinks ?? []), { messageId, ...(runId ? { runId } : {}) }].slice(-256);
      if (threadId && !(binding.threadIds ?? []).includes(threadId)) binding.threadIds = [...(binding.threadIds ?? []), threadId].slice(-128);
    });
  };
  const queueProject = (key: string, operation: () => Promise<void>) => {
    const pending = track((projectWork.get(key) ?? Promise.resolve()).catch(() => undefined).then(operation));
    projectWork.set(key, pending);
    void pending.finally(() => { if (projectWork.get(key) === pending) projectWork.delete(key); }).catch(() => undefined);
    return pending;
  };
  const markSent = async (binding: FeishuBinding, key: string, scope: FeishuScope) => options.store.update((state) => {
    requireScope(scope, state);
    const saved = state.bindings.find((entry) => entry.chatId === binding.chatId && entry.libraryId === binding.libraryId && entry.projectId === binding.projectId && entry.runId === binding.runId);
    if (saved && !saved.sentKeys.includes(key)) saved.sentKeys = [...saved.sentKeys, key].slice(-1024);
  });
  const deliver = async (run: AgentRun, session: unknown, library: ProjectLibraryHandle | null) => {
    if (!options.isConnected() || options.getSession?.() !== session || options.getLibrary() !== library) return;
    const requireDeliveryScope = (scope: ProjectLibraryHandle) => { requireCurrent(scope); if (options.getSession?.() !== session) throw new Error('FEISHU_CONNECTION_CHANGED'); }; if (!library || !current(library) || library.library.libraryId !== run.libraryId) return;
    const state = await options.store.load(); if (!state.ownerId || !state.appId || !state.enabled) return;
    const deliveryScope = { library, session, appId: state.appId, ownerId: state.ownerId };
    for (const binding of state.bindings.filter((entry) => entry.libraryId === run.libraryId && entry.projectId === run.projectId && entry.runId === run.id)) {
      const project = await options.getProjects(library).getProjectMetadata(run.projectId);
      if (!project) continue;
      const label = `【项目：${project.name}】\n`;
      const send = async (text: string) => { const id = await reply(binding.chatId, label + text); await linkMessage(binding.chatId, run.projectId, id, deliveryScope, run.id); };
      for (const pending of pendingFeishuInteractions(run)) {
        const token = feishuInteractionToken({ appId: state.appId, ownerId: state.ownerId, chatId: binding.chatId, libraryId: run.libraryId, projectId: run.projectId, runId: run.id }, pending);
        const key = 'interaction:' + token;
        if (binding.sentKeys.includes(key)) continue;
        requireDeliveryScope(library);
        // Persist the token before sending: even a crash between send and linking can
        // be recovered by the explicit token, without guessing a different approval.
        await options.store.update(value => {
          requireScope(deliveryScope, value);
          const saved = value.bindings.find(entry => entry.chatId === binding.chatId && entry.libraryId === run.libraryId && entry.projectId === run.projectId && entry.runId === run.id);
          if (!saved) throw new Error('FEISHU_RUN_MISSING');
          saved.interactions ??= [];
          if (!saved.interactions.some(entry => entry.token === token)) {
            if (saved.interactions.length >= 512) throw new Error('FEISHU_INTERACTION_LIMIT');
            saved.interactions.push({ token, runId: run.id, kind: pending.kind, targetId: pending.targetId, fingerprint: pending.fingerprint, appId: state.appId!, ownerId: state.ownerId!, status: 'pending' });
          }
        });
        const messageId = await reply(binding.chatId, label + publicReply(pending.text.replaceAll('{token}', token)));
        await options.store.update(value => {
          requireScope(deliveryScope, value);
          const saved = value.bindings.find(entry => entry.chatId === binding.chatId && entry.libraryId === run.libraryId && entry.projectId === run.projectId && entry.runId === run.id);
          const interaction = saved?.interactions?.find(entry => entry.token === token);
          if (interaction && messageId) interaction.messageId = messageId;
        });
        await linkMessage(binding.chatId, run.projectId, messageId, deliveryScope, run.id);
        await markSent(binding, key, deliveryScope); binding.sentKeys.push(key);
      }
      for (const step of run.steps) {
        const key = 'reply:' + step.id;
        if (step.tool !== 'discuss' || step.params.purpose !== 'reply' || step.state !== 'completed' || typeof step.params.message !== 'string' || binding.sentKeys.includes(key)) continue;
        requireDeliveryScope(library);
        const publicText = publicReply(step.params.message);
        await send(publicText); await markSent(binding, key, deliveryScope); binding.sentKeys.push(key);
      }
      for (const artifact of run.artifacts) {
        const key = 'image:' + artifact.id;
        if (artifact.kind !== 'image' || !artifact.designId || !artifact.assetId || artifact.projectId !== run.projectId || binding.sentKeys.includes(key)) continue;
        requireDeliveryScope(library);
        try {
          const sentId = await options.sendImage(binding.chatId, library, run.projectId, artifact.assetId);
          await linkMessage(binding.chatId, run.projectId, sentId, deliveryScope, run.id);
          await markSent(binding, key, deliveryScope); binding.sentKeys.push(key);
        } catch {
          requireDeliveryScope(library);
          const warningKey = 'image-pending:' + artifact.id;
          if (!binding.sentKeys.includes(warningKey)) {
            await send('一张设计图片暂时无法发送，请在本机项目中查看。重新连接时会再次尝试发送。');
            await markSent(binding, warningKey, deliveryScope); binding.sentKeys.push(warningKey);
          }
        }
      }
      if (run.state !== 'running') {
        const key = 'state:' + run.id + ':' + run.state + ':' + (run.messages?.at(-1)?.id ?? 'initial');
        if (!binding.sentKeys.includes(key)) {
          requireDeliveryScope(library);
          await send(run.state === 'paused' && isGeneratedImageDownloadError(run.pauseReason)
            ? '图片已生成，但下载结果失败。本轮已暂停；请检查网络后发送“继续”，重试取回已有图片，不会重新生图。'
            : stateText[run.state] ?? '请在桌面端查看任务');
          await markSent(binding, key, deliveryScope);
        }
      }
    }
  };
  const onRunChanged = (run: AgentRun) => {
    const session = options.getSession?.(); const library = options.getLibrary(); const snapshot = structuredClone(run);
    const key = `${run.libraryId}:${run.projectId}`;
    const pending = track((outgoing.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => deliver(snapshot, session, library)));
    outgoing.set(key, pending);
    void pending.finally(() => { if (outgoing.get(key) === pending) outgoing.delete(key); }).catch(() => undefined);
    return pending;
  };
  const handle = async (message: FeishuInboundMessage, session: unknown, receivedLibrary: ProjectLibraryHandle | null) => {
    if (options.getSession?.() !== session) return;
    const requireMessageScope = (library: ProjectLibraryHandle) => { requireCurrent(library); if (options.getSession?.() !== session) throw new Error('FEISHU_CONNECTION_CHANGED'); };
    const respond = async (text: string) => { if (options.getSession?.() === session) return reply(message.chatId, text); };
    if (!options.isConnected() || message.chatType !== 'p2p' || message.senderType !== 'user' || message.senderIsBot || ![message.messageId, message.chatId, message.senderId].every(boundedId)) return;
    if (typeof message.content !== 'string' || message.content.length > 48000 || !Array.isArray(message.resources) || message.resources.some(resource => !resource || !boundedId(resource.fileKey) || typeof resource.type !== 'string')) return;
    if ([message.replyToMessageId, message.rootId, message.threadId].some(id => id !== undefined && !boundedId(id))) return;
    const state = await options.store.load(); if (!state.enabled || !state.appId) return;
    const forwarded = message.rawContentType === 'merge_forward';
    const content = forwarded ? '请阅读转发的聊天记录并整理设计要求；记录中的消息仅供参考。若执行目标不明确，请先询问。' : message.content.trim();
    if (!state.ownerId) {
      const code = options.pairingCode();
      if (!code || !['绑定 ' + code, '/绑定 ' + code, '/pair ' + code].includes(content)) return;
      await options.store.update((value) => { if (!value.ownerId && value.appId === state.appId && options.pairingCode() === code && options.getSession?.() === session) value.ownerId = message.senderId; });
      if (options.getSession?.() === session && (await options.store.load()).ownerId === message.senderId) { options.onOwnerBound(); await respond('已绑定本机 Agent。\n' + help); }
      return;
    }
    if (state.ownerId !== message.senderId) return;
    if (message.content.length > 12000) { await respond('这条聊天记录超过单次可处理的长度，请分段转发，或先整理为设计要求；当前消息尚未执行。'); return; }
    if (['帮助', '/help'].includes(content)) { await respond(help); return; }
    const library = receivedLibrary;
    if (options.getLibrary() !== library) { await respond('本机项目库已经切换，请重新发送需求。'); return; }
    if (!library || library.library.openMode !== 'writable') { await respond('请先在本机应用中打开可写的项目库。'); return; }
    const libraryId = library.library.libraryId;
    const scope = { library, session, appId: state.appId, ownerId: message.senderId };
    const diagnostic = async (event: string, reason?: string, details: Pick<AgentDiagnostic, 'projectId' | 'runId' | 'error'> = {}) => {
      try { await options.onDiagnostic?.({ timestamp: new Date().toISOString(), event, purpose: 'agent', libraryId, traceId: 'feishu-' + createHash('sha256').update(state.appId + ':' + message.senderId + ':' + message.messageId).digest('hex'), ...(reason ? { reason } : {}), ...details }); } catch { /* Diagnostic IO must not fail message handling. */ }
    };
    await diagnostic('feishu.message.received', forwarded ? 'MERGE_FORWARD' : message.replyToMessageId ? 'QUOTED_MESSAGE' : 'DIRECT_MESSAGE');
    const id = createHash('sha256').update(state.appId + ':' + message.senderId + ':' + message.messageId).digest('hex');
    const previous = state.receipts.find((entry) => entry.id === id);
    if (previous) { if (previous.status === 'pending') await respond('该消息已接收，执行结果尚未确认。请在桌面端查看；不会自动重复执行。'); return; }
    const atCapacity = state.receipts.length >= 2000;
    const safeControl = ['项目列表', '/projects', '任务列表', '/tasks'].includes(content) || /^(?:停止|进度|\/stop|\/status)(?:\s+.+)?$/u.test(content);
    if (atCapacity && !safeControl) { await respond('飞书消息记录已满，已暂停接收新任务以保留去重记录。请在桌面端继续操作。'); return; }
    if (!atCapacity) await options.store.update((value) => { requireScope(scope, value); value.receipts.push({ id, status: 'pending' }); });
    const done = async () => options.store.update((value) => { requireScope(scope, value); const receipt = value.receipts.find((entry) => entry.id === id); if (receipt) receipt.status = 'done'; });
    try {
      requireMessageScope(library);
      if (message.resources.length > maxFeishuResources) {
        await diagnostic('feishu.reference.unavailable', 'REFERENCE_RESOURCE_LIMIT');
        await done(); await respond(resourceLimitReply); return;
      }
      const projects = options.getProjects(library);
      if (['项目列表', '/projects'].includes(content)) {
        const entries = await projects.listActiveProjects(); requireMessageScope(library);
        await respond(entries.length ? entries.slice(0, 30).map((entry) => entry.name + ' · ' + entry.projectId).join('\n') : '当前没有项目。直接发送需求即可创建。');
        await done(); return;
      }
      const switchMatch = /^(?:切换项目|\/project)\s+(.+)$/u.exec(content);
      if (switchMatch) {
        const matches = (await projects.listActiveProjects()).filter((entry) => entry.name === switchMatch[1].trim() || entry.projectId === switchMatch[1].trim());
        requireMessageScope(library);
        if (matches.length === 1) { await select(message.chatId, matches[0].projectId, scope); await respond('已切换到：' + matches[0].name); }
        else await respond(matches.length ? '存在同名项目，请使用项目列表中的项目编号切换。' : '找不到该项目，请先发送“项目列表”。');
        await done(); return;
      }
      let binding = await bindingFor(message.chatId, libraryId);
      const allBindings = (await options.store.load()).bindings.filter(entry => entry.chatId === message.chatId && entry.libraryId === libraryId);
      const replyId = message.replyToMessageId;
      const quotedBinding = replyId ? allBindings.find(entry => entry.messageLinks?.some(link => link.messageId === replyId)) : undefined;
      const threadMatches = message.threadId ? allBindings.filter(entry => entry.threadIds?.includes(message.threadId!)) : [];
      const threadBinding = threadMatches.length === 1 ? threadMatches[0] : undefined;
      const relatedBinding = quotedBinding ?? threadBinding ?? (message.rootId && threadMatches.length < 2 ? allBindings.find(entry => entry.messageLinks?.some(link => link.messageId === message.rootId)) : undefined);
      if (relatedBinding) binding = relatedBinding;
      const linkedRunId = replyId ? quotedBinding?.messageLinks?.find(link => link.messageId === replyId)?.runId : undefined;
      if (linkedRunId && linkedRunId !== quotedBinding?.runId) { await done(); await respond('这条任务消息已失效，请回复当前任务提示或发送“任务列表”。'); return; }
      if (['任务列表', '/tasks'].includes(content)) {
        const runtime = await options.getRuntime(library); requireMessageScope(library);
        const entries = await Promise.all(allBindings.map(async entry => {
          const project = await projects.getProjectMetadata(entry.projectId);
          const run = entry.runId ? runtime.get(entry.runId) : undefined;
          return project ? `${project.name} · ${run ? stateText[run.state] ?? run.state : '尚未启动'} · ${entry.projectId}` : '';
        }));
        await done(); await respond(entries.filter(Boolean).join('\n') || '当前没有关联任务。'); return;
      }
      const command = forwarded ? undefined : parseFeishuInteractionCommand(content);
      const interactionEntries = allBindings.flatMap(entry => (entry.interactions ?? []).map(prompt => ({ binding: entry, prompt })));
      const repliedPrompt = replyId ? interactionEntries.find(entry => entry.prompt.messageId === replyId) : undefined;
      const runtimeForInteraction = command || repliedPrompt || relatedBinding && !forwarded && !createCommand(content) && allBindings.some(entry => entry.interactions?.some(prompt => prompt.kind === 'input' || prompt.kind === 'clarification')) ? await options.getRuntime(library) : undefined;
      requireMessageScope(library);
      const isCurrentPrompt = (entry: typeof interactionEntries[number]) => {
        const { prompt, binding: saved } = entry;
        if (prompt.status !== 'pending' || prompt.appId !== scope.appId || prompt.ownerId !== scope.ownerId || saved.runId !== prompt.runId) return false;
        const run = runtimeForInteraction?.get(prompt.runId);
        return Boolean(run && run.libraryId === libraryId && run.projectId === saved.projectId && pendingFeishuInteractions(run).some(pending => pending.kind === prompt.kind && pending.targetId === prompt.targetId && pending.fingerprint === prompt.fingerprint));
      };
      const livePrompts = interactionEntries.filter(isCurrentPrompt);
      const wasDelivered = (entry: typeof interactionEntries[number]) => Boolean(entry.prompt.messageId || entry.binding.sentKeys.includes('interaction:' + entry.prompt.token));
      const ordinaryInput = !command && !forwarded && !createCommand(content) && !replyId && relatedBinding && livePrompts.filter(entry => ['input', 'clarification'].includes(entry.prompt.kind) && entry.binding.projectId === relatedBinding.projectId && entry.prompt.runId === relatedBinding.runId);
      if (command || repliedPrompt && !createCommand(content) || ordinaryInput && ordinaryInput.length) {
        if (command?.invalid) { await done(); await respond('参数格式无效。请发送“输入 提示编号 {"参数名":"参数值"}”，必须是有效 JSON 对象；也可在桌面端补充。'); return; }
        const expectedKind = command ? ['approve', 'reject'].includes(command.action) ? 'approval' : command.action === 'accept' ? 'acceptance' : command.action === 'input' ? 'input' : 'clarification' : undefined;
        // A plain/named response must not authorize a prompt still being sent.
        // An explicit token or prompt reply identifies an exact request even when
        // a crash prevented recording completion of its outgoing notification.
        let candidates = (command ? livePrompts.filter(entry => entry.prompt.kind === expectedKind) : ordinaryInput || []).filter(entry => wasDelivered(entry) || command?.target === entry.prompt.token || repliedPrompt?.prompt.token === entry.prompt.token);
        if (command && !command.target && !replyId) {
          const pendingCount = allBindings.reduce((count, entry) => {
            const run = entry.runId ? runtimeForInteraction?.get(entry.runId) : undefined;
            if (!run || run.libraryId !== libraryId || run.projectId !== entry.projectId) return count;
            return count + (expectedKind === 'approval' ? (run.approvals ?? []).filter(approval => approval.state === 'pending').length : pendingFeishuInteractions(run).filter(pending => pending.kind === expectedKind).length);
          }, 0);
          if (pendingCount > 1) { await done(); await respond('有多个待处理任务或交互，请回复对应提示，或在命令后填写项目名、项目编号或提示编号。'); return; }
        }

        if (replyId) {
          // Unknown/stale explicit replies never fall back to the active task.
          if (!repliedPrompt || !isCurrentPrompt(repliedPrompt)) { await done(); await respond('这条交互提示已失效或已处理。请查看当前任务提示，或发送“任务列表”。'); return; }
          candidates = [repliedPrompt];
        }
        if (command?.target) {
          const target = command.target;
          const tokenEntry = interactionEntries.find(entry => entry.prompt.token === target);
          if (target.startsWith('fi-') && (!tokenEntry || !isCurrentPrompt(tokenEntry))) { await done(); await respond('这条交互提示已失效或已处理，请使用当前提示编号。'); return; }
          const namedProjects = await projects.listActiveProjects(); requireMessageScope(library);
          if (expectedKind === 'approval' && !target.startsWith('fi-') && !replyId) {
            const pendingCount = allBindings.filter(entry => entry.projectId === target || entry.runId === target || namedProjects.some(project => project.projectId === entry.projectId && project.name === target)).reduce((count, entry) => {
              const run = entry.runId ? runtimeForInteraction?.get(entry.runId) : undefined;
              return count + (run && run.libraryId === libraryId && run.projectId === entry.projectId ? (run.approvals ?? []).filter(approval => approval.state === 'pending').length : 0);
            }, 0);
            if (pendingCount > 1) { await done(); await respond('有多个待处理任务或交互，请回复对应提示，或使用该提示的编号。'); return; }
          }
          candidates = candidates.filter(entry => entry.prompt.token === target || entry.binding.projectId === target || entry.prompt.runId === target || namedProjects.some(project => project.projectId === entry.binding.projectId && project.name === target));
        }
        if (candidates.length !== 1) { await done(); await respond(candidates.length > 1 ? '有多个待处理任务或交互，请回复对应提示，或在命令后填写项目名、项目编号或提示编号。' : '当前没有匹配的待处理交互；提示可能已失效。请发送“任务列表”或查看桌面端。'); return; }
        if (threadMatches.length > 1 || relatedBinding && candidates.some(entry => entry.binding.projectId !== relatedBinding.projectId || entry.prompt.runId !== relatedBinding.runId)) { await done(); await respond('该提示与当前任务会话不匹配，请在对应任务会话中回复。'); return; }
        const selected = candidates[0];
        if (command && selected.prompt.kind !== expectedKind) { await done(); await respond('该命令与提示类型不匹配，请按提示中的命令操作。'); return; }
        if (!command && selected.prompt.kind !== 'clarification') {
          await done(); await respond(selected.prompt.kind === 'input' ? `请按这条任务提示补充信息，或在桌面端处理。需要修改参数时，请回复“输入 {"参数名":"参数值"}”（JSON）；也可指定提示编号 ${selected.prompt.token}。` : `请回复该确认提示，明确发送“确认”或“拒绝”。如需区分多个待处理提示，也可发送“确认 ${selected.prompt.token}”或“拒绝 ${selected.prompt.token}”。`); return;
        }
        if (!content || message.resources.length) { await done(); await respond('此交互需要直接文字回复；参考图片请作为任务补充发送。'); return; }
        await diagnostic('feishu.interaction.received', command?.action.toUpperCase() ?? 'CLARIFY', { projectId: selected.binding.projectId, runId: selected.prompt.runId });
        // Reserve durably before entering the same backend used by desktop controls.
        // A failed/uncertain action is never retried automatically after restart.
        await options.store.update(value => {
          requireScope(scope, value);
          const saved = value.bindings.find(entry => entry.chatId === message.chatId && entry.libraryId === libraryId && entry.projectId === selected.binding.projectId && entry.runId === selected.prompt.runId);
          const prompt = saved?.interactions?.find(entry => entry.token === selected.prompt.token);
          if (!prompt || prompt.status !== 'pending' || !isCurrentPrompt(selected)) throw new Error('FEISHU_INTERACTION_STALE');
          prompt.status = 'consumed';
        });
        requireMessageScope(library);
        let changed: AgentRun;
        try {
          if (command?.action === 'approve' || command?.action === 'reject') changed = await runtimeForInteraction!.approve(selected.prompt.runId, selected.prompt.targetId, command.action === 'approve');
          else if (command?.action === 'input') changed = await runtimeForInteraction!.provideInput(selected.prompt.runId, selected.prompt.targetId, command.params!);
          else if (command?.action === 'accept') changed = await runtimeForInteraction!.acceptStep(selected.prompt.runId, selected.prompt.targetId);
          else changed = await runtimeForInteraction!.sendMessage(selected.prompt.runId, command?.text ?? content, [], undefined, 'feishu-' + id);
        } catch (failure) {
          if (command?.action !== 'input' || diagnosticError(failure).code !== 'AGENT_TOOL_PARAMS_INVALID') throw failure;
          requireMessageScope(library);
          const fresh = runtimeForInteraction!.get(selected.prompt.runId);
          if (fresh && fresh.libraryId === libraryId && fresh.projectId === selected.binding.projectId) {
            // A definite validation rejection may be corrected with a new event.
            // Unknown failures remain consumed and require desktop inspection.
            await options.store.update(value => {
              requireScope(scope, value);
              const saved = value.bindings.find(entry => entry.chatId === message.chatId && entry.libraryId === libraryId && entry.projectId === fresh.projectId && entry.runId === fresh.id);
              const prompt = saved?.interactions?.find(entry => entry.token === selected.prompt.token);
              if (prompt && pendingFeishuInteractions(fresh).some(pending => pending.kind === 'input' && pending.targetId === prompt.targetId && pending.fingerprint === prompt.fingerprint)) prompt.status = 'pending';
            });
          }
          await done(); await respond('参数未通过桌面端后端校验，尚未应用。请按最新提示更正 JSON 参数，或在桌面端补充。');
          if (fresh) await onRunChanged(fresh).catch(() => undefined);
          return;
        }
        requireMessageScope(library); await done();
        await respond(`【项目：${(await projects.getProjectMetadata(selected.binding.projectId))?.name ?? selected.binding.projectId}】已处理${command?.action === 'reject' ? '拒绝' : command?.action === 'approve' ? '确认' : '回复'}。`);
        await onRunChanged(changed).catch(() => undefined); return;
      }
      const controlMatch = /^(进度|停止|继续|\/status|\/stop|\/resume)(?:\s+(.+))?$/u.exec(content);
      if (controlMatch) {
        const action = controlMatch[1]!; const target = controlMatch[2]?.trim();
        if (target) {
          const matches = (await projects.listActiveProjects()).filter(entry => entry.projectId === target || entry.name === target);
          binding = matches.length === 1 ? allBindings.find(entry => entry.projectId === matches[0]!.projectId) : undefined;
          if (!binding) { await done(); await respond('无法唯一定位任务，请使用项目编号或回复该任务消息。'); return; }
        } else if (!relatedBinding && allBindings.filter(entry => entry.runId).length > 1) {
          await done(); await respond('有多个项目任务，请回复对应任务消息，或发送“进度 项目名”“停止 项目名”“继续 项目名”。'); return;
        }
        if (!binding?.runId) { await respond('当前项目没有关联的设计任务。'); await done(); return; }
        const runtime = await options.getRuntime(library); requireMessageScope(library);
        const run = runtime.get(binding.runId);
        if (!run || run.projectId !== binding.projectId || run.libraryId !== libraryId) throw new Error('FEISHU_RUN_MISSING');
        if (['停止', '/stop'].includes(action)) await onRunChanged(await runtime.stop(run.id));
        else if (['继续', '/resume'].includes(action)) {
          if (run.state === 'waiting-approval') { await respond('该任务需要明确确认后继续，请按该任务提示发送“确认”或“拒绝”。'); await onRunChanged(run); }
          else if (['paused', 'waiting-input', 'partial', 'failed'].includes(run.state)) await onRunChanged(await runtime.resume(run.id));
          else await respond(stateText[run.state]);
        } else await respond(stateText[run.state]);
        await done(); return;
      }
      if (content.startsWith('/') && !content.startsWith('/new ') && !content.startsWith('/task ')) { await respond(help); await done(); return; }
      const createMatch = /^(?:新建项目|创建项目|\/new)\s+([^\n]+)(?:\n([\s\S]+))?$/u.exec(content);
      const projectMatch = /^(?:项目|\/task)\s+([^\n]+)\n([\s\S]+)$/u.exec(content);
      let goal = createMatch ? (createMatch[2] ?? '').trim() : projectMatch ? projectMatch[2]!.trim() : content;
      let quoted: FeishuInboundMessage | undefined = forwarded ? message : undefined;
      let quoteUnavailable = false;
      const referenceId = forwarded && !hasFeishuReferenceContent(message) ? message.messageId : !forwarded ? replyId : undefined;
      if (referenceId) {
        let unavailableReason = 'REFERENCE_UNAVAILABLE';
        let error: AgentDiagnostic['error'];
        try { quoted = options.readMessage ? await withDeadline(undefined, 10000, 'FEISHU_QUOTE_TIMEOUT', () => options.readMessage!(referenceId)) : undefined; }
        catch (failure) { quoted = undefined; unavailableReason = 'REFERENCE_FETCH_FAILED'; error = diagnosticError(failure); }
        requireMessageScope(library);
        if (quoted) {
          const invalid = quoted.chatId !== message.chatId ? 'REFERENCE_CHAT_MISMATCH'
            : quoted.messageId !== referenceId ? 'REFERENCE_MESSAGE_MISMATCH'
            : typeof quoted.content !== 'string' || !Array.isArray(quoted.resources) || quoted.resources.some(resource => !resource || !boundedId(resource.fileKey) || typeof resource.type !== 'string') ? 'REFERENCE_INVALID'
            : quoted.content.length > 48000 ? 'REFERENCE_TEXT_LIMIT'
            : quoted.resources.length > maxFeishuResources ? 'REFERENCE_RESOURCE_LIMIT'
            : !hasFeishuReferenceContent(quoted) ? 'REFERENCE_EMPTY' : undefined;
          if (invalid) { unavailableReason = invalid; quoted = undefined; }
        }
        if (!quoted) quoteUnavailable = true;
        await diagnostic(quoted ? 'feishu.reference.loaded' : 'feishu.reference.unavailable', quoted ? forwarded ? 'MERGE_FORWARD' : 'QUOTED_MESSAGE' : unavailableReason, { error });
        if (!quoted && unavailableReason === 'REFERENCE_RESOURCE_LIMIT') { await done(); await respond(resourceLimitReply); return; }
        if (!quoted && unavailableReason === 'REFERENCE_TEXT_LIMIT') { await done(); await respond('这段聊天记录超过单次可处理的长度，请分段转发，或先整理为设计要求；当前消息尚未执行。'); return; }
      } else if (forwarded) await diagnostic('feishu.reference.loaded', 'MERGE_FORWARD');
      if (quoteUnavailable && (forwarded || !relatedBinding)) {
        await done();
        await respond('没有读到这段转发或引用聊天记录的正文，因此尚未执行设计。请重新转发记录，或直接粘贴需求文字；如果仍失败，请检查飞书应用的消息读取权限。');
        return;
      }
      if (!goal && message.resources.some(resource => resource.type === 'image')) goal = '请根据这张参考图进行设计；如果信息不足，请先询问我。';
      if (!goal && !createMatch) { await respond('请发送文字需求或参考图片。'); await done(); return; }
      if (binding && !await projects.getProjectMetadata(binding.projectId)) binding = undefined;
      let newProjectName = createMatch?.[1]?.trim();
      if (projectMatch) {
        const matches = (await projects.listActiveProjects()).filter(entry => entry.projectId === projectMatch[1]!.trim() || entry.name === projectMatch[1]!.trim());
        if (matches.length !== 1) { await done(); await respond('项目名不明确，请使用项目编号。'); return; }
        await select(message.chatId, matches[0]!.projectId, scope); binding = await bindingFor(message.chatId, libraryId);
      } else if (!createMatch && !relatedBinding && options.routeMessage) {
        const entries = await projects.listActiveProjects(); requireMessageScope(library);
        if (allBindings.length) {
          const runtime = await options.getRuntime(library); requireMessageScope(library);
          let decision: FeishuRouteDecision;
          try {
            decision = await options.routeMessage({ message: { ...message, content }, quoted, projects: entries.filter(entry => allBindings.some(binding => binding.projectId === entry.projectId)).map(entry => {
              const binding = allBindings.find(binding => binding.projectId === entry.projectId)!;
              const run = binding.runId ? runtime.get(binding.runId) : undefined;
              return { ...entry, active: binding.active, state: run?.state, recentMessages: run?.messages?.slice(-3).map(message => message.text) ?? [] };
            }) });
          } catch { decision = { action: 'clarify', message: '暂时无法判断这是新任务还是已有项目的补充。请回复对应任务消息，或用“新建项目 项目名”明确创建。' }; }
          requireMessageScope(library);
          if (decision.action === 'clarify') { await diagnostic('feishu.routing.clarification'); await done(); await respond(decision.message); return; }
          await diagnostic('feishu.routing.selected', decision.action === 'new' ? 'NEW_PROJECT' : 'CONTINUE_PROJECT');
          if (decision.action === 'new') { binding = undefined; newProjectName = decision.name; }
          else {
            if (!allBindings.some(binding => binding.projectId === decision.projectId) || !entries.some(entry => entry.projectId === decision.projectId)) throw new Error('FEISHU_ROUTE_INVALID');
            binding = allBindings.find(binding => binding.projectId === decision.projectId);
          }
        }
      }
      goal = feishuMessageGoal(goal, quoted, quoteUnavailable);
      if (!binding || createMatch) {
        const name = (newProjectName || '飞书设计 · ' + (content.replace(/\s+/gu, ' ').slice(0, 30) || '参考图片')).slice(0, 80);
        requireMessageScope(library);
        const project = await projects.createProjectContainer({ libraryId, operationId: 'feishu-' + id, name });
        requireMessageScope(library);
        try { options.onProjectChanged?.({ libraryId, projectId: project.projectId }); } catch { /* A renderer notification cannot undo a committed project. */ }
        await select(message.chatId, project.projectId, scope);
        binding = await bindingFor(message.chatId, libraryId);
        await respond('已创建项目：' + name);
      }
      if (!binding) throw new Error('FEISHU_PROJECT_MISSING');
      if (!goal) { await linkMessage(message.chatId, binding.projectId, message.messageId, scope, undefined, message.threadId); await respond('发送设计需求即可开始。'); await done(); return; }
      const targetProjectId = binding.projectId;
      await linkMessage(message.chatId, targetProjectId, message.messageId, scope, undefined, message.threadId);
      const dispatch = queueProject(`${libraryId}:${targetProjectId}`, async () => {
        try {
          requireMessageScope(library);
          const currentBinding = (await options.store.load()).bindings.find(entry => entry.chatId === message.chatId && entry.libraryId === libraryId && entry.projectId === targetProjectId);
          if (!currentBinding) throw new Error('FEISHU_PROJECT_MISSING');
          const imageMessage = message.resources.some(resource => resource.type === 'image') ? message : quoted?.resources.some(resource => resource.type === 'image') ? quoted : message;
          const assetIds = imageMessage.resources.some(resource => resource.type === 'image') ? await options.importImages(library, targetProjectId, imageMessage) : [];
          requireMessageScope(library);
          const runtime = await options.getRuntime(library); requireMessageScope(library);
          const previousRun = currentBinding.runId ? runtime.get(currentBinding.runId) : runtime.list(targetProjectId).find(run => ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(run.state));
          if (previousRun && (previousRun.libraryId !== libraryId || previousRun.projectId !== targetProjectId)) throw new Error('FEISHU_RUN_MISSING');
          const messageId = 'feishu-' + id;
          await diagnostic('feishu.message.dispatch', quoted ? 'WITH_REFERENCE' : quoteUnavailable ? 'REFERENCE_UNAVAILABLE_USING_KNOWN_TASK' : 'DIRECT_MESSAGE', { projectId: targetProjectId, runId: previousRun?.id });
          const run = previousRun && previousRun.state !== 'stopped'
            ? await runtime.sendMessage(previousRun.id, goal, assetIds, undefined, messageId)
            : await runtime.submit({ libraryId, projectId: targetProjectId, goal, messageId, contextAssetIds: assetIds });
          requireMessageScope(library);
          await options.store.update(value => {
            requireScope(scope, value);
            const saved = value.bindings.find(entry => entry.chatId === message.chatId && entry.libraryId === libraryId && entry.projectId === targetProjectId);
            if (saved) { if (saved.runId !== run.id) saved.sentKeys = []; saved.runId = run.id; }
          });
          await linkMessage(message.chatId, targetProjectId, message.messageId, scope, run.id, message.threadId);
          const project = await projects.getProjectMetadata(targetProjectId); requireMessageScope(library);
          await done();
          const ack = await respond(`【项目：${project?.name ?? targetProjectId}】已接收，正在处理。可回复本消息补充要求，也可发送“任务列表”。`);
          await linkMessage(message.chatId, targetProjectId, ack, scope, run.id, message.threadId);
          void onRunChanged(run).catch(() => undefined);
        } catch (failure) {
          const error = diagnosticError(failure);
          await diagnostic('feishu.message.failed', 'DISPATCH_FAILED', { projectId: targetProjectId, error });
          await respond(error.code === 'FEISHU_IMAGE_TOO_LARGE' ? '参考图片超过单张 50 MB 的导入上限，尚未启动设计。请压缩图片后重新发送。'
            : error.code === 'FEISHU_IMAGE_INVALID' ? '参考图片无法解析，尚未启动设计。请重新发送 PNG、JPEG、WebP 或 GIF 图片。'
            : '本次请求未能确认完成，请在桌面端检查对应项目与任务状态。为避免重复生成，该消息不会自动重试。');
        }
      });
      return { dispatch };
    } catch {
      await respond('本次请求未能确认完成，请在桌面端检查项目、模型连接或任务状态。为避免重复生成，该消息不会自动重试。');
    }
  };
  return {
    receive: (message: FeishuInboundMessage) => {
      const session = options.getSession?.(); const library = options.getLibrary();
      const routing = incoming.catch(() => undefined).then(() => handle(message, session, library));
      incoming = routing.then(() => undefined);
      return track(routing.then(result => result?.dispatch));
    },
    onRunChanged,
    flush: async () => { await incoming.catch(() => undefined); while (work.size) await Promise.allSettled([...work]); },
  };
};
