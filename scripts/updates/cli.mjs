#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { normalizeUpdateConfig, saveUpdateConfig, loadUpdateConfig, checkUpdatePrerequisites } from './config.mjs';
import { buildUpdateRelease, suggestedVersion } from './workflow.mjs';
import { startUpdateServer } from './server.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const run = (command, args, options = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options });
  child.once('error', reject);
  child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`命令执行失败（退出码 ${code}）。请查看上方构建输出。`)));
});
const pnpm = async (args, env) => {
  // Launch pnpm's JS entry directly on Windows: no shell interpolation of paths or input.
  const candidate = process.env.npm_execpath;
  if (candidate && /pnpm(?:\.c?js)?$/iu.test(candidate)) return run(process.execPath, [candidate, ...args], { env });
  const entry = join(root, 'node_modules', 'pnpm', 'bin', 'pnpm.cjs');
  try { await readFile(entry); return run(process.execPath, [entry, ...args], { env }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (process.platform === 'win32') throw new Error('请从 pnpm updates 或 pnpm updates:build 启动，以便正确找到 pnpm。');
  return run('pnpm', args, { env });
};
const identities = () => execFileSync('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' });
const verifyIdentity = async (identity) => {
  const matches = [...identities().matchAll(/([A-F\d]{40}) "([^"]+)"/gu)].filter((match) => match[1] === identity.toUpperCase() || match[2] === identity);
  if (matches.length !== 1) throw new Error('找不到唯一有效的 Mac 签名身份（含私钥）。运行 pnpm updates:signing 查看准备步骤。');
};
const signingHelp = () => {
  stdout.write(`\nMac 本机升级测试签名：\n  1. 打开“钥匙串访问”，选择“登录”钥匙串。\n  2. 菜单“证书助理 → 创建证书”，名称填写 DesignHub Local Update Test。\n  3. 身份类型选择“自签名根证书”，证书类型选择“代码签名”。\n  4. 创建后打开该证书，在“信任”中为代码签名设置信任，按系统提示确认。\n  5. 运行 security find-identity -v -p codesigning，确认列出此身份。\n  6. 运行 pnpm updates:setup，填写该身份名称或 SHA-1。\n\n只用于本机测试；新旧版本必须使用同一证书及私钥。\n该方法保留原生更新器签名验证，但不能替代 Developer ID/公证或证明其他 Mac 可安装。\n脚本不会自动创建证书或修改系统信任。\n正式发布需要 Developer ID Application 身份及公证环境变量。\nWindows 测试包可未签名；正式包使用 Authenticode，配置见 docs/release/ONLINE-UPDATES.md。\n\n`);
  if (process.platform === 'darwin') stdout.write(identities());
};

const withPrompt = async (operation) => {
  const prompt = createInterface({ input: stdin, output: stdout });
  const ask = async (question, fallback) => (await prompt.question(`${question}${fallback ? ` [${fallback}]` : ''}：`)).trim() || fallback || '';
  try { return await operation(ask); } finally { prompt.close(); }
};
const setup = () => withPrompt(async (ask) => {
  let previous;
  try { previous = await loadUpdateConfig(root); } catch { /* First run. */ }
  stdout.write('\n更新通道配置（只保存公开配置，不保存账号密码）\n');
  const choice = await ask('通道：1 本机测试 / 2 正式发布', previous?.channel === 'stable' ? '2' : '1');
  if (!['1', '2'].includes(choice)) throw new Error('请选择 1 或 2。');
  const channel = choice === '2' ? 'stable' : 'test';
  const baseUrl = await ask('更新根地址', previous?.channel === channel ? previous.baseUrl : channel === 'test' ? 'http://127.0.0.1:18765/' : '');
  const arch = await ask('架构（Mac: arm64/x64；Windows: x64）', process.platform === 'darwin' ? process.arch : 'x64');
  let macIdentity = '';
  if (process.platform === 'darwin') {
    stdout.write(`\n${identities()}\n`);
    macIdentity = await ask('Mac 签名身份（无证书可留空，之后运行 updates:signing）', previous?.macIdentity || '');
  }
  const config = normalizeUpdateConfig({ channel, baseUrl, arch, macIdentity });
  await saveUpdateConfig(root, config);
  stdout.write(`\n已保存到 .designhub-updates/config.json\n通道：${channel}\n更新源：${config.baseUrl}${channel}/${config.platform}/${arch}/latest.json\n`);
  for (const issue of checkUpdatePrerequisites(config)) stdout.write(`待准备：${issue}\n`);
});
const readConfig = async () => {
  try { return await loadUpdateConfig(root); }
  catch (error) { if (error.code !== 'ENOENT') throw error; throw new Error('尚未配置。先运行 pnpm updates:setup。'); }
};
const doctor = async () => {
  const config = await readConfig();
  const issues = checkUpdatePrerequisites(config);
  if (Number(process.versions.node.split('.')[0]) < 22) issues.push('请安装 Node.js 22 或更高版本。');
  if (process.arch !== config.arch) issues.push(`请使用 ${config.arch} 版本的 Node.js 和依赖后构建，当前为 ${process.arch}。原生模块不能共用另一架构的 node_modules。`);
  try { await readFile(join(root, 'node_modules/electron/package.json')); } catch { issues.push('先运行 pnpm install。'); }
  if (config.platform === 'darwin') {
    try { execFileSync('/usr/bin/xcode-select', ['-p'], { stdio: 'pipe' }); } catch { issues.push('先运行 xcode-select --install。'); }
    if (config.macIdentity) { try { await verifyIdentity(config.macIdentity); } catch (error) { issues.push(error.message); } }
  }
  stdout.write(`\n平台：${config.platform}/${config.arch}\n通道：${config.channel}\n更新根地址：${config.baseUrl}\n`);
  if (issues.length) throw new Error(issues.join('\n'));
  stdout.write('本机构建准备检查通过。尚未验证服务器可达性或真实跨版本安装。\n');
};
const build = async () => {
  await doctor();
  const config = await readConfig();
  const versionArg = process.argv.find((arg) => arg.startsWith('--version='))?.slice('--version='.length);
  const suggestion = await suggestedVersion(root, config);
  const version = versionArg || await withPrompt((ask) => ask('构建版本号', suggestion));
  const result = await buildUpdateRelease({ root, config, version, notes: process.env.DESIGNHUB_RELEASE_NOTES || `${config.channel === 'test' ? '本机升级验证' : 'DesignHub 更新'} ${version}`, verifyIdentity,
    runBuild: async (env, target) => pnpm(['make', `--arch=${target.arch}`, '--targets', target.platform === 'darwin' ? '@electron-forge/maker-zip' : '@electron-forge/maker-squirrel'], env),
  });
  stdout.write(`\n构建完成。\n旧版/首装包：${result.installers}\n上传目录：${join(root, 'out/updates')}\n发现清单：${result.feed}\n\n首次：打开首装目录中的安装包，安装旧版。\n然后：构建更高版本，运行 pnpm updates:serve，在旧版设置中检查更新。\n服务器托管：先上传版本目录，再原子替换 latest.json。此脚本不会上传。\n`);
};
const serve = async () => {
  const config = await readConfig();
  const rootDirectory = join(root, 'out/updates');
  await mkdir(rootDirectory, { recursive: true });
  const url = new URL(config.baseUrl);
  const host = url.hostname === '[::1]' ? '::1' : url.hostname === 'localhost' ? 'localhost' : '127.0.0.1';
  const server = await startUpdateServer({ root: rootDirectory, port: config.port, prefix: url.pathname, host });
  stdout.write(`\n更新文件服务已启动：${server.url}\n文件目录：${rootDirectory}\n保持此窗口运行；Ctrl+C 停止。\n`);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) stdout.write('配置的是远程更新服务器：此命令只启动本机文件服务；请将 out/updates 的内容上传到服务器对应目录。\n');
  if (url.protocol !== 'http:') stdout.write('配置的是 HTTPS 地址：本机服务仅用于检查文件。线上请上传该目录，或由 HTTPS 反向代理转发。\n');
  const stop = () => { void server.close().then(() => process.exit(0)); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
};
const openInstallers = async () => {
  const previous = JSON.parse(await readFile(join(root, '.designhub-updates/last-build.json'), 'utf8'));
  const folder = previous.installers;
  if (process.platform === 'darwin') await run('/usr/bin/open', [folder]);
  else { const child = spawn('explorer.exe', [folder], { detached: true, stdio: 'ignore' }); child.on('error', () => stdout.write(`${folder}\n`)); child.unref(); }
};
const menu = async () => {
  stdout.write('\nDesignHub 更新助手\n1. 首次配置\n2. 环境检查\n3. 构建旧版/新版\n4. 启动本机更新服务\n5. 打开上次首装包目录\n6. Mac 测试签名指引\n0. 退出\n');
  const choice = await withPrompt((ask) => ask('请选择', '1'));
  const action = { '1': setup, '2': doctor, '3': build, '4': serve, '5': openInstallers, '6': signingHelp, '0': () => undefined }[choice];
  if (!action) throw new Error('请选择菜单中的编号。');
  await action();
};
const action = { setup, doctor, build, serve, signing: signingHelp, open: openInstallers, menu }[process.argv[2] || 'menu'];
try {
  if (!action) throw new Error('命令：setup / doctor / build [--version=0.1.0] / serve / signing / open');
  await action();
} catch (error) {
  stdout.write(`\n操作未完成：${error.code === 'EADDRINUSE' ? '更新服务端口已被占用，请先关闭已有服务或重新配置端口。' : error.message}\n`);
  process.exitCode = 1;
}
