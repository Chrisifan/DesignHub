import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const isVersion = (value) => typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(value) && value.split('.').every((part) => Number.isSafeInteger(Number(part)));

export const normalizeUpdateConfig = (value, platform = process.platform) => {
  if (!['darwin', 'win32'].includes(platform)) throw new Error('请在 macOS 或 Windows 原生环境构建。');
  const channel = value.channel ?? 'test';
  if (!['test', 'stable'].includes(channel)) throw new Error('通道只能为 test 或 stable。');
  const arch = value.arch ?? (platform === 'darwin' ? process.arch : 'x64');
  if (!(platform === 'darwin' ? ['arm64', 'x64'] : ['x64']).includes(arch)) throw new Error('不支持此平台架构。');
  const url = new URL(value.baseUrl || (channel === 'test' ? 'http://127.0.0.1:18765/' : ''));
  const localHttp = channel === 'test' && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  const testHttp = localHttp || channel === 'test' && url.protocol === 'http:' && url.hostname === '118.25.196.78';
  if ((url.protocol !== 'https:' && !testHttp) || url.username || url.password || url.search || url.hash) throw new Error('正式通道需要 HTTPS；测试通道额外允许本机或 118.25.196.78 实验服务器的 HTTP。');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  const port = Number(value.port ?? (localHttp ? url.port || 80 : 18765));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须在 1–65535 之间。');
  if (localHttp && port !== Number(url.port || 80)) throw new Error('服务端口与更新地址不一致。');
  const macIdentity = typeof value.macIdentity === 'string' ? value.macIdentity.trim() : '';
  if (macIdentity === '-') throw new Error('Mac 原生自动升级不能使用 ad-hoc 签名。');
  return { schemaVersion: 1, channel, platform, arch, baseUrl: url.href, port, macIdentity };
};

export const saveUpdateConfig = async (root, value) => {
  const config = normalizeUpdateConfig(value, value.platform);
  await mkdir(join(root, '.designhub-updates'), { recursive: true });
  await writeFile(join(root, '.designhub-updates/config.json'), `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
};
export const loadUpdateConfig = async (root, platform = process.platform) => {
  const value = JSON.parse(await readFile(join(root, '.designhub-updates/config.json'), 'utf8'));
  if (value.platform !== platform) throw new Error('此配置来自另一平台；请在本机重新运行 updates:setup。');
  return normalizeUpdateConfig(value, platform);
};

export const buildEnvironment = (config, version, inherited = process.env) => {
  if (!isVersion(version)) throw new Error('版本号格式必须为 major.minor.patch，例如 0.1.1。');
  const env = { ...inherited };
  if (config.channel === 'test') {
    for (const key of ['APPLE_ID', 'APPLE_TEAM_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'DESIGNHUB_WINDOWS_CERT_FILE', 'DESIGNHUB_WINDOWS_CERT_PASSWORD', 'DESIGNHUB_WINDOWS_CERT_THUMBPRINT']) delete env[key];
  }
  delete env.DESIGNHUB_MAC_SIGN_IDENTITY;
  if (config.macIdentity) env.DESIGNHUB_MAC_SIGN_IDENTITY = config.macIdentity;
  return { ...env, DESIGNHUB_UPDATE_CHANNEL: config.channel, DESIGNHUB_UPDATE_BASE_URL: config.baseUrl, DESIGNHUB_RELEASE_ARCH: config.arch, DESIGNHUB_BUILD_VERSION: version };
};

export const checkUpdatePrerequisites = (config, env = process.env) => {
  const issues = [];
  if (config.platform === 'darwin' && !config.macIdentity) issues.push('缺少 Mac 签名身份：运行 updates:setup 填写钥匙串中的代码签名证书；不能用 ad-hoc 签名验证原生安装。');
  if (config.channel === 'stable') {
    const required = config.platform === 'darwin' ? ['APPLE_ID', 'APPLE_TEAM_ID', 'APPLE_APP_SPECIFIC_PASSWORD'] : ['DESIGNHUB_WINDOWS_CERT_FILE', 'DESIGNHUB_WINDOWS_CERT_PASSWORD', 'DESIGNHUB_WINDOWS_CERT_THUMBPRINT'];
    for (const key of required) if (!env[key]) issues.push(`缺少环境变量 ${key}。`);
  }
  return issues;
};
