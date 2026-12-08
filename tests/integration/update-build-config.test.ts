// @vitest-environment node
import { expect, it, afterEach, vi } from 'vitest';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VitePlugin } from '@electron-forge/plugin-vite';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it('keeps the Formelier identity in HTTP mode and overrides only packaged versions', async () => {
  vi.stubEnv('DESIGNHUB_UPDATE_CHANNEL', 'test');
  vi.stubEnv('DESIGNHUB_BUILD_VERSION', '0.1.1');
  vi.stubEnv('DESIGNHUB_MAC_SIGN_IDENTITY', 'Local Test Identity');
  vi.stubEnv('DESIGNHUB_UPDATE_BASE_URL', 'http://118.25.196.78/designhub');
  vi.stubEnv('APPLE_ID', 'inherited-production-account');
  const { default: config } = await import('../../forge.config');
  expect(config.packagerConfig.name).toBe('Formelier');
  expect(config.packagerConfig.appBundleId).toBe('com.chrisifan.designhub');
  expect(config.packagerConfig.appVersion).toBe('0.1.1');
  expect(config.packagerConfig.icon).toBe('build/icons/formelier');
  const squirrel = config.makers.find((maker) => maker.name === 'squirrel')!;
  await squirrel.prepareConfig('x64');
  expect(squirrel.config).toMatchObject({ name: 'formelier', setupIcon: 'build/icons/formelier.ico', iconUrl: 'http://118.25.196.78/designhub/formelier.ico' });
  expect(config.packagerConfig).not.toHaveProperty('osxNotarize');
  const metadata = await config.hooks.readPackageJson(config as never, { name: 'designhub', version: '0.1.0' });
  expect(metadata).toMatchObject({ name: 'formelier', productName: 'Formelier', version: '0.1.1' });
  const directory = await mkdtemp(join(tmpdir(), 'designhub-package-hook-'));
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'designhub', version: '0.1.0', main: 'main.cjs' }));
  await config.hooks.packageAfterCopy(config as never, directory);
  expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))).toMatchObject({ name: 'formelier', version: '0.1.1', main: 'main.cjs' });
  const vite = config.plugins.find((plugin): plugin is VitePlugin => plugin instanceof VitePlugin)!;
  vite.setDirectories(process.cwd());
  await vite.packageAfterCopy(config as never, directory);
  expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).name).toBe('designhub');
  await config.hooks.packageAfterPrune(config as never, directory);
  expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))).toMatchObject({ name: 'formelier', version: '0.1.1', main: '.vite/build/main.cjs' });
});

it('uses the same branded identity and configured icon origin for stable builds without a version override', async () => {
  vi.stubEnv('DESIGNHUB_UPDATE_CHANNEL', 'stable');
  vi.stubEnv('DESIGNHUB_BUILD_VERSION', '');
  vi.stubEnv('DESIGNHUB_UPDATE_BASE_URL', 'https://downloads.example.com/formelier/');
  const { default: config } = await import('../../forge.config');
  expect(config.packagerConfig.name).toBe('Formelier');
  const squirrel = config.makers.find((maker) => maker.name === 'squirrel')!;
  await squirrel.prepareConfig('x64');
  expect(squirrel.config).toMatchObject({ name: 'formelier', iconUrl: 'https://downloads.example.com/formelier/formelier.ico' });
  const directory = await mkdtemp(join(tmpdir(), 'formelier-package-hook-'));
  await writeFile(join(directory, 'package.json'), JSON.stringify({ name: 'designhub', version: '0.2.0', main: 'main.cjs' }));
  await config.hooks.packageAfterPrune(config as never, directory);
  expect(JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'))).toMatchObject({ name: 'formelier', productName: 'Formelier', version: '0.2.0', main: 'main.cjs' });
});

it('rejects accidental invalid build channels and version overrides', async () => {
  vi.stubEnv('DESIGNHUB_UPDATE_CHANNEL', 'typo');
  await expect(import('../../forge.config')).rejects.toThrow('INVALID_UPDATE_CHANNEL');
  vi.resetModules(); vi.stubEnv('DESIGNHUB_UPDATE_CHANNEL', 'test'); vi.stubEnv('DESIGNHUB_BUILD_VERSION', '0.1.1-beta');
  await expect(import('../../forge.config')).rejects.toThrow('STABLE_BUILD_VERSION_REQUIRED');
});
