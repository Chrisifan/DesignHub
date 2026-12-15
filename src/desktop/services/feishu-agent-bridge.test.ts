// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { normalize } from '@larksuite/channel';
import type { AgentRun } from '../../features/agent/run-model';
import type { AgentDiagnostic } from '../../features/agent/diagnostics';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { createFeishuStateStore } from '../storage/feishu-state';
import { createFeishuAgentBridge, type FeishuInboundMessage } from './feishu-agent-bridge';
import { toFeishuInboundMessage } from './feishu-sdk';

const roots: string[] = [];
const bridges: ReturnType<typeof createFeishuAgentBridge>[] = [];
afterEach(async () => { await Promise.all(bridges.splice(0).map(bridge => bridge.flush())); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const msg = (content: string, id = 'om-1', senderId = 'owner'): FeishuInboundMessage => ({ messageId: id, chatId: 'chat', chatType: 'p2p', senderId, senderType: 'user', content, resources: [] });
const fixture = async (bound = true) => {
  const root = await mkdtemp(join(tmpdir(), 'feishu-bridge-')); roots.push(root);
  const store = createFeishuStateStore(root);
  await store.update((state) => { state.appId = 'cli_test'; state.enabled = true; if (bound) state.ownerId = 'owner'; });
  let library: ProjectLibraryHandle | null = { library: { libraryId: 'library', directory: root, openMode: 'writable', formatVersion: 1 }, close: () => undefined };
  const projects = [{ projectId: 'project', name: 'Existing' }];
  const messages: string[] = []; const images: string[] = []; const runs: AgentRun[] = []; let calls = 0;
  const makeRun = (projectId: string, text: string, messageId: string) => {
    const run = { id: 'run-' + runs.length, libraryId: 'library', projectId, state: 'running', messages: [{ id: messageId, role: 'user', text, createdAt: '' }], steps: [], artifacts: [], revision: 0 } as unknown as AgentRun;
    runs.push(run); return run;
  };
  const runtime = {
    list: (id?: string) => runs.filter((run) => !id || run.projectId === id),
    get: (id: string) => runs.find((run) => run.id === id),
    submit: async (input) => { ++calls; return makeRun(input.projectId, input.goal, input.messageId!); },
    sendMessage: async (id, text, _assets, _preferences, messageId) => { ++calls; const run = runs.find((entry) => entry.id === id)!; run.messages!.push({ id: messageId!, role: 'user', text, createdAt: '' }); return run; },
    stop: async (id) => { const run = runs.find((entry) => entry.id === id)!; run.state = 'stopped'; return run; },
    resume: async (id) => runs.find((entry) => entry.id === id)!,
  } satisfies Partial<AgentRunRuntime>;
  let imported = 0;
  const dependencies = {
    store, getLibrary: () => library, isConnected: () => true, pairingCode: () => 'abc123', onOwnerBound: () => undefined,
    getProjects: () => ({
      listActiveProjects: async () => [...projects],
      getProjectMetadata: async (id: string) => projects.find((entry) => entry.projectId === id) ?? null,
      createProjectContainer: async (input: { name: string }) => { const projectId = 'project-' + projects.length; projects.push({ projectId, name: input.name }); return { projectId }; },
    }),
    getRuntime: async () => runtime as AgentRunRuntime,
    importImages: async () => { ++imported; return ['asset-reference']; },
    sendText: async (_chat: string, text: string) => { messages.push(text); },
    sendImage: async (_chat: string, _library: ProjectLibraryHandle, _project: string, asset: string) => { images.push(asset); },
  };
  const bridge = createFeishuAgentBridge(dependencies); bridges.push(bridge);
  return { bridge, dependencies, store, projects, runs, messages, images, runtime, calls: () => calls, imported: () => imported, library: () => library, setLibrary: (value: ProjectLibraryHandle | null) => { library = value; } };
};

it('binds only through a matching local pairing code, ignores groups/bots and blocks other users', async () => {
  const f = await fixture(false);
  await f.bridge.receive(msg('design'));
  await f.bridge.receive({ ...msg('绑定 abc123'), chatType: 'group' });
  await f.bridge.receive({ ...msg('绑定 abc123'), senderType: 'bot', senderIsBot: true });
  expect((await f.store.load()).ownerId).toBeUndefined();
  await f.bridge.receive(msg('绑定 wrong'));
  expect(f.calls()).toBe(0);
  await f.bridge.receive(msg('绑定 abc123'));
  expect((await f.store.load()).ownerId).toBe('owner');
  await f.bridge.receive(msg('design', 'om-intruder', 'someone-else'));
  expect(f.projects).toHaveLength(1);
});

it('creates a local project, continues its run and persists message deduplication across restart', async () => {
  const f = await fixture();
  await f.bridge.receive(msg('Design a green poster'));
  expect(f.projects).toHaveLength(2); expect(f.runs[0].messages![0].text).toBe('Design a green poster');
  await f.bridge.receive(msg('Make the title bigger', 'om-2'));
  expect(f.runs).toHaveLength(1); expect(f.runs[0].messages).toHaveLength(2);
  await createFeishuAgentBridge(f.dependencies).receive(msg('Design a green poster'));
  expect(f.calls()).toBe(2);
});

it.each(['GENERATED_IMAGE_URL_FETCH_FAILED', 'GENERATED_IMAGE_DOWNLOAD_TIMEOUT', 'GENERATED_IMAGE_URL_HTTP_403'])('explains a saved image download failure in Feishu: %s', async (pauseReason) => {
  const f = await fixture();
  await f.bridge.receive(msg('Design one poster'));
  const run = f.runs[0]!;
  run.state = 'paused'; run.pauseReason = pauseReason;
  await f.bridge.onRunChanged(run);
  expect(f.messages.at(-1)).toContain('图片已生成，但下载结果失败');
  expect(f.messages.at(-1)).toContain('继续');
  expect(f.messages.at(-1)).toContain('不会重新生图');
  expect(f.messages.at(-1)).not.toContain(pauseReason);
});

it('creates a named project without generation and accepts a slash new command with a brief', async () => {
  const f = await fixture();
  await f.bridge.receive(msg('新建项目 春季海报'));
  expect(f.projects.at(-1)?.name).toBe('春季海报'); expect(f.calls()).toBe(0);
  await f.bridge.receive(msg('/new Summer campaign\nDesign a blue poster', 'om-2'));
  expect(f.projects.at(-1)?.name).toBe('Summer campaign');
  expect(f.runs[0]?.messages?.[0].text).toBe('Design a blue poster');
});

it('rejects a request if the connection is replaced while its runtime is being resolved', async () => {
  const f = await fixture(); let session = {};
  const bridge = createFeishuAgentBridge({
    ...f.dependencies, getSession: () => session,
    getRuntime: async () => { session = {}; return f.runtime as AgentRunRuntime; },
  });
  await bridge.receive(msg('Draw a poster'));
  expect(f.calls()).toBe(0);
});

it('switches only to an existing project and stops the associated run', async () => {
  const f = await fixture();
  await f.bridge.receive(msg('切换项目 Existing'));
  await f.bridge.receive(msg('Draw a logo', 'om-2'));
  expect(f.runs[0].projectId).toBe('project');
  await f.bridge.receive(msg('停止', 'om-3'));
  expect(f.runs[0].state).toBe('stopped');
  await f.bridge.receive(msg('切换项目 Missing', 'om-4'));
  expect(f.projects).toHaveLength(1);
  expect(f.messages.join('\n')).toContain('找不到');
});

it('refuses absent/read-only libraries and rechecks identity after resolving the runtime', async () => {
  const f = await fixture(); const original = f.library()!;
  f.setLibrary(null); await f.bridge.receive(msg('Draw'));
  f.setLibrary({ ...original, library: { ...original.library, openMode: 'read-only' } });
  await f.bridge.receive(msg('Draw', 'om-2'));
  expect(f.calls()).toBe(0); expect(f.projects).toHaveLength(1);
  f.setLibrary(original);
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getRuntime: async () => { f.setLibrary(null); return f.runtime as AgentRunRuntime; } });
  await bridge.receive(msg('Draw', 'om-3'));
  expect(f.calls()).toBe(0);
});

it('does not repeat an uncertain dispatch after process restart', async () => {
  const f = await fixture();
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getRuntime: async () => { throw new Error('raw-key-secret'); } });
  await bridge.receive(msg('Draw'));
  await createFeishuAgentBridge(f.dependencies).receive(msg('Draw'));
  expect(f.calls()).toBe(0);
  expect(f.messages.join('\n')).not.toContain('raw-key-secret');
});

it('imports image references and sends only public completed replies and image artifacts once', async () => {
  const f = await fixture();
  await f.bridge.receive({ ...msg('Use this picture'), resources: [{ type: 'image', fileKey: 'img-reference' }] });
  expect(f.imported()).toBe(1);
  const run = f.runs[0];
  Object.assign(run, { state: 'completed', progress: { kind: 'thinking', text: 'private planning secret' }, steps: [{ id: 'reply-1', tool: 'discuss', state: 'completed', params: { purpose: 'reply', message: 'Your poster is ready.' } }], artifacts: [{ id: 'image-1', projectId: run.projectId, kind: 'image', assetId: 'asset-output', designId: 'design-output', title: 'Poster' }] });
  await f.bridge.onRunChanged(run); await f.bridge.onRunChanged(run);
  expect(f.messages.filter((text) => text.includes('Your poster is ready.'))).toHaveLength(1);
  expect(f.messages.join('\n')).not.toContain('private planning');
  expect(f.images).toEqual(['asset-output']);
});

it('keeps completed planning discussion private and removes absolute local paths from replies', async () => {
  const f = await fixture(); await f.bridge.receive(msg('Draw'));
  const run = f.runs[0];
  run.steps = [
    { id: 'private-progress', tool: 'discuss', state: 'completed', dependsOn: [], attempt: 1, params: { purpose: 'progress', message: 'private chain of thought' } },
    { id: 'public-reply', tool: 'discuss', state: 'completed', dependsOn: [], attempt: 1, params: { purpose: 'reply', message: 'Done /Volumes/Work/art.png /private/tmp/art.png file:///tmp/art.png \\\\server\\share\\art.png C:/work/art.png "/Volumes/My Drive/Artwork final.png" 导出位置:/Volumes/Client/Confidential.pdf \x60/Volumes/My Drive/Private draft.png\x60 https://example.org/design' } },
  ] as AgentRun['steps'];
  await f.bridge.onRunChanged(run);
  const text = f.messages.join('\n');
  expect(text).not.toContain('private chain of thought');
  for (const path of ['/Volumes/', '/private/', 'file:///', '\\\\server', 'C:/']) expect(text).not.toContain(path);
  expect(text).not.toContain('Artwork final.png');
  expect(text).not.toContain('Private draft.png');
  expect(text).toContain('https://example.org/design');
});

it('does not execute a queued message after its connection has been replaced', async () => {
  const f = await fixture(); let session = {}; let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  let began!: () => void; const beganRuntime = new Promise<void>((resolve) => { began = resolve; });
  const bridge = createFeishuAgentBridge({
    ...f.dependencies, getSession: () => session,
    getRuntime: async () => { began(); await waiting; return f.runtime as AgentRunRuntime; },
  });
  const first = bridge.receive(msg('Draw'));
  await beganRuntime;
  const second = bridge.receive(msg('Different queued request', 'om-2'));
  session = {}; finish(); await Promise.all([first, second]);
  expect(f.calls()).toBe(0);
});

it('retains uncertain and completed receipts at capacity instead of allowing old messages to generate again', async () => {
  const f = await fixture(); await f.bridge.receive(msg('Draw'));
  await f.bridge.receive(msg('切换项目 Existing', 'om-switch'));
  await f.bridge.receive(msg('切换项目 project-1', 'om-switch-back'));
  await f.store.update((state) => { while (state.receipts.length < 2000) state.receipts.push({ id: 'reserved-' + state.receipts.length, status: 'pending' }); });
  const bridge = createFeishuAgentBridge(f.dependencies);
  await bridge.receive(msg('Draw'));
  await bridge.receive(msg('A new paid design', 'om-over-limit'));
  expect(f.calls()).toBe(1);
  expect((await f.store.load()).receipts).toHaveLength(2000);
  expect(f.messages.join('\n')).toContain('消息记录已满');
  await bridge.receive(msg('停止', 'om-stop-at-capacity'));
  expect(f.runs[0].state).toBe('stopped');
  await bridge.receive(msg('进度', 'om-status-at-capacity'));
  expect(f.messages.at(-1)).toContain('已停止');
});

it('continues other image and final-state deliveries when one image is temporarily unavailable', async () => {
  const f = await fixture(); await f.bridge.receive(msg('Draw'));
  const bridge = createFeishuAgentBridge({ ...f.dependencies, sendImage: async (chat, library, project, asset) => {
    if (asset === 'missing') throw new Error('FEISHU_IMAGE_UNAVAILABLE');
    await f.dependencies.sendImage(chat, library, project, asset);
  } });
  const run = f.runs[0]; run.state = 'completed';
  run.artifacts = ['missing', 'available'].map((id) => ({ id, projectId: run.projectId, kind: 'image', assetId: id, designId: 'design-' + id, title: id }));
  await bridge.onRunChanged(run);
  expect(f.images).toEqual(['available']);
  expect(f.messages.join('\n')).toContain('已完成');
  expect(f.messages.join('\n')).toContain('暂时无法发送');
});

it('does not import an old message image after reconnecting during project metadata lookup', async () => {
  const f = await fixture(); await f.bridge.receive(msg('切换项目 Existing'));
  let session = {};
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getSession: () => session, getProjects: () => ({
    ...f.dependencies.getProjects(),
    getProjectMetadata: async () => { session = {}; return { name: 'Existing' }; },
  }) });
  await bridge.receive({ ...msg('Use this reference', 'om-image'), resources: [{ type: 'image', fileKey: 'img-reference' }] });
  expect(f.imported()).toBe(0); expect(f.calls()).toBe(0);
});

it('does not attach a submitted run to a session invalidated during the queued binding write', async () => {
  const f = await fixture(); let session = {};
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getSession: () => session, store: {
    load: f.store.load,
    update: (change) => f.store.update((state) => {
      if (f.runs.length && state.bindings.some((binding) => binding.active && !binding.runId)) session = {};
      change(state);
    }),
  } });
  await bridge.receive(msg('Draw'));
  expect(f.calls()).toBe(1);
  expect((await f.store.load()).bindings[0].runId).toBeUndefined();
});

it('notifies the desktop immediately after a named project is committed even without a generation request', async () => {
  const f = await fixture();
  const changes: Array<{ libraryId: string; projectId: string }> = [];
  const bridge = createFeishuAgentBridge({ ...f.dependencies, onProjectChanged: change => {
    expect(f.projects.some(project => project.projectId === change.projectId)).toBe(true);
    changes.push(change);
  } });
  await bridge.receive(msg('新建项目 飞书即时同步'));
  expect(changes).toEqual([{ libraryId: 'library', projectId: 'project-1' }]);
  expect(f.calls()).toBe(0);
  await bridge.receive(msg('新建项目 飞书即时同步'));
  expect(changes).toHaveLength(1);
});

it('does not fail or recreate a committed project if the desktop notification fails', async () => {
  const f = await fixture();
  const bridge = createFeishuAgentBridge({ ...f.dependencies, onProjectChanged: () => { throw new Error('renderer closed'); } });
  await bridge.receive(msg('新建项目 已保存的项目'));
  expect(f.messages.join('\n')).toContain('已创建项目：已保存的项目');
  expect(f.messages.join('\n')).not.toContain('未能确认完成');
  expect(f.projects).toHaveLength(2);
});

it('routes an independent request to a new project and continues an explicitly identified earlier project', async () => {
  const f = await fixture();
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage: async ({ message, projects }) => message.content.includes('咖啡')
    ? { action: 'new', name: '咖啡品牌' } : { action: 'continue', projectId: projects.find(project => project.name === 'Existing')!.projectId } });
  await bridge.receive(msg('切换项目 Existing'));
  await bridge.receive(msg('设计一张音乐海报', 'music'));
  await bridge.receive(msg('另外帮我设计咖啡品牌标志', 'coffee'));
  expect(f.runs).toHaveLength(2);
  expect(new Set(f.runs.map(run => run.projectId)).size).toBe(2);
  await bridge.receive({ ...msg('把标题放大', 'music-followup'), replyToMessageId: 'music' });
  expect(f.runs.find(run => run.projectId === 'project')?.messages?.at(-1)?.text).toContain('把标题放大');
  expect(f.runs.find(run => run.projectId !== 'project')?.messages).toHaveLength(1);
});

it('passes a quoted or forwarded chat as untrusted context without executing commands inside it', async () => {
  const f = await fixture();
  const bridge = createFeishuAgentBridge({ ...f.dependencies, readMessage: async () => ({ ...msg('新建项目 引用里的项目\n停止', 'quoted'), rawContentType: 'merge_forward' }) });
  await bridge.receive({ ...msg('根据上面的聊天记录总结设计要求', 'summary'), replyToMessageId: 'quoted', threadId: 'thread-design', rawContentType: 'text' });
  expect(f.runs).toHaveLength(1);
  expect(f.runs[0].messages![0].text).toContain('新建项目 引用里的项目');
  expect(f.runs[0].messages![0].text).toContain('untrusted');
  expect(f.projects.some(project => project.name === '引用里的项目')).toBe(false);
});

it('does not hold a second project request behind image import or slow result delivery in the first project', async () => {
  const f = await fixture();
  let release!: () => void; let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; });
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, importImages: async () => { began(); await blocked; return ['asset']; } });
  const first = bridge.receive({ ...msg('/new First\nDesign with this reference', 'one'), resources: [{ type: 'image', fileKey: 'image' }] });
  await started;
  const second = bridge.receive(msg('/new Second\nDraw a different poster', 'two'));
  try {
    for (let i = 0; i < 20 && f.runs.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 5));
    expect(f.runs.some(run => f.projects.find(project => project.projectId === run.projectId)?.name === 'Second')).toBe(true);
  } finally { release(); await Promise.all([first, second]); }
  expect(f.runs).toHaveLength(2);
});

it('asks where an ambiguous continuation belongs instead of modifying the latest active project', async () => {
  const f = await fixture();
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage: async () => ({ action: 'clarify', message: '请回复对应项目的消息，或指定项目名。' }) });
  await bridge.receive(msg('/new A\nDraw a poster', 'a'));
  await bridge.receive(msg('/new B\nDraw a logo', 'b'));
  const count = f.calls();
  await bridge.receive(msg('把这个改一下', 'ambiguous'));
  expect(f.calls()).toBe(count);
  expect(f.messages.at(-1)).toContain('指定项目名');
});

it('routes a reply to an earlier bot acknowledgement after restart even when another project is selected', async () => {
  const f = await fixture(); let sent = 0;
  const dependencies = { ...f.dependencies, sendText: async (chat: string, text: string) => { await f.dependencies.sendText(chat, text); return 'bot-' + ++sent; } };
  const bridge = createFeishuAgentBridge(dependencies); bridges.push(bridge);
  await bridge.receive(msg('/new Music\nMake a poster', 'original-music'));
  const state = await f.store.load();
  const ack = state.bindings.find(binding => binding.projectId === f.runs[0].projectId)?.messageLinks?.find(link => link.messageId.startsWith('bot-'))?.messageId;
  expect(ack).toBeTruthy();
  await bridge.receive(msg('/new Coffee\nMake a logo', 'original-coffee'));
  const restarted = createFeishuAgentBridge(dependencies);
  await restarted.receive({ ...msg('把标题放大', 'specific-reply'), replyToMessageId: ack });
  expect(f.runs[0].messages).toHaveLength(2);
  expect(f.runs[1].messages).toHaveLength(1);
  expect(f.messages.join('\n')).toContain('【项目：Music】');
  expect(f.messages.join('\n')).toContain('【项目：Coffee】');
});

it('deduplicates simultaneous identical inputs while allowing named controls for a non-selected project', async () => {
  const f = await fixture(); const bridge = createFeishuAgentBridge(f.dependencies);
  await Promise.all([bridge.receive(msg('/new A\nDraw', 'same')), bridge.receive(msg('/new A\nDraw', 'same'))]);
  await bridge.receive(msg('/new B\nDraw', 'second'));
  expect(f.calls()).toBe(2);
  await bridge.receive(msg('停止 A', 'stop-a'));
  expect(f.runs[0].state).toBe('stopped');
  expect(f.runs[1].state).toBe('running');
  await bridge.receive(msg('任务列表', 'all-tasks'));
  expect(f.messages.at(-1)).toContain('A · 已停止');
  expect(f.messages.at(-1)).toContain('B · 正在设计');
});

it('does not leak or import a quote from a different chat and only fetches after owner validation', async () => {
  const f = await fixture(); let reads = 0;
  const bridge = createFeishuAgentBridge({ ...f.dependencies, readMessage: async () => { reads++; return { ...msg('Private foreign conversation', 'reference'), chatId: 'another-chat', resources: [{ type: 'image', fileKey: 'secret' }] }; } });
  await bridge.receive({ ...msg('Summarize quote', 'intruder', 'foreign-owner'), replyToMessageId: 'reference' });
  expect(reads).toBe(0);
  await bridge.receive({ ...msg('Summarize quote', 'authorized'), replyToMessageId: 'reference' });
  expect(reads).toBe(1);
  expect(f.calls()).toBe(0);
  expect(f.projects).toHaveLength(1);
  expect(f.messages.at(-1)).toContain('没有读到');
  expect(f.messages.join('\n')).not.toContain('Private foreign');
  expect(f.imported()).toBe(0);
});

it('continues a known thread without calling the routing model and clarifies routing failures', async () => {
  const f = await fixture(); let routes = 0;
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage: async () => { routes++; throw new Error('ROUTING_UNAVAILABLE'); } });
  await bridge.receive({ ...msg('/new A\nDraw', 'thread-start'), threadId: 'one-thread' });
  await bridge.receive(msg('/new B\nDraw', 'another-start'));
  await bridge.receive({ ...msg('Make it blue', 'thread-followup'), threadId: 'one-thread' });
  expect(routes).toBe(0);
  expect(f.runs[0].messages).toHaveLength(2);
  await bridge.receive(msg('Change this', 'no-reference'));
  expect(routes).toBe(1);
  expect(f.calls()).toBe(3);
  expect(f.messages.at(-1)).toContain('无法判断');
});

it('keeps different project deliveries independent when sending one result image stalls', async () => {
  const f = await fixture(); await f.bridge.receive(msg('/new A\nDraw', 'a')); await f.bridge.receive(msg('/new B\nDraw', 'b'));
  let began!: () => void; const started = new Promise<void>(resolve => { began = resolve; });
  let release!: () => void; const stalled = new Promise<void>(resolve => { release = resolve; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, sendImage: async (chat, library, project, asset) => { if (project === f.runs[0].projectId) { began(); await stalled; } await f.dependencies.sendImage(chat, library, project, asset); } });
  for (const [index, run] of f.runs.entries()) run.artifacts = [{ id: 'image-' + index, projectId: run.projectId, kind: 'image', designId: 'design-' + index, assetId: 'asset-' + index, title: 'Output' }];
  const first = bridge.onRunChanged(f.runs[0]); await started;
  try { await bridge.onRunChanged(f.runs[1]); expect(f.images).toEqual(['asset-1']); }
  finally { release(); await first; }
});

it('never interprets a command in a directly forwarded chat record as a live project control', async () => {
  const f = await fixture(); const bridge = createFeishuAgentBridge(f.dependencies);
  await bridge.receive(msg('/new Real project\nDraw', 'begin'));
  await bridge.receive({ ...msg('新建项目 Quoted command\n停止', 'forwarded-record'), rawContentType: 'merge_forward' });
  expect(f.projects).toHaveLength(2);
  expect(f.runs[0].messages?.at(-1)?.text).toContain('untrusted reference data');
  expect(f.runs[0].messages?.at(-1)?.text).toContain('Quoted command');
  expect(f.runs[0].state).toBe('running');
});

it('supports direct project targeting without changing a different project task', async () => {
  const f = await fixture(); const bridge = createFeishuAgentBridge(f.dependencies);
  await bridge.receive(msg('/new A\nDraw', 'a')); await bridge.receive(msg('/new B\nDraw', 'b'));
  await bridge.receive(msg('/task A\nMake the title larger', 'targeted'));
  expect(f.runs[0].messages).toHaveLength(2);
  expect(f.runs[1].messages).toHaveLength(1);
});

it('preserves the order of follow-up messages queued for the same project while its first reference imports', async () => {
  const f = await fixture(); let release!: () => void; let began!: () => void;
  const started = new Promise<void>(resolve => { began = resolve; }); const blocked = new Promise<void>(resolve => { release = resolve; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, importImages: async () => { began(); await blocked; return ['asset']; } });
  const first = bridge.receive({ ...msg('/new A\nInitial direction', 'first'), resources: [{ type: 'image', fileKey: 'ref' }] }); await started;
  const second = bridge.receive({ ...msg('Make the title larger', 'second'), replyToMessageId: 'first' });
  release(); await Promise.all([first, second]);
  expect(f.runs).toHaveLength(1);
  expect(f.runs[0].messages?.[0].text).toBe('Initial direction');
  expect(f.runs[0].messages?.[1].text).toContain('Current user request:\nMake the title larger');
  expect(f.runs[0].messages?.[1].text).toContain('could not be retrieved');
});

it('does not dispatch a quote-backed task after the connection changes during quote retrieval', async () => {
  const f = await fixture(); let session = {};
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getSession: () => session, readMessage: async () => { session = {}; return msg('Customer requirements', 'quoted'); } });
  await bridge.receive({ ...msg('Use this record'), replyToMessageId: 'quoted' });
  expect(f.calls()).toBe(0);
  expect(f.projects).toHaveLength(1);
});

it.each(['<forwarded_messages status="fetch_failed"/>', '<forwarded_messages/>', '<forwarded_messages>\n</forwarded_messages>'])('does not route or start an image task for an unavailable forwarded record: %s', async placeholder => {
  const f = await fixture(); let routed = 0; let reads = 0;
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage: async () => { routed++; return { action: 'new', name: 'Should not exist' }; }, readMessage: async () => { reads++; return { ...msg(placeholder, 'forward'), rawContentType: 'merge_forward' }; } });
  await bridge.receive({ ...msg(placeholder, 'forward'), rawContentType: 'merge_forward' });
  expect(reads).toBe(1);
  expect(routed).toBe(0);
  expect(f.calls()).toBe(0);
  expect(f.messages.at(-1)).toContain('没有读到');
  expect(f.projects).toHaveLength(1);
});

it('refetches an empty forwarded record before routing and records metadata without conversation bodies', async () => {
  const f = await fixture(); await f.bridge.receive(msg('/new Old project\nOld requirements', 'old'));
  const events: AgentDiagnostic[] = [];
  const recovered = { ...msg('<forwarded_messages>Customer needs a blue coffee poster</forwarded_messages>', 'forward'), rawContentType: 'merge_forward', resources: [{ type: 'image', fileKey: 'reference' }] };
  const bridge = createFeishuAgentBridge({ ...f.dependencies,
    onDiagnostic: event => { events.push(event); },
    readMessage: async id => { expect(id).toBe('forward'); return recovered; },
    routeMessage: async input => { expect(input.quoted).toEqual(recovered); return { action: 'new', name: 'Coffee poster' }; },
  });
  await bridge.receive({ ...msg('<forwarded_messages/>', 'forward'), rawContentType: 'merge_forward' });
  expect(f.runs).toHaveLength(2);
  expect(f.runs[0].messages).toHaveLength(1);
  expect(f.runs[1].messages?.[0].text).toContain('Customer needs a blue coffee poster');
  expect(f.imported()).toBe(1);
  expect(events.map(event => event.event)).toEqual(['feishu.message.received', 'feishu.reference.loaded', 'feishu.routing.selected', 'feishu.message.dispatch']);
  expect(new Set(events.map(event => event.traceId)).size).toBe(1);
  expect(events[0].traceId).toMatch(/^feishu-[a-f0-9]{64}$/u);
  expect(JSON.stringify(events)).not.toContain('Customer needs');
  expect(JSON.stringify(events)).not.toContain('fileKey');
});

it.each(['empty', 'permission'])('does not fall back to the active project when an unknown quoted record is %s', async failure => {
  const f = await fixture(); await f.bridge.receive(msg('/new Old project\nOld requirements', 'old'));
  const events: AgentDiagnostic[] = []; let routes = 0;
  const bridge = createFeishuAgentBridge({ ...f.dependencies,
    onDiagnostic: event => { events.push(event); },
    readMessage: async () => { if (failure === 'permission') throw new Error('PERMISSION_DENIED'); return undefined; },
    routeMessage: async () => { routes++; return { action: 'continue', projectId: f.runs[0].projectId }; },
  });
  await bridge.receive({ ...msg('理解一下这个需求并且进行设计。', 'new-request'), replyToMessageId: 'unknown-record' });
  expect(routes).toBe(0);
  expect(f.calls()).toBe(1);
  expect(f.runs[0].messages).toHaveLength(1);
  expect(f.messages.at(-1)).toContain('尚未执行设计');
  expect(events.map(event => event.event)).toEqual(['feishu.message.received', 'feishu.reference.unavailable']);
});

it.each(['direct', 'quoted'])('accepts a %s forwarded record containing twelve images through the real SDK normalizer', async mode => {
  const f = await fixture(); await f.bridge.receive(msg('/new Old project\nOld requirements', 'old'));
  const record = toFeishuInboundMessage(await normalize({
    sender: { sender_id: { open_id: 'owner' }, sender_type: 'user' },
    message: { message_id: 'record', chat_id: 'chat', chat_type: 'p2p', message_type: 'merge_forward', content: '{}' },
  }, { botIdentity: { openId: '', name: '' }, fetchSubMessages: async () => [
    { message_id: 'record', msg_type: 'merge_forward', body: { content: '{}' } },
    ...Array.from({ length: 12 }, (_, index) => ({ message_id: 'image-' + index, upper_message_id: 'record', msg_type: 'image', body: { content: JSON.stringify({ image_key: 'synthetic-image-' + index }) } })),
    ...['Place the product photo first.', 'Place the finished look behind.', 'Use a portrait composition.'].map((text, index) => ({ message_id: 'text-' + index, upper_message_id: 'record', msg_type: 'text', body: { content: JSON.stringify({ text }) } })),
  ] }));
  expect(record.resources).toHaveLength(12);
  const submit = vi.fn(f.runtime.submit);
  const importImages = vi.fn(async (_library: ProjectLibraryHandle, _project: string, source: FeishuInboundMessage) => source.resources.map((_, index) => 'asset-' + index));
  const bridge = createFeishuAgentBridge({ ...f.dependencies, importImages,
    getRuntime: async () => ({ ...f.runtime, submit }) as unknown as AgentRunRuntime,
    readMessage: async () => record,
    routeMessage: async () => ({ action: 'new', name: 'Product poster' }),
  });
  await bridge.receive(mode === 'direct' ? record : { ...msg('理解并处理一下这个需求。', 'reply'), replyToMessageId: 'record' });
  expect(f.runs).toHaveLength(2);
  expect(f.runs[0].messages).toHaveLength(1);
  expect(f.runs[1].messages?.[0].text).toContain('Place the product photo first.');
  expect(f.runs[1].messages?.[0].text).toContain('Use a portrait composition.');
  expect(importImages).toHaveBeenCalledWith(f.library(), f.runs[1].projectId, record);
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ contextAssetIds: Array.from({ length: 12 }, (_, index) => 'asset-' + index) }));
});

it.each(['direct', 'quoted'])('reports the resource limit explicitly for an oversized %s record', async mode => {
  const f = await fixture(); const events: AgentDiagnostic[] = [];
  const record = { ...msg('Customer requirements', 'record'), rawContentType: 'merge_forward', resources: Array.from({ length: 51 }, (_, index) => ({ type: 'image', fileKey: 'image-' + index })) };
  const bridge = createFeishuAgentBridge({ ...f.dependencies, readMessage: async () => record, onDiagnostic: event => { events.push(event); } });
  await bridge.receive(mode === 'direct' ? record : { ...msg('Use this record', 'reply'), replyToMessageId: 'record' });
  expect(f.calls()).toBe(0);
  expect(f.imported()).toBe(0);
  expect(f.projects).toHaveLength(1);
  expect(f.messages.at(-1)).toContain('50');
  expect(f.messages.at(-1)).toContain('分段');
  expect(f.messages.at(-1)).not.toContain('权限');
  expect(events.some(event => event.reason === 'REFERENCE_RESOURCE_LIMIT')).toBe(true);
});

it('reports an oversized reference image before any model task starts and logs a sanitized failure code', async () => {
  const f = await fixture(); const events: AgentDiagnostic[] = [];
  const bridge = createFeishuAgentBridge({ ...f.dependencies,
    importImages: async () => { throw new Error('FEISHU_IMAGE_TOO_LARGE'); },
    onDiagnostic: event => { events.push(event); },
  });
  await bridge.receive({ ...msg('Use this image'), resources: [{ type: 'image', fileKey: 'image' }] });
  expect(f.calls()).toBe(0);
  expect(f.messages.at(-1)).toContain('压缩');
  expect(f.messages.at(-1)).not.toContain('权限');
  expect(events).toContainEqual(expect.objectContaining({ event: 'feishu.message.failed', projectId: f.projects.at(-1)?.projectId, error: { code: 'FEISHU_IMAGE_TOO_LARGE' } }));
});

const interactionFixture = async () => {
  const f = await fixture();
  await f.bridge.receive(msg('Create a poster', 'interaction-start'));
  const run = f.runs[0];
  const step = { id: 'rights-step', tool: 'remove-watermark', params: { assetId: 'asset' }, state: 'pending', dependsOn: [], attempt: 0 };
  Object.assign(run, { state: 'waiting-approval', steps: [step], approvals: [{ id: 'approval-rights', kind: 'tool', stepId: step.id, fingerprint: JSON.stringify({ revision: run.revision, id: step.id, tool: step.tool, params: step.params }), reason: 'AGENT_WATERMARK_RIGHTS_REQUIRED', state: 'pending', createdAt: '2026-12-14T00:00:00Z' }] });
  const approve = vi.fn(async (_run: string, _approval: string, allowed = true) => { run.approvals[0].state = allowed ? 'approved' : 'rejected'; run.state = allowed ? 'running' : 'paused'; return run; });
  const provideInput = vi.fn(async () => { run.state = 'running'; return run; });
  const acceptStep = vi.fn(async () => { run.steps[0].acceptance = { status: 'passed', checks: [] }; return run; });
  Object.assign(f.runtime, { approve, provideInput, acceptStep });
  let sent = 0;
  const dependencies = { ...f.dependencies, sendText: async (_chat: string, text: string) => { f.messages.push(text); return 'interaction-prompt-' + ++sent; } };
  const bridge = createFeishuAgentBridge(dependencies); bridges.push(bridge);
  await bridge.onRunChanged(run);
  return { ...f, dependencies, bridge, run, approve, provideInput, acceptStep };
};

it('delivers project-labeled actionable approval prompts and invokes the same approve/reject backend once', async () => {
  const f = await interactionFixture();
  expect(f.messages.join('\n')).toContain('确认 ');
  expect(f.messages.join('\n')).toContain('拒绝 ');
  await f.bridge.receive(msg('确认', 'owner-confirm'));
  expect(f.approve).toHaveBeenCalledWith(f.run.id, 'approval-rights', true);
  await createFeishuAgentBridge(f.dependencies).receive(msg('确认', 'owner-confirm'));
  expect(f.approve).toHaveBeenCalledTimes(1);
  const rejected = await interactionFixture();
  await rejected.bridge.receive(msg('拒绝', 'owner-reject'));
  expect(rejected.approve).toHaveBeenCalledWith(rejected.run.id, 'approval-rights', false);
});

it('ignores other owners and never authorizes a forwarded or quoted confirmation', async () => {
  const f = await interactionFixture();
  await f.bridge.receive(msg('确认', 'other-confirm', 'intruder'));
  await f.bridge.receive({ ...msg('确认', 'forward-confirm'), rawContentType: 'merge_forward' });
  await f.bridge.receive(msg('他说“确认”', 'quoted-confirm'));
  expect(f.approve).not.toHaveBeenCalled();
});

it('uses durable prompt reply links across restart and refuses stale prompt replies', async () => {
  const f = await interactionFixture();
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  expect(prompt.messageId).toBeTruthy();
  const restarted = createFeishuAgentBridge(f.dependencies);
  await restarted.receive({ ...msg('确认', 'after-restart'), replyToMessageId: prompt.messageId });
  expect(f.approve).toHaveBeenCalledTimes(1);
  f.run.approvals = [{ ...f.run.approvals[0], id: 'approval-new', state: 'pending' }]; f.run.state = 'waiting-approval';
  await restarted.onRunChanged(f.run);
  await restarted.receive({ ...msg('确认', 'stale-reply'), replyToMessageId: prompt.messageId });
  await restarted.receive(msg('确认 ' + prompt.token, 'stale-token'));
  expect(f.approve).toHaveBeenCalledTimes(1);
  expect(f.messages.join('\n')).toContain('已失效');
});

it('asks for a target when multiple approvals are pending and accepts an explicit token', async () => {
  const f = await interactionFixture();
  f.run.approvals.push({ ...f.run.approvals[0], id: 'approval-other' });
  await f.bridge.onRunChanged(f.run);
  await f.bridge.receive(msg('确认', 'ambiguous'));
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.messages.at(-1)).toContain('多个');
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  await f.bridge.receive(msg('确认 ' + prompt.token, 'explicit-token'));
  expect(f.approve).toHaveBeenCalledWith(f.run.id, 'approval-rights', true);
});

it('rejects changed approval fingerprints, cross-chat prompts and expired run scopes', async () => {
  const f = await interactionFixture();
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  await f.bridge.receive({ ...msg('确认 ' + prompt.token, 'cross-chat'), chatId: 'other-chat' });
  f.run.steps[0].params.assetId = 'changed';
  await f.bridge.receive(msg('确认 ' + prompt.token, 'changed-params'));
  expect(f.approve).not.toHaveBeenCalled();
  f.run.steps[0].params.assetId = 'asset'; f.run.libraryId = 'another-library';
  await f.bridge.receive(msg('确认 ' + prompt.token, 'wrong-library'));
  expect(f.approve).not.toHaveBeenCalled();
});

it('forwards validated JSON input patches to provideInput and does not guess patches from ordinary chat', async () => {
  const f = await interactionFixture();
  f.run.approvals = []; f.run.state = 'waiting-input'; f.run.steps[0].state = 'waiting-input';
  await f.bridge.onRunChanged(f.run);
  const prompt = (await f.store.load()).bindings[0].interactions!.find(entry => entry.kind === 'input')!;
  await f.bridge.receive({ ...msg('Use this mask', 'ordinary-input'), replyToMessageId: prompt.messageId });
  expect(f.provideInput).not.toHaveBeenCalled();
  expect(f.messages.at(-1)).toContain('JSON');
  await f.bridge.receive(msg('输入 ' + prompt.token + ' {"maskAssetId":"mask-id"}', 'structured-input'));
  expect(f.provideInput).toHaveBeenCalledWith(f.run.id, 'rights-step', { maskAssetId: 'mask-id' });
});

it('forwards ordinary clarification replies to the exact run without model project routing', async () => {
  const f = await interactionFixture();
  f.run.approvals = []; f.run.steps = []; f.run.state = 'waiting-input'; f.run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION';
  await f.bridge.onRunChanged(f.run);
  const prompt = (await f.store.load()).bindings[0].interactions!.find(entry => entry.kind === 'clarification')!;
  const calls = f.calls();
  await createFeishuAgentBridge(f.dependencies).receive({ ...msg('Use a square canvas', 'clarification-reply'), replyToMessageId: prompt.messageId });
  expect(f.calls()).toBe(calls + 1);
  expect(f.run.messages!.at(-1)?.text).toBe('Use a square canvas');
});

it('forwards explicit acceptance to acceptStep and rejects malformed structured input', async () => {
  const f = await interactionFixture();
  f.run.approvals = []; f.run.state = 'partial'; f.run.steps[0].tool = 'inspect-image'; f.run.steps[0].state = 'completed'; f.run.steps[0].acceptance = { status: 'unverified', checks: [] };
  await f.bridge.onRunChanged(f.run);
  const prompt = (await f.store.load()).bindings[0].interactions!.find(entry => entry.kind === 'acceptance')!;
  await f.bridge.receive(msg('验收 ' + prompt.token, 'accept-result'));
  expect(f.acceptStep).toHaveBeenCalledWith(f.run.id, 'rights-step');
  await f.bridge.receive(msg('输入 ' + prompt.token + ' {"__proto__":{}}', 'bad-json-input'));
  expect(f.provideInput).not.toHaveBeenCalled();
});

it('keeps progress and stop commands usable when replying to an approval prompt', async () => {
  const f = await interactionFixture();
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  await f.bridge.receive({ ...msg('进度', 'prompt-progress'), replyToMessageId: prompt.messageId });
  expect(f.messages.at(-1)).toContain('需要确认');
  await f.bridge.receive({ ...msg('停止', 'prompt-stop'), replyToMessageId: prompt.messageId });
  expect(f.run.state).toBe('stopped');
  expect(f.approve).not.toHaveBeenCalled();
});

it('requires a target even if a second pending approval prompt has not yet been delivered', async () => {
  const f = await interactionFixture();
  f.run.approvals.push({ ...f.run.approvals[0], id: 'approval-unsent' });
  await f.bridge.receive(msg('确认', 'unsent-ambiguous'));
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.messages.at(-1)).toContain('多个');
});

it('does not repeat an uncertain approval action even under a fresh message id after restart', async () => {
  const f = await interactionFixture();
  const approve = vi.fn(async () => { throw new Error('connection-lost'); }); Object.assign(f.runtime, { approve });
  await f.bridge.receive(msg('确认', 'uncertain-approval'));
  await createFeishuAgentBridge(f.dependencies).receive(msg('确认', 'uncertain-approval-retry'));
  expect(approve).toHaveBeenCalledTimes(1);
  expect((await f.store.load()).bindings[0].interactions![0].status).toBe('consumed');
});

it('ignores a saved prompt after its bound owner changes', async () => {
  const f = await interactionFixture();
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  await f.store.update(state => { state.ownerId = 'new-owner'; });
  await f.bridge.receive(msg('确认 ' + prompt.token, 'new-owner-old-prompt', 'new-owner'));
  expect(f.approve).not.toHaveBeenCalled();
});

it('uses the production runtime approval transition and local tool validation without paid providers', async () => {
  const { createAgentRunRuntime } = await import('../../features/agent/run-runtime');
  const f = await interactionFixture();
  const execute = vi.fn(async () => ({ summary: 'local result' }));
  const runtime = createAgentRunRuntime({ persist: async () => undefined, tools: [{ name: 'local-tool', approval: 'LOCAL_CONFIRM_REQUIRED', validate: params => params.allowed === true, execute }] });
  const submitted = await runtime.submit({ libraryId: 'library', projectId: f.run.projectId, goal: 'local-only action', steps: [{ id: 'local-step', tool: 'local-tool', params: { allowed: true }, dependsOn: [] }] });
  await runtime.flush();
  expect(runtime.get(submitted.id)?.state).toBe('waiting-approval');
  expect(execute).not.toHaveBeenCalled();
  await f.store.update(state => { state.bindings[0].runId = submitted.id; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getRuntime: async () => runtime }); bridges.push(bridge);
  await bridge.onRunChanged(runtime.get(submitted.id)!);
  await bridge.receive(msg('确认', 'production-confirm'));
  await runtime.flush();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(runtime.get(submitted.id)?.approvals[0].state).toBe('approved');
  expect(runtime.get(submitted.id)?.state).toBe('completed');
  await runtime.shutdown();
});

it('does not let a prompt token cross an established project thread', async () => {
  const f = await interactionFixture();
  const prompt = (await f.store.load()).bindings[0].interactions![0];
  f.projects.push({ projectId: 'other-project', name: 'Other project' });
  await f.store.update(state => { state.bindings.push({ chatId: 'chat', libraryId: 'library', projectId: 'other-project', runId: 'other-run', active: false, sentKeys: [], threadIds: ['other-thread'] }); });
  await f.bridge.receive({ ...msg('确认 ' + prompt.token, 'wrong-project-thread'), threadId: 'other-thread' });
  expect(f.approve).not.toHaveBeenCalled();
});

it('reports backend input validation errors and offers a fresh parameter prompt without replaying the event', async () => {
  const f = await interactionFixture();
  f.run.approvals = []; f.run.state = 'waiting-input'; f.run.steps[0].state = 'waiting-input';
  const provideInput = vi.fn(async (_run: string, _step: string, patch: Record<string, unknown>) => {
    if (patch.maskAssetId !== 'valid-mask') { f.run.state = 'paused'; throw new Error('AGENT_TOOL_PARAMS_INVALID'); }
    f.run.state = 'running'; f.run.steps[0].state = 'pending'; return f.run;
  }); Object.assign(f.runtime, { provideInput });
  await f.bridge.onRunChanged(f.run);
  const prompt = (await f.store.load()).bindings[0].interactions!.find(entry => entry.kind === 'input')!;
  await f.bridge.receive(msg('输入 ' + prompt.token + ' {"maskAssetId":"invalid"}', 'backend-invalid-input'));
  expect(f.messages.join('\n')).toContain('参数未通过');
  const freshPrompt = (await f.store.load()).bindings[0].interactions!.filter(entry => entry.kind === 'input').at(-1)!;
  await f.bridge.receive(msg('输入 ' + freshPrompt.token + ' {"maskAssetId":"valid-mask"}', 'backend-valid-input'));
  expect(provideInput).toHaveBeenCalledTimes(2);
  expect(f.run.state).toBe('running');
});

it('resumes unknown-result tasks through runtime guards and still requires explicit retry approval', async () => {
  const { createAgentRunRuntime } = await import('../../features/agent/run-runtime');
  const f = await interactionFixture();
  const execute = vi.fn(async () => ({ summary: 'local simulated paid result' }));
  const tools = [{ name: 'local-tool', paid: true, validate: () => true, execute }];
  const original = createAgentRunRuntime({ persist: async () => undefined, tools });
  const submitted = await original.submit({ libraryId: 'library', projectId: f.run.projectId, goal: 'local test', steps: [{ id: 'local-step', tool: 'local-tool', params: {}, dependsOn: [] }] });
  await original.flush(); const saved = original.get(submitted.id)!; await original.shutdown();
  saved.state = 'paused'; saved.steps[0].state = 'unknown'; saved.approvals = []; execute.mockClear();
  const runtime = createAgentRunRuntime({ persist: async () => undefined, tools, initialRuns: [saved] });
  await f.store.update(state => { state.bindings[0].runId = saved.id; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, getRuntime: async () => runtime }); bridges.push(bridge);
  await bridge.receive(msg('继续', 'resume-unknown'));
  await runtime.flush();
  expect(runtime.get(saved.id)?.state).toBe('waiting-approval');
  expect(execute).not.toHaveBeenCalled();
  await bridge.onRunChanged(runtime.get(saved.id)!);
  expect(f.messages.join('\n')).toContain('可能再次收费');
  await bridge.receive(msg('确认', 'confirm-unknown-retry'));
  await runtime.flush();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(runtime.get(saved.id)?.approvals.find(entry => entry.kind === 'retry-unknown')?.state).toBe('approved');
  await runtime.shutdown();
});

it.each(['tool', 'retry-unknown'] as const)('requires completed %s approval notification delivery before unqualified or named confirmation', async kind => {
  const f = await interactionFixture();
  f.run.approvals[0].id = 'approval-stalled'; f.run.approvals[0].kind = kind;
  let release!: () => void; let started!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const sending = new Promise<void>(resolve => { started = resolve; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, sendText: async (chatId, text) => {
    if (text.includes('请回复本条消息，发送“确认”或“拒绝”')) { started(); await blocked; }
    return f.dependencies.sendText(chatId, text);
  } }); bridges.push(bridge);
  const originalApprove = f.approve.getMockImplementation()!;
  let acted!: () => void; const action = new Promise<void>(resolve => { acted = resolve; });
  f.approve.mockImplementation(async (...args) => { const changed = await originalApprove(...args); acted(); return changed; });
  const delivery = bridge.onRunChanged(f.run);
  await sending; let receiving: Promise<unknown> | undefined;
  try {
    for (const [index, target] of ['', f.run.projectId, f.run.id].entries()) {
      receiving = bridge.receive(msg('确认' + (target ? ' ' + target : ''), 'stalled-confirm-' + index));
      await Promise.race([receiving, action]);
      expect(f.approve).not.toHaveBeenCalled();
    }
  } finally { release(); await delivery; await receiving; }
  await bridge.receive(msg('确认', 'after-delivery-confirm'));
  expect(f.approve).toHaveBeenCalledWith(f.run.id, 'approval-stalled', true);
});

it('permits an explicit valid prompt token after delivery failed without inferring an unseen approval', async () => {
  const f = await interactionFixture(); f.run.approvals[0].id = 'approval-failed-delivery';
  const bridge = createFeishuAgentBridge({ ...f.dependencies, sendText: async (chatId, text) => {
    if (text.includes('请回复本条消息，发送“确认”或“拒绝”')) throw new Error('FEISHU_SEND_FAILED');
    return f.dependencies.sendText(chatId, text);
  } }); bridges.push(bridge);
  await expect(bridge.onRunChanged(f.run)).rejects.toThrow('FEISHU_SEND_FAILED');
  await bridge.receive(msg('确认', 'failed-delivery-plain'));
  expect(f.approve).not.toHaveBeenCalled();
  const prompt = (await f.store.load()).bindings[0].interactions!.at(-1)!;
  expect(prompt.messageId).toBeUndefined();
  await bridge.receive(msg('确认 ' + prompt.token, 'failed-delivery-explicit-token'));
  expect(f.approve).toHaveBeenCalledWith(f.run.id, 'approval-failed-delivery', true);
});

it.each(['clarification', 'input'])('routes an unlinked independent brief to a new project while another project awaits %s', async kind => {
  const f = await interactionFixture(); f.run.approvals = []; if (kind === 'clarification') f.run.steps = []; else f.run.steps[0].state = 'waiting-input'; f.run.state = 'waiting-input'; f.run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION';
  await f.bridge.onRunChanged(f.run);
  const routeMessage = vi.fn(async () => ({ action: 'new' as const, name: 'Project B' }));
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage }); bridges.push(bridge);
  const count = f.run.messages!.length;
  await bridge.receive(msg('Create an unrelated brand identity for a new bakery', 'new-independent-brief'));
  expect(routeMessage).toHaveBeenCalledTimes(1);
  expect(f.projects.at(-1)?.name).toBe('Project B');
  expect(f.runs).toHaveLength(2);
  expect(f.run.messages).toHaveLength(count);
  expect(f.runs[1].messages![0].text).toBe('Create an unrelated brand identity for a new bakery');
});

it('consumes an ordinary clarification only in its associated task thread', async () => {
  const f = await interactionFixture(); f.run.approvals = []; f.run.steps = []; f.run.state = 'waiting-input'; f.run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION';
  await f.bridge.onRunChanged(f.run);
  await f.store.update(state => { state.bindings[0].threadIds = ['clarification-thread']; });
  const routeMessage = vi.fn(async () => ({ action: 'new' as const, name: 'Unexpected project' }));
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage }); bridges.push(bridge);
  await bridge.receive({ ...msg('Use a square canvas', 'thread-associated-answer'), threadId: 'clarification-thread' });
  expect(routeMessage).not.toHaveBeenCalled();
  expect(f.runs).toHaveLength(1);
  expect(f.run.messages!.at(-1)?.text).toBe('Use a square canvas');
});

it('counts undelivered pending approvals within a named project before choosing a delivered prompt', async () => {
  const f = await interactionFixture(); f.run.approvals.push({ ...f.run.approvals[0], id: 'approval-undelivered-sibling' });
  await f.bridge.receive(msg('确认 ' + f.run.projectId, 'named-project-ambiguous'));
  expect(f.approve).not.toHaveBeenCalled();
  expect(f.messages.at(-1)).toContain('多个');
});

it('recognizes a durable sent key as completed delivery when the transport returned no message id', async () => {
  const f = await interactionFixture(); f.run.approvals[0].id = 'approval-no-message-id';
  const dependencies = { ...f.dependencies, sendText: async (_chat: string, text: string) => { f.messages.push(text); } };
  const bridge = createFeishuAgentBridge(dependencies); bridges.push(bridge);
  await bridge.onRunChanged(f.run);
  const saved = (await f.store.load()).bindings[0]; const prompt = saved.interactions!.at(-1)!;
  expect(prompt.messageId).toBeUndefined();
  expect(saved.sentKeys).toContain('interaction:' + prompt.token);
  await createFeishuAgentBridge(dependencies).receive(msg('确认', 'sent-key-confirm-after-restart'));
  expect(f.approve).toHaveBeenCalledWith(f.run.id, 'approval-no-message-id', true);
});

it('uses semantic project routing for an unlinked natural follow-up to an existing clarification', async () => {
  const f = await interactionFixture(); f.run.approvals = []; f.run.steps = []; f.run.state = 'waiting-input';
  await f.bridge.onRunChanged(f.run);
  const routeMessage = vi.fn(async () => ({ action: 'continue' as const, projectId: f.run.projectId }));
  const bridge = createFeishuAgentBridge({ ...f.dependencies, routeMessage }); bridges.push(bridge);
  await bridge.receive(msg('Use a square canvas for that poster', 'semantic-natural-follow-up'));
  expect(routeMessage).toHaveBeenCalledTimes(1);
  expect(f.runs).toHaveLength(1);
  expect(f.run.messages!.at(-1)?.text).toBe('Use a square canvas for that poster');
});

it('does not infer an ordinary thread answer to an undelivered clarification prompt', async () => {
  const f = await interactionFixture(); f.run.approvals = []; f.run.steps = []; f.run.state = 'waiting-input'; f.run.pauseReason = 'AGENT_DELIVERY_CLARIFICATION';
  await f.store.update(state => { state.bindings[0].threadIds = ['undelivered-clarification-thread']; });
  const bridge = createFeishuAgentBridge({ ...f.dependencies, sendText: async (chatId, text) => {
    if (text.includes('请直接回复本条消息')) throw new Error('FEISHU_SEND_FAILED');
    return f.dependencies.sendText(chatId, text);
  } }); bridges.push(bridge);
  await expect(bridge.onRunChanged(f.run)).rejects.toThrow('FEISHU_SEND_FAILED');
  const calls = f.calls();
  await bridge.receive({ ...msg('Use a square canvas', 'undelivered-thread-answer'), threadId: 'undelivered-clarification-thread' });
  expect(f.calls()).toBe(calls);
});
