// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAgentSettingsStore } from './agent-settings';

it('defaults to conversational execution and saves an explicit protocol without accepting secret fields', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-settings-'));
  try {
    const store = createAgentSettingsStore(root);
    expect(await store.load()).toMatchObject({ enabled: true, toolMode: 'structured' });
    const value = { context: { maxInputTokens: 12000, modelContextTokens: 16000, reservedOutputTokens: 2048 }, enabled: true, toolMode: 'native' as const, search: { enabled: true, baseUrl: 'https://api.tavily.com' } };
    await store.save(value);
    expect(await store.load()).toEqual(value);
    await expect(store.save({ ...value, context: { ...value.context, modelContextTokens: 1000 } })).rejects.toThrow('AGENT_SETTINGS_INVALID');
    await expect(store.save({ ...value, context: { ...value.context, maxInputTokens: -1 } })).rejects.toThrow('AGENT_SETTINGS_INVALID');
    await expect(store.save({ ...value, apiKey: 'secret' } as never)).rejects.toThrow('AGENT_SETTINGS_INVALID');
    expect(await readFile(join(root, 'agent-settings.json'), 'utf8')).not.toContain('secret');
  } finally { await rm(root, { recursive: true, force: true }); }
});
