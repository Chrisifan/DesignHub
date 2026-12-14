// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { AgentRun } from '../../features/agent/run-model';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { createFeishuStateStore } from '../storage/feishu-state';
import { createFeishuAgentBridge, type FeishuInboundMessage } from './feishu-agent-bridge';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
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
  const bridge = createFeishuAgentBridge(dependencies);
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
