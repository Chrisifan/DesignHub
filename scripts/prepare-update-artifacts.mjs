import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyUpdateSignatures } from './verify-update-signatures.mjs';

const digest = (bytes, algorithm) => createHash(algorithm).update(bytes).digest('hex');
const walk = async (root) => (await Promise.all((await readdir(root, { withFileTypes: true })).map(async (entry) => entry.isDirectory() ? walk(join(root, entry.name)) : entry.isFile() ? [join(root, entry.name)] : []))).flat();

export const prepareUpdateArtifacts = async ({ input, output, platform, arch, version, baseUrl, notes = '', channel = 'stable', updateOnly = false, macIdentity, verifySignatures = verifyUpdateSignatures }) => {
  if (!['test', 'stable'].includes(channel)) throw new Error('INVALID_UPDATE_CHANNEL');
  if (updateOnly && (platform !== 'win32' || channel !== 'test')) throw new Error('UPDATE_ONLY_REQUIRES_WINDOWS_TEST_CHANNEL');
  const base = new URL(baseUrl);
  const testHttp = channel === 'test' && base.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]', '118.25.196.78'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !testHttp) || base.username || base.password || base.search || base.hash) throw new Error('HTTPS_UPDATE_BASE_REQUIRED');
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(version) || version.split('.').some((part) => !Number.isSafeInteger(Number(part)))) throw new Error('STABLE_VERSION_REQUIRED');
  if (!((platform === 'darwin' && ['arm64', 'x64'].includes(arch)) || (platform === 'win32' && arch === 'x64'))) throw new Error('UNSUPPORTED_UPDATE_TARGET');
  if (typeof notes !== 'string' || notes.length > 16000) throw new Error('INVALID_RELEASE_NOTES');
  const files = await walk(resolve(input));
  const one = (predicate) => { const selected = files.filter(predicate); if (selected.length !== 1) throw new Error('EXPECTED_ONE_RELEASE_ARTIFACT'); return selected[0]; };
  const appName = 'Formelier';
  const packageName = 'formelier';
  const root = join(resolve(output), platform, arch);
  const releaseDirectory = `releases/${version}/`;
  const destination = join(root, releaseDirectory);
  if (await stat(destination).then(() => true).catch(() => false)) throw new Error('RELEASE_ALREADY_EXISTS');
  const packagePath = platform === 'darwin'
    ? one((path) => basename(path) === `${appName}-darwin-${arch}-${version}.zip`)
    : one((path) => basename(path) === `${packageName}-${version}-full.nupkg`);
  if (!/^[A-Za-z0-9_.-]+$/u.test(basename(packagePath))) throw new Error('INVALID_PACKAGE_NAME');
  const setupPath = platform === 'win32' && !updateOnly ? one((path) => basename(path) === `${appName}-${version} Setup.exe`) : undefined;
  const copied = [packagePath, ...(setupPath ? [setupPath] : [])];
  let feed;
  const publishedAt = new Date().toISOString();
  if (platform === 'win32') {
    const releases = one((path) => basename(path) === 'RELEASES');
    const content = await readFile(releases, 'utf8');
    const bytes = await readFile(packagePath);
    const lines = content.trim().split(/\r?\n/u);
    const expected = `${digest(bytes, 'sha1')} ${basename(packagePath)} ${bytes.length}`;
    if (lines.length !== 1 || lines[0].toLowerCase() !== expected.toLowerCase()) throw new Error('PACKAGE_HASH_MISMATCH');
    feed = `${expected}\n`;
  } else {
    feed = JSON.stringify({ currentRelease: version, releases: [{ version, updateTo: { version, name: `${appName} ${version}`, notes, pub_date: publishedAt, url: new URL(`${platform}/${arch}/${releaseDirectory}${basename(packagePath)}`, base).href } }] }, null, 2);
  }
  // Verification runs before creating any publishable directory or latest pointer.
  await verifySignatures({ platform, arch, packagePath, setupPath, channel, appName, macIdentity });
  // Squirrel fetches this URL for the Windows installed-apps icon during installation.
  // Read it before staging so a missing branding asset cannot publish a release.
  const icon = platform === 'win32' ? await readFile(new URL('../build/icons/formelier.ico', import.meta.url)) : undefined;
  const stage = `${destination.replace(/[\\/]$/u, '')}.staging`;
  await mkdir(stage, { recursive: true });
  try {
    for (const path of copied) await cp(path, join(stage, basename(path)), { errorOnExist: true, force: false });
    await writeFile(join(stage, platform === 'darwin' ? 'RELEASES.json' : 'RELEASES'), feed);
    const checksums = await Promise.all((await readdir(stage)).map(async (name) => `${digest(await readFile(join(stage, name)), 'sha256')}  ${name}`));
    await writeFile(join(stage, 'SHA256SUMS'), `${checksums.join('\n')}\n`);
    if (icon) await writeFile(join(resolve(output), 'formelier.ico'), icon);
    await rename(stage, destination);
    await writeFile(join(root, 'latest.json.tmp'), JSON.stringify({ schemaVersion: 1, version, publishedAt, notes, releaseDirectory }, null, 2));
    await rename(join(root, 'latest.json.tmp'), join(root, 'latest.json'));
  } finally { await rm(stage, { recursive: true, force: true }); }
  return destination;
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
    const platform = process.platform;
    const arch = process.env.DESIGNHUB_RELEASE_ARCH || process.arch;
    const version = process.env.DESIGNHUB_BUILD_VERSION || packageJson.version;
    const channel = process.env.DESIGNHUB_UPDATE_CHANNEL || 'stable';
    if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== `v${version}`) throw new Error('RELEASE_TAG_VERSION_MISMATCH');
    const input = platform === 'darwin' ? `out/make/zip/darwin/${arch}` : `out/make/squirrel.windows/${arch}`;
    const directory = await prepareUpdateArtifacts({ input, output: 'out/updates', platform, arch, version, channel, updateOnly: process.env.DESIGNHUB_UPDATE_ONLY === 'true', macIdentity: process.env.DESIGNHUB_MAC_SIGN_IDENTITY, baseUrl: process.env.DESIGNHUB_UPDATE_BASE_URL, notes: process.env.DESIGNHUB_RELEASE_NOTES || '' });
    process.stdout.write(`Prepared verified update artifacts: ${directory}\n`);
  } catch {
    process.stderr.write('Update artifact preparation failed. Check version, HTTPS origin, packages, signing and native verification configuration.\n');
    process.exitCode = 1;
  }
}
