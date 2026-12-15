// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createAgentSettingsStore } from './agent-settings';

it('defaults to conversational execution and saves an explicit protocol without accepting secret fields', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-settings-'));
  try {
    const store = createAgentSettingsStore(root);
    expect(await store.load()).toMatchObject({ enabled: true, toolMode: 'native', providerId: 'openai-compatible' });
    const value = { context: { maxInputTokens: 12000, modelContextTokens: 16000, reservedOutputTokens: 2048 }, enabled: true, toolMode: 'native' as const, providerId: 'openai-compatible' as const, search: { enabled: true, baseUrl: 'https://api.tavily.com' } };
    await store.save(value);
    expect(await store.load()).toEqual(value);
    await expect(store.save({ ...value, context: { ...value.context, modelContextTokens: 1000 } })).rejects.toThrow('AGENT_SETTINGS_INVALID');
    await expect(store.save({ ...value, context: { ...value.context, maxInputTokens: -1 } })).rejects.toThrow('AGENT_SETTINGS_INVALID');
    await expect(store.save({ ...value, apiKey: 'secret' } as never)).rejects.toThrow('AGENT_SETTINGS_INVALID');
    expect(await readFile(join(root, 'agent-settings.json'), 'utf8')).not.toContain('secret');
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('migrates saved settings without a provider selection to the compatible provider', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-settings-'));
  try {
    await writeFile(join(root, 'agent-settings.json'), JSON.stringify({ enabled: true, toolMode: 'native', search: { enabled: false, baseUrl: 'https://api.tavily.com' } }));
    const store = createAgentSettingsStore(root);
    await expect(store.load()).resolves.toMatchObject({ providerId: 'openai-compatible' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('persists an explicit automatic/manual policy and rejects unknown modes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'agent-context-mode-'));
  try {
    const store = createAgentSettingsStore(root);
    const settings = { ...await store.load(), contextMode: 'auto' as const };
    await store.save(settings);
    expect(await store.load()).toMatchObject({ contextMode: 'auto' });
    await expect(store.save({ ...settings, contextMode: 'guessed' } as never)).rejects.toThrow('AGENT_SETTINGS_INVALID');
  } finally { await rm(root, { recursive: true, force: true }); }
});
