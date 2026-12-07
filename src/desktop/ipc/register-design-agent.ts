import type { BrowserWindow } from 'electron';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import { isAgentIdentifier, isAgentParams } from '../../features/agent/run-model';
import { isDrawingImageCount } from '../../features/agent/drawing-count';
import { isProjectGenerationRatio } from '../../features/projects/size';
import type { AgentExportDirectory, AgentMemoryControl, AgentMessageInput, AgentRunControl, AgentSettings } from '../../platform/agent-contracts';
import type { ProjectMemoryEntry, ProjectMemoryScope } from '../../features/agent/project-memory';
import type { EvidenceSource } from '../../features/agent/evidence';
import { isAgentSettings } from '../storage/agent-settings';
import { isTrustedProjectLibraryRequest } from './workspace';
import { designAgentChannels as channels } from './design-agent-channels';

type Service = { runtime: AgentRunRuntime; listMemory: (scope: ProjectMemoryScope) => Promise<ProjectMemoryEntry[]>; updateMemory: (input: AgentMemoryControl) => Promise<ProjectMemoryEntry[]>; listEvidence: (runId: string) => Promise<EvidenceSource[]> };
export const registerDesignAgentHandlers = (options: {
  ipc: { handle: (channel: string, listener: (...args: unknown[]) => unknown) => unknown };
  getWindow: () => BrowserWindow | null;
  getTrustedUrl: () => string | null;
  getLibrary: () => ProjectLibraryHandle | null;
  projectExists: (library: ProjectLibraryHandle, id: string) => Promise<boolean>;
  resolveService: (library: ProjectLibraryHandle) => Promise<Service>;
  validateAssets?: (library: ProjectLibraryHandle, scope: ProjectMemoryScope, assetIds: string[]) => Promise<boolean>;
  loadSettings: () => Promise<AgentSettings>;
  saveSettings: (settings: AgentSettings) => Promise<boolean>;
  chooseExport: (library: ProjectLibraryHandle, projectId: string) => Promise<AgentExportDirectory | null>;
  openExternal?: (url: string) => Promise<void>;
}) => {
  const messages = new WeakMap<ProjectLibraryHandle, Map<string, Promise<unknown>>>();
  const trusted = (event: unknown) => {
    const window = options.getWindow(); const url = options.getTrustedUrl();
    return Boolean(window && url && isTrustedProjectLibraryRequest(event as never, window, url));
  };
  const context = async (event: unknown, input: unknown, write = false) => {
    if (!trusted(event) || !input || typeof input !== 'object' || Array.isArray(input)) return null;
    const value = input as Record<string, unknown>;
    const library = options.getLibrary();
    if (!library || value.libraryId !== library.library.libraryId || !isAgentIdentifier(value.projectId) || write && library.library.openMode !== 'writable') return null;
    if (!await options.projectExists(library, value.projectId) || options.getLibrary() !== library) return null;
    return { library, value, scope: { libraryId: library.library.libraryId, projectId: value.projectId } };
  };
  options.ipc.handle(channels.settingsLoad, (event) => trusted(event) ? options.loadSettings() : null);
  options.ipc.handle(channels.settingsSave, (event, input) => trusted(event) && isAgentSettings(input) ? options.saveSettings(input) : false);
  options.ipc.handle(channels.list, async (event, input) => {
    let ctx;
    try { ctx = await context(event, input); }
    catch (error) {
      // Old projects have no supported Agent activity. A background read must not
      // turn this known format boundary into an unhandled Electron IPC failure.
      if (error instanceof Error && error.message === 'DOCUMENT_SCHEMA_REMOVED') return [];
      throw error;
    }
    return ctx ? (await options.resolveService(ctx.library)).runtime.list(ctx.scope.projectId) : null;
  });
  options.ipc.handle(channels.submit, async (event, input) => {
    const ctx = await context(event, input, true);
    if (!ctx || typeof ctx.value.goal !== 'string' || !ctx.value.goal.trim() || ctx.value.goal.length > 12000 || Object.keys(ctx.value).some((key) => !['libraryId', 'projectId', 'goal'].includes(key)) || !(await options.loadSettings()).enabled) return null;
    return (await options.resolveService(ctx.library)).runtime.submit({ ...ctx.scope, goal: ctx.value.goal });
  });
  options.ipc.handle(channels.message, async (event, input) => {
    const ctx = await context(event, input, true);
    if (!ctx || typeof ctx.value.message !== 'string' || !ctx.value.message.trim() || ctx.value.message.length > 12000 || Object.keys(ctx.value).some((key) => !['libraryId', 'projectId', 'message', 'assetIds', 'runId', 'preferences'].includes(key)) || ctx.value.runId !== undefined && !isAgentIdentifier(ctx.value.runId)) return null;
    if (ctx.value.assetIds !== undefined && (!Array.isArray(ctx.value.assetIds) || ctx.value.assetIds.length > 8 || !ctx.value.assetIds.every(isAgentIdentifier) || new Set(ctx.value.assetIds).size !== ctx.value.assetIds.length)) return null;
    const preferences = ctx.value.preferences;
    if (preferences !== undefined && (!preferences || typeof preferences !== 'object' || Array.isArray(preferences) || Object.keys(preferences).some((key) => !['imageCount', 'generationRatio'].includes(key)) || 'imageCount' in preferences && !isDrawingImageCount(preferences.imageCount) || 'generationRatio' in preferences && !isProjectGenerationRatio(preferences.generationRatio))) return null;
    const value = structuredClone(ctx.value) as unknown as AgentMessageInput;
    const queues = messages.get(ctx.library) ?? new Map<string, Promise<unknown>>();
    messages.set(ctx.library, queues);
    const pending = (queues.get(ctx.scope.projectId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const current = await context(event, value, true);
      if (!current || current.library !== ctx.library) return null;
      if (value.assetIds?.length) {
        try { if (!options.validateAssets || !await options.validateAssets(ctx.library, ctx.scope, value.assetIds)) return null; }
        catch { return null; }
      }
      const service = await options.resolveService(ctx.library);
      const verified = await context(event, value, true);
      if (!verified || verified.library !== ctx.library) return null;
      const run = value.runId ? service.runtime.get(value.runId) : service.runtime.list(ctx.scope.projectId).find((entry) => entry.libraryId === ctx.scope.libraryId && ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(entry.state));
      if (value.runId && (!run || run.libraryId !== ctx.scope.libraryId || run.projectId !== ctx.scope.projectId || run.state === 'stopped')) return null;
      if (run) return value.preferences ? service.runtime.sendMessage(run.id, value.message, value.assetIds, value.preferences) : service.runtime.sendMessage(run.id, value.message, value.assetIds);
      return service.runtime.submit({ ...ctx.scope, goal: value.message, ...(value.assetIds ? { contextAssetIds: value.assetIds } : {}), ...(value.preferences ? { preferences: value.preferences } : {}) });
    });
    queues.set(ctx.scope.projectId, pending);
    try { return await pending; }
    finally { if (queues.get(ctx.scope.projectId) === pending) queues.delete(ctx.scope.projectId); }
  });
  options.ipc.handle(channels.control, async (event, input) => {
    const ctx = await context(event, input, true);
    if (!ctx || !isAgentIdentifier(ctx.value.runId)) return null;
    const service = await options.resolveService(ctx.library);
    const run = service.runtime.get(ctx.value.runId);
    if (!run || run.libraryId !== ctx.scope.libraryId || run.projectId !== ctx.scope.projectId) return null;
    const value = ctx.value as unknown as AgentRunControl;
    if (value.action === 'pause') return service.runtime.pause(run.id);
    if (value.action === 'resume') return service.runtime.resume(run.id);
    if (value.action === 'stop') return service.runtime.stop(run.id);
    if ((value.action === 'approve' || value.action === 'reject') && isAgentIdentifier(value.approvalId)) return service.runtime.approve(run.id, value.approvalId, value.action === 'approve');
    if (value.action === 'goal' && typeof value.goal === 'string') return service.runtime.updateGoal(run.id, value.goal);
    if (value.action === 'budget' && value.budget && isAgentParams(value.budget)) return service.runtime.adjustBudget(run.id, value.budget);
    if (value.action === 'input' && isAgentIdentifier(value.stepId) && isAgentParams(value.params)) return service.runtime.provideInput(run.id, value.stepId, value.params);
    if (value.action === 'accept' && isAgentIdentifier(value.stepId)) return service.runtime.acceptStep(run.id, value.stepId);
    return null;
  });
  options.ipc.handle(channels.memoryList, async (event, input) => { const ctx = await context(event, input); return ctx ? (await options.resolveService(ctx.library)).listMemory(ctx.scope) : null; });
  options.ipc.handle(channels.memoryUpdate, async (event, input) => {
    const ctx = await context(event, input, true);
    if (!ctx || !isAgentIdentifier(ctx.value.id) || !['confirm', 'delete', 'update'].includes(String(ctx.value.action)) || ctx.value.text !== undefined && (typeof ctx.value.text !== 'string' || ctx.value.text.length > 12000) || ctx.value.status !== undefined && !['active', 'inactive'].includes(String(ctx.value.status))) return null;
    return (await options.resolveService(ctx.library)).updateMemory({ ...ctx.scope, id: ctx.value.id, action: ctx.value.action as AgentMemoryControl['action'], ...(ctx.value.text !== undefined ? { text: ctx.value.text as string } : {}), ...(ctx.value.status ? { status: ctx.value.status as 'active' | 'inactive' } : {}) });
  });
  options.ipc.handle(channels.evidence, async (event, input) => {
    const ctx = await context(event, input);
    if (!ctx || !isAgentIdentifier(ctx.value.runId)) return null;
    const service = await options.resolveService(ctx.library); const run = service.runtime.get(ctx.value.runId);
    return run?.projectId === ctx.scope.projectId && run.libraryId === ctx.scope.libraryId ? service.listEvidence(run.id) : null;
  });
  options.ipc.handle(channels.chooseExport, async (event, input) => { const ctx = await context(event, input, true); return ctx ? options.chooseExport(ctx.library, ctx.scope.projectId) : null; });
  options.ipc.handle(channels.evidenceOpen, async (event, input) => {
    const ctx = await context(event, input);
    if (!ctx || !isAgentIdentifier(ctx.value.runId) || !isAgentIdentifier(ctx.value.evidenceId) || !options.openExternal) return false;
    const service = await options.resolveService(ctx.library); const run = service.runtime.get(ctx.value.runId);
    if (!run || run.projectId !== ctx.scope.projectId || run.libraryId !== ctx.scope.libraryId) return false;
    const source = (await service.listEvidence(run.id)).find((entry) => entry.id === ctx.value.evidenceId);
    if (!source) return false;
    try { const url = new URL(source.url); if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false; await options.openExternal(url.href); return true; } catch { return false; }
  });
};
