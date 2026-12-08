// @vitest-environment node
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { normalizeUpdateConfig } from '../../scripts/updates/config.mjs';
import { buildUpdateRelease, suggestedVersion } from '../../scripts/updates/workflow.mjs';

it('retains both installer versions without modifying source metadata and suggests the next patch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-workflow-'));
  const platform = process.platform === 'darwin' ? 'darwin' : 'win32';
  const config = normalizeUpdateConfig({ channel: 'test', arch: platform === 'darwin' ? 'arm64' : 'x64', baseUrl: 'http://127.0.0.1:18765/', macIdentity: 'Local Test' }, platform);
  await writeFile(join(root, 'package.json'), '{"version":"0.1.0"}');
  expect(await suggestedVersion(root, config)).toBe('0.1.0');
  const runBuild = vi.fn(async (env: Record<string, string | undefined>) => { expect(env.DESIGNHUB_BUILD_VERSION).toMatch(/^0\.1\.[01]$/u); });
  const prepare = async (options: { version: string }) => {
    const directory = join(root, 'out/updates', platform, config.arch, 'releases', options.version);
    await mkdir(directory, { recursive: true });
    const file = platform === 'darwin' ? `Formelier-darwin-arm64-${options.version}.zip` : `Formelier-${options.version} Setup.exe`;
    await writeFile(join(directory, file), `installer ${options.version}`);
    await writeFile(join(directory, '../../latest.json'), JSON.stringify({ version: options.version }));
    return directory;
  };
  const common = { root, config, env: {}, runBuild, prepare, verifyIdentity: async () => undefined };
  const first = await buildUpdateRelease({ ...common, version: '0.1.0' });
  expect(await suggestedVersion(root, config)).toBe('0.1.1');
  const second = await buildUpdateRelease({ ...common, version: '0.1.1' });
  expect(first.feed).toBe(`${config.baseUrl}${platform}/${config.arch}/latest.json`);
  expect(second.installers).toBe(join(root, 'out/update-installers', platform, config.arch, '0.1.1'));
  expect(await readdir(first.installers)).toContain('开始验证.txt');
  expect(await readdir(second.installers)).toContain('开始验证.txt');
  expect(await readFile(join(root, 'package.json'), 'utf8')).toBe('{"version":"0.1.0"}');
  await expect(buildUpdateRelease({ ...common, version: '0.1.0' })).rejects.toThrow('已存在');
  expect(runBuild).toHaveBeenCalledTimes(2);
});

it('stops before build when a Mac test signing identity is missing', async () => {
  if (process.platform !== 'darwin') return;
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-missing-sign-'));
  const config = normalizeUpdateConfig({ channel: 'test', arch: 'arm64' }, 'darwin');
  const runBuild = vi.fn(async () => undefined);
  await expect(buildUpdateRelease({ root, config, version: '0.1.0', runBuild, verifyIdentity: async () => undefined })).rejects.toThrow('签名身份');
  expect(runBuild).not.toHaveBeenCalled();
});
