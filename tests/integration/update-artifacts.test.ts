// @vitest-environment node
import { mkdtemp, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { prepareUpdateArtifacts } from '../../scripts/prepare-update-artifacts.mjs';

it.each(['http://127.0.0.1:18765/', 'http://118.25.196.78/designhub/'])('prepares branded Windows feeds without a channel directory at %s', async (baseUrl) => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-test-'));
  const input = join(root, 'input'); const output = join(root, 'output');
  await mkdir(input);
  const bytes = Buffer.from('unsigned test nupkg');
  const packageName = 'formelier-0.2.0-full.nupkg';
  await writeFile(join(input, packageName), bytes);
  await writeFile(join(input, 'Formelier-0.2.0 Setup.exe'), 'test setup');
  await writeFile(join(input, 'RELEASES'), `${createHash('sha1').update(bytes).digest('hex')} ${packageName} ${bytes.length}`);
  const verifySignatures = vi.fn(async () => undefined);
  await prepareUpdateArtifacts({ input, output, platform: 'win32', arch: 'x64', channel: 'test', version: '0.2.0', baseUrl, verifySignatures });
  expect(JSON.parse(await readFile(join(output, 'win32/x64/latest.json'), 'utf8')).version).toBe('0.2.0');
  expect(await readdir(output)).toEqual(expect.arrayContaining(['win32', 'formelier.ico']));
  const icon = await readFile(join(output, 'formelier.ico'));
  expect(icon.subarray(0, 4)).toEqual(Buffer.from([0, 0, 1, 0]));
  expect(icon.readUInt16LE(4)).toBeGreaterThan(1);
  expect(await readFile(join(output, 'win32/x64/releases/0.2.0', packageName))).toEqual(bytes);
  expect(verifySignatures).toHaveBeenCalledWith(expect.objectContaining({ channel: 'test', appName: 'Formelier' }));
});

it('rejects HTTP in stable releases and unapproved HTTP hosts in test releases', async () => {
  await expect(prepareUpdateArtifacts({ input: '.', output: '.', platform: 'win32', arch: 'x64', channel: 'stable', version: '0.2.0', baseUrl: 'http://127.0.0.1:18765/' })).rejects.toThrow('HTTPS_UPDATE_BASE_REQUIRED');
  for (const baseUrl of ['http://example.com/', 'http://118.25.196.78.evil.test/']) await expect(prepareUpdateArtifacts({ input: '.', output: '.', platform: 'win32', arch: 'x64', channel: 'test', version: '0.2.0', baseUrl })).rejects.toThrow('HTTPS_UPDATE_BASE_REQUIRED');
  await expect(prepareUpdateArtifacts({ input: '.', output: '.', platform: 'win32', arch: 'x64', channel: 'stable', version: '0.2.0', baseUrl: 'http://118.25.196.78/designhub/' })).rejects.toThrow('HTTPS_UPDATE_BASE_REQUIRED');
});

it('creates an immutable macOS feed and discovery pointer only after signature verification', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-'));
  const input = join(root, 'input'); const output = join(root, 'output');
  await mkdir(input); await writeFile(join(input, 'Formelier-darwin-arm64-0.2.0.zip'), 'signed archive');
  await prepareUpdateArtifacts({ input, output, platform: 'darwin', arch: 'arm64', version: '0.2.0', baseUrl: 'https://example.com/download/', notes: 'Release notes', verifySignatures: async () => undefined });
  const directory = join(output, 'darwin/arm64');
  expect(JSON.parse(await readFile(join(directory, 'latest.json'), 'utf8')).releaseDirectory).toBe('releases/0.2.0/');
  const feed = JSON.parse(await readFile(join(directory, 'releases/0.2.0/RELEASES.json'), 'utf8'));
  expect(feed.releases[0].updateTo.url).toBe('https://example.com/download/darwin/arm64/releases/0.2.0/Formelier-darwin-arm64-0.2.0.zip');
  expect(await readFile(join(directory, 'releases/0.2.0/SHA256SUMS'), 'utf8')).toContain(createHash('sha256').update('signed archive').digest('hex'));
  await expect(prepareUpdateArtifacts({ input, output, platform: 'darwin', arch: 'arm64', version: '0.2.0', baseUrl: 'https://example.com/download/', verifySignatures: async () => undefined })).rejects.toThrow('RELEASE_ALREADY_EXISTS');
});

it('does not publish discovery metadata when signing verification fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-'));
  const input = join(root, 'input'); const output = join(root, 'output');
  await mkdir(input); await writeFile(join(input, 'Formelier-darwin-x64-0.2.0.zip'), 'unsigned archive');
  await expect(prepareUpdateArtifacts({ input, output, platform: 'darwin', arch: 'x64', version: '0.2.0', baseUrl: 'https://example.com/', verifySignatures: async () => { throw new Error('UNSIGNED'); } })).rejects.toThrow('UNSIGNED');
  expect(await readdir(output).catch(() => [])).toEqual([]);
});

it('verifies Squirrel RELEASES against package bytes before preparing Windows updates', async () => {
  const root = await mkdtemp(join(tmpdir(), 'designhub-update-'));
  const input = join(root, 'input'); const output = join(root, 'output');
  await mkdir(input); const bytes = Buffer.from('signed nupkg');
  const packageName = 'formelier-0.2.0-full.nupkg';
  await writeFile(join(input, packageName), bytes);
  await writeFile(join(input, 'Formelier-0.2.0 Setup.exe'), 'signed setup');
  await writeFile(join(input, 'RELEASES'), `${createHash('sha1').update(bytes).digest('hex')} ${packageName} ${bytes.length}`);
  await prepareUpdateArtifacts({ input, output, platform: 'win32', arch: 'x64', version: '0.2.0', baseUrl: 'https://example.com/', verifySignatures: async () => undefined });
  expect(JSON.parse(await readFile(join(output, 'win32/x64/latest.json'), 'utf8')).version).toBe('0.2.0');
  await writeFile(join(input, packageName), 'tampered');
  await expect(prepareUpdateArtifacts({ input, output: join(root, 'bad'), platform: 'win32', arch: 'x64', version: '0.2.0', baseUrl: 'https://example.com/', verifySignatures: async () => undefined })).rejects.toThrow('PACKAGE_HASH_MISMATCH');
});

it('publishes a Windows update-only release without requiring or copying Setup', async () => {
  const root = await mkdtemp(join(tmpdir(), 'formelier-update-only-'));
  const input = join(root, 'input'); const output = join(root, 'output');
  await mkdir(input);
  const bytes = Buffer.from('update-only nupkg');
  const name = 'formelier-0.2.0-full.nupkg';
  await writeFile(join(input, name), bytes);
  await writeFile(join(input, 'RELEASES'), `${createHash('sha1').update(bytes).digest('hex')} ${name} ${bytes.length}`);
  const verifySignatures = vi.fn(async () => undefined);
  const release = await prepareUpdateArtifacts({ input, output, platform: 'win32', arch: 'x64', version: '0.2.0', channel: 'test', baseUrl: 'http://118.25.196.78/designhub/', updateOnly: true, verifySignatures });
  expect((await readdir(release)).sort()).toEqual(['RELEASES', 'SHA256SUMS', name].sort());
  expect(await readFile(join(release, name))).toEqual(bytes);
  expect(await readFile(join(release, 'SHA256SUMS'), 'utf8')).not.toContain('Setup');
  expect(JSON.parse(await readFile(join(output, 'win32/x64/latest.json'), 'utf8')).version).toBe('0.2.0');
  expect(verifySignatures).toHaveBeenCalledWith(expect.objectContaining({ setupPath: undefined, channel: 'test' }));
});

it('does not let update-only mode bypass stable release signing requirements', async () => {
  await expect(prepareUpdateArtifacts({ input: '.', output: '.', platform: 'win32', arch: 'x64', version: '0.2.0', channel: 'stable', baseUrl: 'https://example.com/', updateOnly: true })).rejects.toThrow('UPDATE_ONLY_REQUIRES_WINDOWS_TEST_CHANNEL');
});
