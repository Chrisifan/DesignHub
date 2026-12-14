import { createHash } from 'node:crypto';
import type { AgentRun } from '../../features/agent/run-model';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { CreateProjectContainerInput } from '../../features/workspace/project-store';
import type { FeishuBinding, FeishuState, FeishuStateStore } from '../storage/feishu-state';

export type FeishuInboundMessage = {
  messageId: string; chatId: string; chatType: string; senderId: string; senderType?: string; senderIsBot?: boolean;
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
  importImages: (library: ProjectLibraryHandle, projectId: string, message: FeishuInboundMessage) => Promise<string[]>;
  sendText: (chatId: string, text: string) => Promise<void>;
  sendImage: (chatId: string, library: ProjectLibraryHandle, projectId: string, assetId: string) => Promise<void>;
};
const boundedId = (value: string) => typeof value === 'string' && value.length > 0 && value.length <= 240 && !/[\u0000-\u001f\u007f]/u.test(value);
const stateText: Record<string, string> = { running: '正在设计', paused: '已暂停', 'waiting-input': '需要补充信息，请在桌面端查看', 'waiting-approval': '需要确认，请在桌面端处理', completed: '已完成', partial: '部分完成，请在桌面端查看', failed: '执行失败，请在桌面端查看', stopped: '已停止' };
const help = '直接发送设计需求即可创建或继续当前项目。\n新建项目 项目名（下一行可填写需求）\n项目列表\n切换项目 项目名\n进度\n停止\n继续';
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
  let incoming: Promise<unknown> = Promise.resolve(); let outgoing: Promise<unknown> = Promise.resolve();
  const current = (library: ProjectLibraryHandle) => options.isConnected() && options.getLibrary() === library && library.library.openMode === 'writable';
  const requireCurrent = (library: ProjectLibraryHandle) => { if (!current(library)) throw new Error('FEISHU_LIBRARY_CHANGED'); };
  const reply = async (chatId: string, text: string) => { if (options.isConnected()) await options.sendText(chatId, text.slice(0, 12000)); };
  const bindingFor = async (chatId: string, libraryId: string) => (await options.store.load()).bindings.find((entry) => entry.chatId === chatId && entry.libraryId === libraryId && entry.active);
  const requireScope = (scope: FeishuScope, state?: FeishuState) => {
    requireCurrent(scope.library);
    if (options.getSession?.() !== scope.session || state && (state.appId !== scope.appId || state.ownerId !== scope.ownerId)) throw new Error('FEISHU_CONNECTION_CHANGED');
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
      if (!await options.getProjects(library).getProjectMetadata(run.projectId)) continue;
      for (const step of run.steps) {
        const key = 'reply:' + step.id;
        if (step.tool !== 'discuss' || step.params.purpose !== 'reply' || step.state !== 'completed' || typeof step.params.message !== 'string' || binding.sentKeys.includes(key)) continue;
        requireDeliveryScope(library);
        const publicText = publicReply(step.params.message);
        await reply(binding.chatId, publicText); await markSent(binding, key, deliveryScope); binding.sentKeys.push(key);
      }
      for (const artifact of run.artifacts) {
        const key = 'image:' + artifact.id;
        if (artifact.kind !== 'image' || !artifact.designId || !artifact.assetId || artifact.projectId !== run.projectId || binding.sentKeys.includes(key)) continue;
        requireDeliveryScope(library);
        try {
          await options.sendImage(binding.chatId, library, run.projectId, artifact.assetId);
          await markSent(binding, key, deliveryScope); binding.sentKeys.push(key);
        } catch {
          requireDeliveryScope(library);
          const warningKey = 'image-pending:' + artifact.id;
          if (!binding.sentKeys.includes(warningKey)) {
            await reply(binding.chatId, '一张设计图片暂时无法发送，请在本机项目中查看。重新连接时会再次尝试发送。');
            await markSent(binding, warningKey, deliveryScope); binding.sentKeys.push(warningKey);
          }
        }
      }
      if (run.state !== 'running') {
        const key = 'state:' + run.id + ':' + run.state + ':' + (run.messages?.at(-1)?.id ?? 'initial');
        if (!binding.sentKeys.includes(key)) { requireDeliveryScope(library); await reply(binding.chatId, stateText[run.state] ?? '请在桌面端查看任务'); await markSent(binding, key, deliveryScope); }
      }
    }
  };
  const onRunChanged = (run: AgentRun) => {
    const session = options.getSession?.(); const library = options.getLibrary(); const snapshot = structuredClone(run);
    const pending = outgoing.catch(() => undefined).then(() => deliver(snapshot, session, library));
    outgoing = pending; return pending;
  };
  const handle = async (message: FeishuInboundMessage, session: unknown, receivedLibrary: ProjectLibraryHandle | null) => {
    if (options.getSession?.() !== session) return;
    const requireMessageScope = (library: ProjectLibraryHandle) => { requireCurrent(library); if (options.getSession?.() !== session) throw new Error('FEISHU_CONNECTION_CHANGED'); };
    const respond = async (text: string) => { if (options.getSession?.() === session) await reply(message.chatId, text); };
    if (!options.isConnected() || message.chatType !== 'p2p' || message.senderType !== 'user' || message.senderIsBot || ![message.messageId, message.chatId, message.senderId].every(boundedId)) return;
    if (typeof message.content !== 'string' || message.content.length > 12000 || !Array.isArray(message.resources) || message.resources.length > 8) return;
    const state = await options.store.load(); if (!state.enabled || !state.appId) return;
    const content = message.content.trim();
    if (!state.ownerId) {
      const code = options.pairingCode();
      if (!code || !['绑定 ' + code, '/绑定 ' + code, '/pair ' + code].includes(content)) return;
      await options.store.update((value) => { if (!value.ownerId && value.appId === state.appId && options.pairingCode() === code && options.getSession?.() === session) value.ownerId = message.senderId; });
      if (options.getSession?.() === session && (await options.store.load()).ownerId === message.senderId) { options.onOwnerBound(); await respond('已绑定本机 Agent。\n' + help); }
      return;
    }
    if (state.ownerId !== message.senderId) return;
    if (['帮助', '/help'].includes(content)) { await respond(help); return; }
    const library = receivedLibrary;
    if (options.getLibrary() !== library) { await respond('本机项目库已经切换，请重新发送需求。'); return; }
    if (!library || library.library.openMode !== 'writable') { await respond('请先在本机应用中打开可写的项目库。'); return; }
    const libraryId = library.library.libraryId;
    const scope = { library, session, appId: state.appId, ownerId: message.senderId };
    const id = createHash('sha256').update(state.appId + ':' + message.senderId + ':' + message.messageId).digest('hex');
    const previous = state.receipts.find((entry) => entry.id === id);
    if (previous) { if (previous.status === 'pending') await respond('该消息已接收，执行结果尚未确认。请在桌面端查看；不会自动重复执行。'); return; }
    const atCapacity = state.receipts.length >= 2000;
    const safeControl = ['停止', '/stop', '进度', '/status', '项目列表', '/projects'].includes(content);
    if (atCapacity && !safeControl) { await respond('飞书消息记录已满，已暂停接收新任务以保留去重记录。请在桌面端继续操作。'); return; }
    if (!atCapacity) await options.store.update((value) => { requireScope(scope, value); value.receipts.push({ id, status: 'pending' }); });
    const done = async () => options.store.update((value) => { requireScope(scope, value); const receipt = value.receipts.find((entry) => entry.id === id); if (receipt) receipt.status = 'done'; });
    try {
      requireMessageScope(library);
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
      const control = ['进度', '/status', '停止', '/stop', '继续', '/resume'].includes(content);
      if (control) {
        if (!binding?.runId) { await respond('当前项目没有关联的设计任务。'); await done(); return; }
        const runtime = await options.getRuntime(library); requireMessageScope(library);
        const run = runtime.get(binding.runId);
        if (!run || run.projectId !== binding.projectId || run.libraryId !== libraryId) throw new Error('FEISHU_RUN_MISSING');
        if (['停止', '/stop'].includes(content)) await runtime.stop(run.id);
        else if (['继续', '/resume'].includes(content)) {
          if (run.steps.some((step) => step.state === 'unknown') || run.state === 'waiting-approval') await respond('该任务需要在桌面端确认后继续。');
          else if (['paused', 'waiting-input', 'partial', 'failed'].includes(run.state)) await runtime.resume(run.id);
          else await respond(stateText[run.state]);
        } else await respond(stateText[run.state]);
        await done(); return;
      }
      if (content.startsWith('/') && !content.startsWith('/new ')) { await respond(help); await done(); return; }
      const createMatch = /^(?:新建项目|创建项目|\/new)\s+([^\n]+)(?:\n([\s\S]+))?$/u.exec(content);
      let goal = createMatch ? (createMatch[2] ?? '').trim() : content;
      if (!goal && message.resources.some((resource) => resource.type === 'image')) goal = '请根据这张参考图进行设计；如果信息不足，请先询问我。';
      if (!goal && !createMatch) { await respond('请发送文字需求或参考图片。'); await done(); return; }
      if (binding && !await projects.getProjectMetadata(binding.projectId)) binding = undefined;
      if (!binding || createMatch) {
        const name = (createMatch?.[1]?.trim() || '飞书设计 ' + new Date().toISOString().slice(0, 10)).slice(0, 80);
        requireMessageScope(library);
        const project = await projects.createProjectContainer({ libraryId, operationId: 'feishu-' + id, name });
        requireMessageScope(library); await select(message.chatId, project.projectId, scope);
        binding = await bindingFor(message.chatId, libraryId);
        await respond('已创建项目：' + name);
      }
      if (!binding) throw new Error('FEISHU_PROJECT_MISSING');
      if (!goal) { await respond('发送设计需求即可开始。'); await done(); return; }
      requireMessageScope(library);
      const assetIds = message.resources.some((resource) => resource.type === 'image') ? await options.importImages(library, binding.projectId, message) : [];
      requireMessageScope(library);
      const runtime = await options.getRuntime(library); requireMessageScope(library);
      const previousRun = binding.runId ? runtime.get(binding.runId) : runtime.list(binding.projectId).find((run) => ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(run.state));
      if (previousRun && (previousRun.libraryId !== libraryId || previousRun.projectId !== binding.projectId)) throw new Error('FEISHU_RUN_MISSING');
      const messageId = 'feishu-' + id;
      const run = previousRun && previousRun.state !== 'stopped'
        ? await runtime.sendMessage(previousRun.id, goal, assetIds, undefined, messageId)
        : await runtime.submit({ libraryId, projectId: binding.projectId, goal, messageId, contextAssetIds: assetIds });
      requireMessageScope(library);
      await options.store.update((value) => {
        requireScope(scope, value);
        const saved = value.bindings.find((entry) => entry.chatId === message.chatId && entry.libraryId === libraryId && entry.projectId === binding!.projectId);
        if (saved) { if (saved.runId !== run.id) saved.sentKeys = []; saved.runId = run.id; }
      });
      await done(); await respond('已接收，正在处理。你可以继续补充需求，或发送“进度”“停止”。');
      await onRunChanged(run);
    } catch {
      await respond('本次请求未能确认完成，请在桌面端检查项目、模型连接或任务状态。为避免重复生成，该消息不会自动重试。');
    }
  };
  return {
    receive: (message: FeishuInboundMessage) => { const session = options.getSession?.(); const library = options.getLibrary(); const pending = incoming.catch(() => undefined).then(() => handle(message, session, library)); incoming = pending; return pending; },
    onRunChanged,
    flush: async () => { await incoming.catch(() => undefined); await outgoing.catch(() => undefined); },
  };
};
