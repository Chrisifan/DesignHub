import { createHash } from 'node:crypto';
import type { AgentDiagnostic } from '../../features/agent/diagnostics';
import type { AgentRun } from '../../features/agent/run-model';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { FeishuConnectionStatus } from '../../platform/feishu-contracts';
import type { ProjectChange } from '../../platform/contracts';
import type { SystemCredentialStore } from '../security/credentials';
import { createAssetStore } from '../storage/asset-store';
import { createProjectStore } from '../storage/project-store';
import { createFeishuStateStore } from '../storage/feishu-state';
import type { FeishuRouteDecision, FeishuRouteInput } from './feishu-message-router';
import { createFeishuAgentBridge } from './feishu-agent-bridge';
import { createFeishuConnection } from './feishu-connection';
import { prepareFeishuReferenceImage } from './feishu-reference-image';

type Options = {
  directory: string; credentials: SystemCredentialStore;
  getLibrary: () => ProjectLibraryHandle | null;
  getRuntime: (library: ProjectLibraryHandle) => Promise<AgentRunRuntime>;
  openExternal: (url: string) => Promise<void>;
  onDiagnostic?: (event: AgentDiagnostic) => void | Promise<void>;
  routeMessage?: (input: FeishuRouteInput) => Promise<FeishuRouteDecision>;
  onProjectChanged?: (change: ProjectChange) => void;
  onChanged: (status: FeishuConnectionStatus) => void;
  runGuarded: <T>(operation: () => Promise<T>) => Promise<T>;
};
export const createFeishuLocalAgent = (options: Options) => {
  const store = createFeishuStateStore(options.directory);
  const check = (library: ProjectLibraryHandle) => {
    if (!connection.isConnected() || options.getLibrary() !== library || library.library.openMode !== 'writable') throw new Error('FEISHU_LIBRARY_CHANGED');
  };
  const transport = () => { const value = connection.transport(); if (!value || !connection.isConnected()) throw new Error('FEISHU_DISCONNECTED'); return value; };
  const replay = async () => {
    const library = options.getLibrary(); if (!library || !connection.isConnected() || library.library.openMode !== 'writable') return;
    const state = await store.load();
    const bindings = state.bindings.filter((binding) => binding.libraryId === library.library.libraryId && binding.runId);
    if (!state.ownerId || !bindings.length) return;
    const runtime = await options.getRuntime(library); check(library);
    for (const binding of bindings) { const run = runtime.get(binding.runId!); if (run) { try { await bridge.onRunChanged(run); } catch { /* Another project may still have deliverable output. */ } } }
  };
  const connection = createFeishuConnection({
    store, credentials: options.credentials, onChanged: options.onChanged, openExternal: options.openExternal,
    onMessage: (message) => options.runGuarded(() => bridge.receive(message)),
    onConnected: () => { void options.runGuarded(replay).catch(() => undefined); },
  });
  const bridge = createFeishuAgentBridge({
    store, getLibrary: options.getLibrary, getProjects: createProjectStore, getRuntime: options.getRuntime,
    onDiagnostic: options.onDiagnostic, onProjectChanged: options.onProjectChanged, routeMessage: options.routeMessage,
    readMessage: async id => { const channel = transport(); const result = await channel.readMessage?.(id); if (connection.transport() !== channel || !connection.isConnected()) throw new Error('FEISHU_CONNECTION_CHANGED'); return result; },
    isConnected: connection.isConnected, getSession: connection.transport, pairingCode: connection.pairingCode, onOwnerBound: connection.ownerBound,
    sendText: async (chatId, text) => transport().sendText(chatId, text),
    sendImage: async (chatId, library, projectId, assetId) => {
      const channel = transport();
      const ensureCurrent = () => { check(library); if (connection.transport() !== channel) throw new Error('FEISHU_CONNECTION_CHANGED'); };
      ensureCurrent();
      const bytes = await createAssetStore(library).readAsset({ libraryId: library.library.libraryId, projectId, assetId });
      ensureCurrent(); if (!bytes || bytes.byteLength > 20 * 1024 * 1024) throw new Error('FEISHU_IMAGE_UNAVAILABLE');
      return channel.sendImage(chatId, Buffer.from(bytes));
    },
    importImages: async (library, projectId, message) => {
      const channel = transport();
      const ensureCurrent = () => { check(library); if (connection.transport() !== channel) throw new Error('FEISHU_CONNECTION_CHANGED'); };
      const assets = createAssetStore(library); const projects = createProjectStore(library); const ids: string[] = [];
      for (const [index, resource] of message.resources.filter((entry) => entry.type === 'image').entries()) {
        ensureCurrent();
        const bytes = await channel.downloadImage(message.messageId, resource.fileKey);
        ensureCurrent();
        const normalized = await prepareFeishuReferenceImage(bytes); ensureCurrent();
        const result = await assets.importAssets({ libraryId: library.library.libraryId, projectId, items: [{ name: 'feishu-reference-' + index + '.png', mimeType: 'image/png', data: normalized.data }] });
        ensureCurrent();
        const imported = result[0]; if (imported?.status !== 'success') throw new Error('FEISHU_IMAGE_IMPORT_FAILED');
        ids.push(imported.asset.id);
        await projects.addProjectDesigns({ libraryId: library.library.libraryId, projectId, designs: [{
          id: 'feishu-reference-' + createHash('sha256').update(message.messageId + ':' + index).digest('hex').slice(0, 32), assetId: imported.asset.id, sourceTaskId: 'feishu-reference',
          title: '飞书参考图', kind: 'reference', width: normalized.info.width, height: normalized.info.height, createdAt: new Date().toISOString(),
        }] });
      }
      if (ids.length) {
        ensureCurrent();
        try { options.onProjectChanged?.({ libraryId: library.library.libraryId, projectId }); } catch { /* The imported reference is already committed. */ }
      }
      return ids;
    },
  });
  return {
    connection,
    onRunChanged: (run: AgentRun) => options.runGuarded(() => bridge.onRunChanged(run)),
    restoreForLibrary: () => options.runGuarded(replay),
    flush: bridge.flush,
    shutdown: async () => { await connection.shutdown(); await bridge.flush(); },
  };
};
