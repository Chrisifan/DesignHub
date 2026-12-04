import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildEnvironment, checkUpdatePrerequisites, isVersion } from './config.mjs';
import { prepareUpdateArtifacts } from '../prepare-update-artifacts.mjs';

export const buildUpdateRelease = async ({ root, config, version, notes = '', env = process.env, runBuild, prepare = prepareUpdateArtifacts, verifyIdentity }) => {
  if (!isVersion(version)) throw new Error('版本号格式必须为 major.minor.patch。');
  if (config.platform !== process.platform) throw new Error('必须在目标平台原生构建；Windows 请使用 Windows 电脑或 CI。');
  const issues = checkUpdatePrerequisites(config, env);
  if (issues.length) throw new Error(issues.join('\n'));
  if (config.platform === 'darwin') await verifyIdentity(config.macIdentity);
  const output = join(root, 'out', 'updates');
  const installers = join(root, 'out', 'update-installers', config.channel, config.platform, config.arch, version);
  const destination = join(output, config.channel, config.platform, config.arch, 'releases', version);
  for (const path of [installers, destination]) if (await stat(path).then(() => true).catch(() => false)) throw new Error(`版本 ${version} 已存在，请提高版本号；已有安装包不会覆盖。`);
  const appName = config.channel === 'test' ? 'DesignHubTest' : 'DesignHub';
  const buildEnv = { ...buildEnvironment(config, version, env), DESIGNHUB_RELEASE_NOTES: notes };
  await runBuild(buildEnv, config);
  const makeRoot = join(root, 'out', 'make');
  const input = config.platform === 'darwin' ? join(makeRoot, 'zip', 'darwin', config.arch) : join(makeRoot, 'squirrel.windows', config.arch);
  const release = await prepare({ input, output, platform: config.platform, arch: config.arch, version, channel: config.channel, macIdentity: config.macIdentity, baseUrl: config.baseUrl, notes });
  const stage = `${installers}.staging`;
  await mkdir(stage, { recursive: true });
  try {
    if (config.platform === 'darwin') {
      await cp(join(release, `${appName}-darwin-${config.arch}-${version}.zip`), join(stage, `${appName}-${version}.zip`), { errorOnExist: true });
    } else {
      await cp(join(release, `${appName}-${version} Setup.exe`), join(stage, `${appName}-${version} Setup.exe`), { errorOnExist: true });
    }
    const instructions = config.platform === 'darwin'
      ? `解压 ${appName}-${version}.zip，退出已有 ${appName}，然后用 Finder 放入 /Applications。不要直接从压缩包、DMG 或构建输出运行。`
      : `退出已有 ${appName}，双击 ${appName}-${version} Setup.exe 安装。${config.channel === 'test' ? '测试包未签名，Windows 可能提示未知发布者。' : ''}不要用 ZIP 便携版验证 Squirrel 安装升级。`;
    await writeFile(join(stage, '开始验证.txt'), `${instructions}\n\n当前版本：${version}\n通道：${config.channel}\n更新源：${config.baseUrl}\n\n安装此版本后，用更高版本号再构建一次，启动更新服务，在旧版“设置 → 应用更新”下载、重启安装。\n不要手动安装新版，否则没有验证自动更新。\n`);
    await rename(stage, installers);
  } finally { await rm(stage, { recursive: true, force: true }); }
  await mkdir(join(root, '.designhub-updates'), { recursive: true });
  await writeFile(join(root, '.designhub-updates/last-build.json'), JSON.stringify({ version, channel: config.channel, installers, release }, null, 2));
  return { version, installers, release, feed: `${config.baseUrl}${config.channel}/${config.platform}/${config.arch}/latest.json` };
};

export const nextPatchVersion = (version) => {
  if (!isVersion(version)) throw new Error('INVALID_VERSION');
  const parts = version.split('.').map(Number); parts[2] += 1;
  const next = parts.join('.');
  if (!isVersion(next)) throw new Error('VERSION_OVERFLOW');
  return next;
};

export const suggestedVersion = async (root, config) => {
  const latest = join(root, 'out/updates', config.channel, config.platform, config.arch, 'latest.json');
  try { return nextPatchVersion(JSON.parse(await readFile(latest, 'utf8')).version); }
  catch {
    const value = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
    if (!isVersion(value)) throw new Error('INVALID_PACKAGE_VERSION');
    return value;
  }
};
