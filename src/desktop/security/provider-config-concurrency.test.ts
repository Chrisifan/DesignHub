// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadProviderConfigs, updateProviderConfigs } from './provider-config';

it('serializes metadata refreshes and configuration edits without losing another profile change', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'provider-config-concurrency-'));
  try {
    const path = join(directory, 'providers.json');
    let begin!: () => void; const started = new Promise<void>(resolve => { begin = resolve; });
    let finish!: () => void; const blocked = new Promise<void>(resolve => { finish = resolve; });
    const config = { conversation: { baseUrl: 'https://provider.example/v1', models: {} }, image: { baseUrl: '', imageTransport: 'images' as const, models: {} } };
    const first = updateProviderConfigs(path, async current => { begin(); await blocked; return { ...current, openai: config }; });
    await started;
    const second = updateProviderConfigs(path, async current => ({ ...current, anthropic: config }));
    finish(); await Promise.all([first, second]);
    expect(Object.keys(await loadProviderConfigs(path)).sort()).toEqual(['anthropic', 'openai']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
