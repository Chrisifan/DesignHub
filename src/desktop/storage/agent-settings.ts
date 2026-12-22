import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultAgentSettings, type AgentSettings } from '../../platform/agent-contracts';
import { isAgentExecutionLimits } from '../../features/agent/run-model';
import { providerConnectionIds } from '../../features/providers/config';

export const isAgentSettings = (value: unknown): value is AgentSettings => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['enabled', 'toolMode', 'providerId', 'search', 'context', 'contextMode', 'executionLimits'].includes(key)) || input.contextMode !== undefined && !['auto', 'manual'].includes(String(input.contextMode)) || typeof input.enabled !== 'boolean' || !['native', 'structured'].includes(String(input.toolMode)) || input.providerId !== undefined && !providerConnectionIds.includes(input.providerId as typeof providerConnectionIds[number]) || !input.search || typeof input.search !== 'object' || Array.isArray(input.search)) return false;
  if (input.executionLimits !== undefined && !isAgentExecutionLimits(input.executionLimits)) return false;
  if (input.context !== undefined) {
    if (!input.context || typeof input.context !== 'object' || Array.isArray(input.context)) return false;
    const context = input.context as Record<string, unknown>;
    if (Object.keys(context).length !== 3 || Object.keys(context).some((key) => !['maxInputTokens', 'modelContextTokens', 'reservedOutputTokens'].includes(key)) || !Object.values(context).every((value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 256 && value <= 2_000_000)) return false;
    if (Number(context.modelContextTokens) <= Number(context.reservedOutputTokens) + 1024) return false;
  }
  const search = input.search as Record<string, unknown>;
  if (Object.keys(search).some((key) => !['enabled', 'baseUrl'].includes(key)) || typeof search.enabled !== 'boolean' || typeof search.baseUrl !== 'string' || search.baseUrl.length > 2048) return false;
  try { const url = new URL(search.baseUrl); return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash; } catch { return false; }
};
export const createAgentSettingsStore = (directory: string) => {
  const path = join(directory, 'agent-settings.json');
  const assertPath = async () => { try { const status = await lstat(path); if (!status.isFile() || status.isSymbolicLink() || status.size > 16000) throw new Error('AGENT_SETTINGS_INVALID'); } catch (error) { if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error; } };
  return {
    load: async (): Promise<AgentSettings> => {
      await assertPath();
      let value: unknown;
      try { value = JSON.parse(await readFile(path, 'utf8')); } catch (error) { if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return structuredClone(defaultAgentSettings); throw new Error('AGENT_SETTINGS_INVALID'); }
      if (!isAgentSettings(value)) throw new Error('AGENT_SETTINGS_INVALID');
      return { ...structuredClone(defaultAgentSettings), ...value };
    },
    save: async (value: AgentSettings): Promise<boolean> => {
      if (!isAgentSettings(value)) throw new Error('AGENT_SETTINGS_INVALID');
      await assertPath();
      const temporary = `${path}.${randomUUID()}.tmp`;
      try { await writeFile(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); await rename(temporary, path); return true; }
      finally { await rm(temporary, { force: true }); }
    },
  };
};
