import { diagnosticError, type AgentDiagnostic, type TraceContext } from '../../features/agent/diagnostics';
import type { BrowserWindow } from 'electron';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { ProjectMetadata } from '../../features/projects/metadata';
import type { AgentRunRuntime } from '../../features/agent/run-runtime';
import { isAgentIdentifier, isAgentParams, isAgentCanvasContext, isAgentRunPreferences, type AgentCanvasContext } from '../../features/agent/run-model';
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
  getProjectMetadata: (library: ProjectLibraryHandle, id: string) => Promise<Pick<ProjectMetadata, 'name' | 'automaticNamePending'> | null>;
  resolveService: (library: ProjectLibraryHandle) => Promise<Service>;
  validateAssets?: (library: ProjectLibraryHandle, scope: ProjectMemoryScope, assetIds: string[]) => Promise<boolean>;
  validateCanvas?: (library: ProjectLibraryHandle, scope: ProjectMemoryScope, canvas: AgentCanvasContext) => Promise<boolean>;
  loadSettings: () => Promise<AgentSettings>;
  saveSettings: (settings: AgentSettings) => Promise<boolean>;
  chooseExport: (library: ProjectLibraryHandle, projectId: string) => Promise<AgentExportDirectory | null>;
  openExternal?: (url: string) => Promise<void>;
  onDiagnostic?: (event: AgentDiagnostic) => void | Promise<void>;
  withDiagnosticContext?: <T>(context: TraceContext, operation: () => Promise<T>) => Promise<T>;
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
    const project = await options.getProjectMetadata(library, value.projectId);
    if (!project || options.getLibrary() !== library) return null;
    return { library, value, project, scope: { libraryId: library.library.libraryId, projectId: value.projectId } };
  };
  options.ipc.handle(channels.settingsLoad, (event) => trusted(event) ? options.loadSettings() : null);
  options.ipc.handle(channels.settingsSave, (event, input) => trusted(event) && isAgentSettings(input) ? options.saveSettings(input) : false);
  // The sidebar uses library-scoped runtime status. Conversation reads use the project-scoped handler below.
  options.ipc.handle(channels.listActivity, async (event, libraryId) => {
    const library = options.getLibrary();
    if (!trusted(event) || !library || library.library.libraryId !== libraryId) return null;
    const { runtime } = await options.resolveService(library);
    if (options.getLibrary() !== library || !trusted(event)) return null;
    return runtime.listActivity(library.library.libraryId);
  });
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
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const traceId = isAgentIdentifier(raw.traceId) ? raw.traceId : `ipc-${crypto.randomUUID()}`;
    const trace: TraceContext = { traceId, ...(isAgentIdentifier(raw.libraryId) ? { libraryId: raw.libraryId } : {}), ...(isAgentIdentifier(raw.projectId) ? { projectId: raw.projectId } : {}), ...(isAgentIdentifier(raw.runId) ? { runId: raw.runId } : {}) };
    const emit = async (name: string, details: Partial<AgentDiagnostic> = {}) => {
      try { await options.onDiagnostic?.({ ...trace, timestamp: new Date().toISOString(), event: name, ...details }); } catch { /* Logging cannot block messages. */ }
    };
    const reject = async (reason: string) => { await emit('ipc.message.rejected', { reason }); return null; };
    await emit('ipc.message.received');
    try {
      const ctx = await context(event, input, true);
      if (raw.traceId !== undefined && !isAgentIdentifier(raw.traceId)) return reject('TRACE_ID_INVALID');
      if (!ctx) return reject(!trusted(event) ? 'UNTRUSTED_SENDER' : options.getLibrary()?.library.openMode !== 'writable' ? 'WORKSPACE_READ_ONLY' : 'PROJECT_SCOPE_INVALID');
      if (typeof ctx.value.message !== 'string' || !ctx.value.message.trim() || ctx.value.message.length > 12000 || Object.keys(ctx.value).some((key) => !['libraryId', 'projectId', 'message', 'assetIds', 'runId', 'preferences', 'traceId', 'canvas'].includes(key)) || ctx.value.runId !== undefined && !isAgentIdentifier(ctx.value.runId)) return reject('MESSAGE_INVALID');
      if (ctx.value.assetIds !== undefined && (!Array.isArray(ctx.value.assetIds) || ctx.value.assetIds.length > 8 || !ctx.value.assetIds.every(isAgentIdentifier) || new Set(ctx.value.assetIds).size !== ctx.value.assetIds.length)) return reject('MESSAGE_INVALID');
      if (ctx.value.canvas !== undefined && !isAgentCanvasContext(ctx.value.canvas)) return reject('MESSAGE_INVALID');
      const preferences = ctx.value.preferences;
      if (preferences !== undefined && (!preferences || typeof preferences !== 'object' || Array.isArray(preferences) || Object.keys(preferences).some((key) => !['imageCount', 'generationRatio', 'automaticProjectName'].includes(key)) || 'imageCount' in preferences && !isDrawingImageCount(preferences.imageCount) || 'generationRatio' in preferences && !isProjectGenerationRatio(preferences.generationRatio) || 'automaticProjectName' in preferences && (typeof preferences.automaticProjectName !== 'string' || !preferences.automaticProjectName.trim() || preferences.automaticProjectName.length > 80 || /[\u0000-\u001f\u007f]/u.test(preferences.automaticProjectName)))) return reject('MESSAGE_INVALID');
      const value = structuredClone(ctx.value) as unknown as AgentMessageInput;
      const queues = messages.get(ctx.library) ?? new Map<string, Promise<unknown>>();
      messages.set(ctx.library, queues);
      const pending = (queues.get(ctx.scope.projectId) ?? Promise.resolve()).catch(() => undefined).then(async () => {
        const current = await context(event, value, true);
        if (!current || current.library !== ctx.library) return reject('WORKSPACE_CHANGED');
        if (value.assetIds?.length) {
          try { if (!options.validateAssets || !await options.validateAssets(ctx.library, ctx.scope, value.assetIds)) return reject('ASSETS_INVALID'); }
          catch { return reject('ASSETS_INVALID'); }
        }
        if (value.canvas && (!options.validateCanvas || !await options.validateCanvas(ctx.library, ctx.scope, value.canvas))) return reject('ASSETS_INVALID');
        const service = await options.resolveService(ctx.library);
        const verified = await context(event, value, true);
        if (!verified || verified.library !== ctx.library) return reject('WORKSPACE_CHANGED');
        const run = value.runId ? service.runtime.get(value.runId) : service.runtime.list(ctx.scope.projectId).find((entry) => entry.libraryId === ctx.scope.libraryId && ['running', 'paused', 'waiting-input', 'waiting-approval'].includes(entry.state));
        if (value.runId && (!run || run.libraryId !== ctx.scope.libraryId || run.projectId !== ctx.scope.projectId || run.state === 'stopped')) return reject('RUN_NOT_RESUMABLE');
        await emit('ipc.message.dispatched', { ...(run ? { runId: run.id } : {}) });
        const dispatch = async () => {
          if (run && value.canvas) return service.runtime.sendMessage(run.id, value.message, value.assetIds, value.preferences, value.traceId, value.canvas);
          if (run && value.traceId) return service.runtime.sendMessage(run.id, value.message, value.assetIds, value.preferences, value.traceId);
          if (run) return value.preferences ? service.runtime.sendMessage(run.id, value.message, value.assetIds, value.preferences) : service.runtime.sendMessage(run.id, value.message, value.assetIds);
          const namingPreference = { automaticProjectName: verified.project.name };
          const preferences = verified.project.automaticNamePending && isAgentRunPreferences(namingPreference)
            ? { ...value.preferences, ...namingPreference }
            : value.preferences;
          return service.runtime.submit({ ...ctx.scope, goal: value.message, ...(value.canvas ? { canvas: value.canvas } : {}), ...(value.traceId ? { messageId: value.traceId } : {}), ...(value.assetIds ? { contextAssetIds: value.assetIds } : {}), ...(preferences ? { preferences } : {}) });
        };
        const result = options.withDiagnosticContext ? await options.withDiagnosticContext(trace, dispatch) : await dispatch();
        await emit('ipc.message.accepted', { runId: result.id, messageId: result.messages?.at(-1)?.id });
        return result;
      });
      queues.set(ctx.scope.projectId, pending);
      await emit('ipc.message.queued');
      try { return await pending; }
      finally { if (queues.get(ctx.scope.projectId) === pending) queues.delete(ctx.scope.projectId); }
    } catch (error) { await emit('ipc.message.failed', { error: diagnosticError(error) }); throw error; }
  });
  options.ipc.handle(channels.diagnostic, async (event, input) => {
    if (!trusted(event) || !input || typeof input !== 'object' || Array.isArray(input)) return false;
    const value = input as Record<string, unknown>;
    if (Object.keys(value).some((key) => !['traceId', 'libraryId', 'projectId', 'event', 'reason'].includes(key)) || !isAgentIdentifier(value.traceId) || !isAgentIdentifier(value.projectId) || value.libraryId !== undefined && !isAgentIdentifier(value.libraryId) || !['client.send.started', 'client.send.rejected', 'client.send.failed', 'client.send.accepted'].includes(String(value.event)) || value.reason !== undefined && (typeof value.reason !== 'string' || !/^[A-Z][A-Z0-9_]{2,100}$/u.test(value.reason))) return false;
    try { await options.onDiagnostic?.({ timestamp: new Date().toISOString(), traceId: value.traceId, projectId: value.projectId, ...(value.libraryId ? { libraryId: value.libraryId as string } : {}), event: value.event as string, ...(value.reason ? { reason: value.reason as string } : {}) }); } catch { /* Logging cannot affect UI. */ }
    return true;
  });
  options.ipc.handle(channels.control, async (event, input) => {
    const controlId = `control-${crypto.randomUUID()}`;
    const emit = async (name: string, details: Partial<AgentDiagnostic> = {}) => {
      try { await options.onDiagnostic?.({ timestamp: new Date().toISOString(), traceId: controlId, event: name, ...details }); } catch { /* Diagnostics cannot block controls. */ }
    };
    try {
      const ctx = await context(event, input, true);
      if (!ctx || !isAgentIdentifier(ctx.value.runId)) return null;
      const service = await options.resolveService(ctx.library);
      const run = service.runtime.get(ctx.value.runId);
      if (!run || run.libraryId !== ctx.scope.libraryId || run.projectId !== ctx.scope.projectId) return null;
      const value = ctx.value as unknown as AgentRunControl;
      await emit('ipc.control.received', { runId: run.id, messageId: run.messages?.at(-1)?.id, libraryId: run.libraryId, projectId: run.projectId, reason: String(value.action).toUpperCase() });
      if (value.action === 'pause') return await service.runtime.pause(run.id);
      if (value.action === 'resume') return await service.runtime.resume(run.id);
      if (value.action === 'stop') return await service.runtime.stop(run.id);
      if ((value.action === 'approve' || value.action === 'reject') && isAgentIdentifier(value.approvalId)) return await service.runtime.approve(run.id, value.approvalId, value.action === 'approve');
      if (value.action === 'goal' && typeof value.goal === 'string') return await service.runtime.updateGoal(run.id, value.goal);
      if (value.action === 'budget' && value.budget && isAgentParams(value.budget)) return await service.runtime.adjustBudget(run.id, value.budget);
      if (value.action === 'input' && isAgentIdentifier(value.stepId) && isAgentParams(value.params)) return await service.runtime.provideInput(run.id, value.stepId, value.params);
      if (value.action === 'accept' && isAgentIdentifier(value.stepId)) return await service.runtime.acceptStep(run.id, value.stepId);
      return null;
    } catch (error) { await emit('ipc.control.failed', { error: diagnosticError(error) }); throw error; }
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
