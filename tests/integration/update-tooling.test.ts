// @vitest-environment node
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { normalizeUpdateConfig, buildEnvironment, saveUpdateConfig, loadUpdateConfig, checkUpdatePrerequisites } from '../../scripts/updates/config.mjs';
import { startUpdateServer } from '../../scripts/updates/server.mjs';

it('validates the local HTTP build mode and validates platform and origin', () => {
  expect(normalizeUpdateConfig({ channel: 'test', baseUrl: 'http://127.0.0.1:18765/', arch: 'arm64' }, 'darwin')).toMatchObject({ channel: 'test', baseUrl: 'http://127.0.0.1:18765/', arch: 'arm64', port: 18765 });
  for (const baseUrl of ['http://example.com/', 'http://127.0.0.1.evil.test/', 'https://user:pass@example.com/', 'https://example.com/?token=x']) {
    expect(() => normalizeUpdateConfig({ channel: 'test', baseUrl, arch: 'x64' }, 'win32')).toThrow();
  }
  expect(() => normalizeUpdateConfig({ channel: 'stable', baseUrl: 'http://127.0.0.1:18765/', arch: 'arm64' }, 'darwin')).toThrow();
  expect(() => normalizeUpdateConfig({ channel: 'test', baseUrl: 'https://example.com/', arch: 'arm64' }, 'win32')).toThrow();
});

it('builds test packages with the designated public HTTP origin without enabling it in stable builds', () => {
  const config = normalizeUpdateConfig({ channel: 'test', arch: 'x64', baseUrl: 'http://118.25.196.78/designhub' }, 'win32');
  expect(config.baseUrl).toBe('http://118.25.196.78/designhub/');
  expect(buildEnvironment(config, '0.1.4', {}).DESIGNHUB_UPDATE_BASE_URL).toBe('http://118.25.196.78/designhub/');
  for (const baseUrl of ['http://118.25.196.78.evil.test/designhub/', 'http://118.25.196.79/', 'http://user:secret@118.25.196.78/', 'http://118.25.196.78/?token=secret']) {
    expect(() => normalizeUpdateConfig({ channel: 'test', arch: 'x64', baseUrl }, 'win32')).toThrow();
  }
  expect(() => normalizeUpdateConfig({ channel: 'stable', arch: 'x64', baseUrl: config.baseUrl }, 'win32')).toThrow();
});

it('persists only public local configuration and clears inherited production credentials from test builds', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-tooling-'));
  const config = normalizeUpdateConfig({ channel: 'test', arch: 'arm64', baseUrl: 'http://127.0.0.1:18765/', macIdentity: 'Local Test Identity' }, 'darwin');
  await saveUpdateConfig(root, { ...config, APPLE_APP_SPECIFIC_PASSWORD: 'secret' });
  expect(await readFile(join(root, '.designhub-updates/config.json'), 'utf8')).not.toContain('secret');
  expect(await loadUpdateConfig(root, 'darwin')).toEqual(config);
  const env = buildEnvironment(config, '0.1.1', { APPLE_ID: 'account', APPLE_TEAM_ID: 'TEAM', APPLE_APP_SPECIFIC_PASSWORD: 'secret', DESIGNHUB_WINDOWS_CERT_FILE: '/production.pfx' });
  expect(env.DESIGNHUB_UPDATE_CHANNEL).toBe('test');
  expect(env.DESIGNHUB_BUILD_VERSION).toBe('0.1.1');
  expect(env.APPLE_ID).toBeUndefined();
  expect(env.APPLE_APP_SPECIFIC_PASSWORD).toBeUndefined();
  expect(env.DESIGNHUB_WINDOWS_CERT_FILE).toBeUndefined();
  expect(() => buildEnvironment(config, '0.1.1-beta', {})).toThrow();
});

it('requires a real mac signing identity for test builds but permits unsigned Windows testing', () => {
  const mac = normalizeUpdateConfig({ channel: 'test', arch: 'arm64', baseUrl: 'http://127.0.0.1:18765/' }, 'darwin');
  expect(checkUpdatePrerequisites(mac, {}).some((issue) => issue.includes('签名'))).toBe(true);
  const win = normalizeUpdateConfig({ channel: 'test', arch: 'x64', baseUrl: 'http://127.0.0.1:18765/' }, 'win32');
  expect(checkUpdatePrerequisites(win, {})).toEqual([]);
});

it('serves the configured prefix, disables manifest caching and rejects traversal and private files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-server-'));
  await mkdir(join(root, 'darwin/arm64'), { recursive: true });
  await writeFile(join(root, 'darwin/arm64/latest.json'), '{"version":"0.1.1"}');
  await writeFile(join(root, 'secret.p12'), 'private');
  const icon = await readFile(new URL('../../build/icons/formelier.ico', import.meta.url));
  await writeFile(join(root, 'formelier.ico'), icon);
  const server = await startUpdateServer({ root, port: 0, prefix: '/updates/' });
  try {
    const response = await fetch(`${server.url}darwin/arm64/latest.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({ version: '0.1.1' });
    const iconResponse = await fetch(`${server.url}formelier.ico`);
    expect(iconResponse.status).toBe(200);
    expect(iconResponse.headers.get('content-type')).toBe('image/x-icon');
    expect(Buffer.from(await iconResponse.arrayBuffer())).toEqual(icon);
    expect((await fetch(`${server.url}other.ico`)).status).toBe(404);
    expect((await fetch(`${server.url}test/darwin/arm64/latest.json`)).status).toBe(404);
    expect((await fetch(`${server.url}secret.p12`)).status).toBe(404);
    expect((await fetch(`${server.url}%2e%2e%2fpackage.json`)).status).toBe(404);
    expect((await fetch(`${server.url}test/`)).status).toBe(404);
    expect((await fetch(`${server.url}darwin/arm64/latest.json`, { method: 'POST' })).status).toBe(405);
  } finally { await server.close(); }
});
