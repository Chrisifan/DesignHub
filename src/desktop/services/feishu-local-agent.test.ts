// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { createInMemoryCredentialStore } from '../security/credentials';
import { createFeishuStateStore } from '../storage/feishu-state';
import type { FeishuInboundMessage } from './feishu-agent-bridge';
import type { createFeishuConnection } from './feishu-connection';
import { createFeishuLocalAgent } from './feishu-local-agent';

const { configure, importAssets, addDesigns } = vi.hoisted(() => ({ configure: vi.fn(), importAssets: vi.fn(), addDesigns: vi.fn() }));
vi.mock('./feishu-connection', () => ({ createFeishuConnection: configure }));
vi.mock('../storage/asset-store', () => ({ createAssetStore: () => ({ importAssets }) }));
vi.mock('../storage/project-store', () => ({ createProjectStore: () => ({
  listActiveProjects: async () => [], getProjectMetadata: async () => ({ name: 'Product poster' }),
  createProjectContainer: async () => ({ projectId: 'project' }), addProjectDesigns: addDesigns,
}) }));
const roots: string[] = [];
afterEach(async () => { vi.resetAllMocks(); await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

it('imports a valid 24 MB forwarded reference without dropping its original dimensions', async () => {
  const root = await mkdtemp(join(tmpdir(), 'feishu-large-image-')); roots.push(root);
  await createFeishuStateStore(root).update(state => { state.enabled = true; state.appId = 'cli_test'; state.ownerId = 'owner'; });
  const bytes = await sharp({ create: { width: 3000, height: 2800, channels: 3, background: '#87a4c0' } }).png({ compressionLevel: 0 }).toBuffer();
  expect(bytes.byteLength).toBeGreaterThan(24 * 1024 * 1024);
  const transport = { downloadImage: vi.fn(async () => bytes), sendText: vi.fn(async () => 'response'), sendImage: vi.fn(async () => 'response-image') };
  let incoming!: Parameters<typeof createFeishuConnection>[0]['onMessage'];
  configure.mockImplementation((options: Parameters<typeof createFeishuConnection>[0]) => {
    incoming = options.onMessage;
    return { transport: () => transport, isConnected: () => true, pairingCode: () => undefined, ownerBound: () => undefined };
  });
  importAssets.mockResolvedValue([{ status: 'success', asset: { id: 'asset-reference' } }]);
  addDesigns.mockResolvedValue(undefined);
  const library = { library: { libraryId: 'library', directory: root, openMode: 'writable', formatVersion: 1 }, close: () => undefined } as ProjectLibraryHandle;
  const submit = vi.fn(async (input: { libraryId: string; projectId: string; goal: string }) => ({ id: 'run', libraryId: input.libraryId, projectId: input.projectId, state: 'running', messages: [], steps: [], artifacts: [], revision: 0 }));
  const agent = createFeishuLocalAgent({ directory: root, credentials: createInMemoryCredentialStore(), getLibrary: () => library,
    getRuntime: async () => ({ get: () => undefined, list: () => [], submit }) as unknown as AgentRunRuntime,
    openExternal: async () => undefined, onChanged: () => undefined, runGuarded: operation => operation(),
  });
  const message: FeishuInboundMessage = { messageId: 'record', chatId: 'chat', chatType: 'p2p', senderId: 'owner', senderType: 'user', rawContentType: 'merge_forward', content: '<forwarded_messages>Use this product photo</forwarded_messages>', resources: [{ type: 'image', fileKey: 'large-image' }] };
  await incoming(message); await agent.flush();
  expect(transport.downloadImage).toHaveBeenCalledWith('record', 'large-image');
  expect(importAssets).toHaveBeenCalledOnce();
  const imported = importAssets.mock.calls[0]?.[0].items[0];
  await expect(sharp(imported.data).metadata()).resolves.toMatchObject({ width: 3000, height: 2800, format: 'png' });
  expect(addDesigns).toHaveBeenCalledWith(expect.objectContaining({ designs: [expect.objectContaining({ width: 3000, height: 2800 })] }));
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ contextAssetIds: ['asset-reference'], goal: expect.stringContaining('Use this product photo') }));
});
