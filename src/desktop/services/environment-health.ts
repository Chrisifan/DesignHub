import { createHash, randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { HealthFinding, HealthReport } from '../../features/health/model';
import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import { defaultAgentContext, defaultAgentSettings } from '../../platform/agent-contracts';
import { createAgentSettingsStore } from '../storage/agent-settings';
import { getWritableProjectLibraryLease } from '../storage/project-library-store';
import { rebuildProjectIndex } from '../storage/project-store';
import { loadProviderConfigs, saveProviderConfigs } from '../security/provider-config';
import { loadProviderConnectionStatuses, saveProviderConnectionStatuses } from '../security/provider-status';
import { providerCredentialAccount, providerProfiles } from '../../features/providers/config';
import { isProviderProfileStatusCacheValid } from '../../features/providers/status';
import { assertHealthDirectory, fileFingerprint, preserveHealthFile } from './health-files';
import { inspectHealthStorage, type HealthRepairPlan } from './health-storage';

export type EnvironmentHealthOptions = {
  userData: string;
  getLibrary: () => ProjectLibraryHandle | null;
  hasActiveWork: () => boolean;
  prepareRepair: () => Promise<void>;
  finishRepair?: () => void;
  hasCredential: (account: string) => Promise<boolean>;
  checkDependencies: () => Promise<HealthFinding[]>;
};
type SavedPlan = HealthRepairPlan & { fingerprint: string };
const empty = (): HealthReport => ({ checkedAt: new Date().toISOString(), findings: [], repairedIds: [], failedIds: [], skippedIds: [], restartRequired: false });
export const createEnvironmentHealthService = (options: EnvironmentHealthOptions) => {
  let plans = new Map<string, SavedPlan>();
  let operation: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(action: () => Promise<T>): Promise<T> => {
    const next = operation.catch(() => undefined).then(action); operation = next; return next;
  };
  const libraryFor = (id: string): ProjectLibraryHandle => {
    const library = options.getLibrary();
    if (!library || library.library.libraryId !== id) throw new Error('HEALTH_LIBRARY_UNAVAILABLE');
    return library;
  };
  const fingerprint = async (plan: HealthRepairPlan): Promise<string> => {
    if (!plan.path) throw new Error('HEALTH_PATH_INVALID');
    if (plan.kind !== 'trash') return fileFingerprint(plan.path);
    await assertHealthDirectory(dirname(plan.path)); await assertHealthDirectory(plan.path);
    const hash = createHash('sha256');
    for (const name of ['designhub.project.json', 'content-manifest.json', 'project.sqlite']) hash.update(await fileFingerprint(join(plan.path, name)));
    hash.update(await fileFingerprint(join(plan.path, '.designhub-trash.json')));
    return hash.digest('hex');
  };
  const scan = async (libraryId: string): Promise<HealthReport> => {
    const workspace = libraryFor(libraryId);
    const report = empty(); const nextPlans = new Map<string, SavedPlan>();
    const register = async (plan: HealthRepairPlan) => {
      try {
        const stamp = await fingerprint(plan);
        plan.finding.id += ':' + createHash('sha256').update(stamp).digest('hex').slice(0, 16);
        nextPlans.set(plan.finding.id, { ...plan, fingerprint: stamp });
      } catch { delete plan.finding.repair; }
    };
    try { report.findings.push(...await inspectHealthStorage(workspace, register, options.hasActiveWork())); }
    catch { report.findings.push({ id: 'library:scan', group: 'library', code: 'LIBRARY_SCAN_FAILED', status: 'error' }); }
    const add = (group: HealthFinding['group'], code: string, status: HealthFinding['status'], subject?: string): HealthFinding => {
      const finding: HealthFinding = { id: `${group}:${code}:${subject ?? ''}`, group, code, status, ...(subject ? { subject } : {}) };
      report.findings.push(finding); return finding;
    };
    const resetConfig = async (group: HealthFinding['group'], code: string, name: string, reset: () => Promise<unknown>) => {
      const finding = add(group, code, 'error'); finding.repair = 'reset-config';
      await register({ finding, kind: 'file', path: join(options.userData, name), reset });
    };
    const settingsStore = createAgentSettingsStore(options.userData);
    try {
      const settings = await settingsStore.load();
      add('agent', settings.enabled ? 'AGENT_ENABLED' : 'AGENT_DISABLED', settings.enabled ? 'ok' : 'warning');
      const context = settings.context ?? defaultAgentContext;
      add('agent', context.maxInputTokens <= context.modelContextTokens - context.reservedOutputTokens ? 'CONTEXT_SETTINGS_OK' : 'CONTEXT_LIMIT_CLAMPED', context.maxInputTokens <= context.modelContextTokens - context.reservedOutputTokens ? 'ok' : 'warning');
      if (settings.search.enabled) {
        try { add('providers', await options.hasCredential('tavily:search') ? 'SEARCH_CONNECTION_UNVERIFIED' : 'SEARCH_CREDENTIAL_REQUIRED', 'warning'); }
        catch { add('providers', 'SEARCH_CREDENTIAL_UNAVAILABLE', 'error'); }
      } else add('providers', 'SEARCH_DISABLED', 'unverified');
    } catch { await resetConfig('agent', 'AGENT_SETTINGS_INVALID', 'agent-settings.json', () => settingsStore.save(structuredClone(defaultAgentSettings))); }
    let configs: Awaited<ReturnType<typeof loadProviderConfigs>> | undefined;
    try {
      configs = await loadProviderConfigs(join(options.userData, 'provider-connections.json'));
      const config = configs['openai-compatible'];
      if (!config) add('providers', 'PROVIDER_CONFIG_REQUIRED', 'error');
      for (const profile of providerProfiles) {
        const selected = config?.[profile];
        add('providers', selected?.baseUrl ? 'PROVIDER_ENDPOINT_CONFIGURED' : 'PROVIDER_ENDPOINT_REQUIRED', selected?.baseUrl ? 'ok' : 'error', profile);
        const capabilities = profile === 'conversation' ? ['conversation', 'vision-analysis'] as const : ['image-generation', 'image-editing'] as const;
        for (const capability of capabilities) {
          const model = config && (profile === 'conversation' ? config.conversation.models[capability as 'conversation'] : config.image.models[capability as 'image-generation']);
          add('providers', model?.trim() ? 'PROVIDER_MODEL_CONFIGURED' : 'PROVIDER_MODEL_REQUIRED', model?.trim() ? 'ok' : 'error', capability);
        }
      }
    } catch { await resetConfig('providers', 'PROVIDER_CONFIG_INVALID', 'provider-connections.json', () => saveProviderConfigs(join(options.userData, 'provider-connections.json'), {})); }
    for (const profile of providerProfiles) {
      try {
        const available = await options.hasCredential(providerCredentialAccount('openai-compatible', profile)) || await options.hasCredential('openai-compatible');
        add('providers', available ? 'PROVIDER_CREDENTIAL_OK' : 'PROVIDER_CREDENTIAL_REQUIRED', available ? 'ok' : 'error', profile);
      } catch { add('providers', 'PROVIDER_CREDENTIAL_UNAVAILABLE', 'error', profile); }
    }
    try {
      const statuses = await loadProviderConnectionStatuses(join(options.userData, 'provider-status.json'));
      for (const profile of providerProfiles) {
        const recent = isProviderProfileStatusCacheValid(statuses, 'openai-compatible', profile, configs);
        add('providers', recent ? 'PROVIDER_RECENT_TEST_OK' : 'PROVIDER_CONNECTION_UNVERIFIED', recent ? 'ok' : 'unverified', profile);
      }
    } catch { await resetConfig('providers', 'PROVIDER_STATUS_INVALID', 'provider-status.json', () => saveProviderConnectionStatuses(join(options.userData, 'provider-status.json'), {})); }
    try { report.findings.push(...await options.checkDependencies()); }
    catch { add('dependencies', 'DEPENDENCY_CHECK_FAILED', 'error'); }
    if (options.getLibrary() !== workspace) throw new Error('HEALTH_LIBRARY_CHANGED');
    if (!getWritableProjectLibraryLease(workspace)) {
      for (const finding of report.findings) delete finding.repair;
      nextPlans.clear();
    }
    // Stable unique findings without leaking raw data into a report.
    report.findings = [...new Map(report.findings.map((finding) => [finding.id, finding])).values()];
    plans = nextPlans;
    return report;
  };
  const repair = async (libraryId: string, ids: string[]): Promise<HealthReport> => {
    const workspace = libraryFor(libraryId);
    if (!getWritableProjectLibraryLease(workspace)) throw new Error('HEALTH_READ_ONLY');
    if (options.hasActiveWork()) throw new Error('HEALTH_ACTIVE_WORK');
    const selected = new Map(plans);
    const repairedIds: string[] = []; const failedIds: string[] = []; const skippedIds: string[] = [];
    let prepared = false;
    try {
      await options.prepareRepair(); prepared = true;
      if (options.hasActiveWork() || options.getLibrary() !== workspace) throw new Error('HEALTH_ACTIVE_WORK');
      // Rescan without trusting paths/actions supplied by the renderer.
      await scan(libraryId);
      const trashIds = [...new Set(ids)].filter((id) => selected.get(id)?.kind === 'trash');
      const movedTrash: Array<{ id: string; path: string; backup: string }> = [];
      if (trashIds.length) {
        try {
          for (const id of trashIds) {
            const old = selected.get(id); const current = plans.get(id);
            if (!old || !current || old.fingerprint !== current.fingerprint || await fingerprint(current) !== current.fingerprint) { skippedIds.push(id); continue; }
            if (!getWritableProjectLibraryLease(workspace) || options.getLibrary() !== workspace) throw new Error('HEALTH_LIBRARY_CHANGED');
            const path = current.path!;
            const backup = join(dirname(path), `.${path.split(/[\\/]/u).at(-1)}.backup-${randomUUID()}`);
            await rename(path, backup); movedTrash.push({ id, path, backup });
          }
          if (movedTrash.length) rebuildProjectIndex(workspace);
          repairedIds.push(...movedTrash.map((entry) => entry.id));
        } catch {
          for (const entry of movedTrash.reverse()) {
            try { await rename(entry.backup, entry.path); } catch { /* Keep the backup if the destination changed. */ }
          }
          failedIds.push(...trashIds.filter((id) => !skippedIds.includes(id)));
        }
        await scan(libraryId);
      }
      for (const id of [...new Set(ids)].filter((id) => !trashIds.includes(id))) {
        const old = selected.get(id); const current = plans.get(id);
        if (!old || !current || old.fingerprint !== current.fingerprint) { skippedIds.push(id); continue; }
        let backup: string | undefined;
        try {
          if (!getWritableProjectLibraryLease(workspace) || options.getLibrary() !== workspace || options.hasActiveWork()) throw new Error('HEALTH_ACTIVE_WORK');
          if (await fingerprint(current) !== current.fingerprint) { skippedIds.push(id); continue; }
          if (current.kind === 'index') rebuildProjectIndex(workspace);
          else {
            backup = await preserveHealthFile(current.path!, current.fingerprint);
            try { await current.reset?.(); }
            catch (error) { await rename(backup, current.path!); throw error; }
          }
          const verification = await scan(libraryId);
          if (verification.findings.some((finding) => finding.code === current.finding.code && finding.subject === current.finding.subject && finding.status !== 'ok')) failedIds.push(id);
          else repairedIds.push(id);
        } catch { failedIds.push(id); }
      }
      return { ...await scan(libraryId), repairedIds, failedIds, skippedIds, restartRequired: repairedIds.length > 0 };
    } finally { if (prepared) options.finishRepair?.(); }
  };
  return { scan: (libraryId: string) => exclusive(() => scan(libraryId)), repair: (libraryId: string, ids: string[]) => exclusive(() => repair(libraryId, ids)) };
};
