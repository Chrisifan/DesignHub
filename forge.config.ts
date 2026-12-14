import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { VitePlugin } from '@electron-forge/plugin-vite';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const updateChannel = process.env.DESIGNHUB_UPDATE_CHANNEL || 'stable';
if (!['test', 'stable'].includes(updateChannel)) throw new Error('INVALID_UPDATE_CHANNEL');
const testUpdate = updateChannel === 'test';
const buildVersion = process.env.DESIGNHUB_BUILD_VERSION;
if (buildVersion && !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u.test(buildVersion)) throw new Error('STABLE_BUILD_VERSION_REQUIRED');
// The channel controls transport/signing policy, not the installed application identity.
const appName = 'Formelier';
const packageName = 'formelier';
const iconBase = new URL(process.env.DESIGNHUB_UPDATE_BASE_URL || 'http://118.25.196.78/designhub/');
if (!iconBase.pathname.endsWith('/')) iconBase.pathname += '/';
const iconUrl = new URL('formelier.ico', iconBase).href;
const mutatePackage = (value: Record<string, unknown>): Record<string, unknown> => ({ ...value, name: packageName, productName: appName, ...(buildVersion ? { version: buildVersion } : {}) });
const updatePackagedMetadata = async (_config: unknown, buildPath: string): Promise<void> => {
  const path = join(buildPath, 'package.json');
  await writeFile(path, JSON.stringify(mutatePackage(JSON.parse(await readFile(path, 'utf8'))), null, 2));
};

const windowsSign = !testUpdate && process.env.DESIGNHUB_WINDOWS_CERT_FILE ? {
  certificateFile: process.env.DESIGNHUB_WINDOWS_CERT_FILE,
  certificatePassword: process.env.DESIGNHUB_WINDOWS_CERT_PASSWORD,
  timestampServer: 'http://timestamp.digicert.com',
} : undefined;

const sharpRuntimePackages = [
  'sharp',
  'color',
  'color-convert',
  'color-name',
  'color-string',
  'detect-libc',
  'is-arrayish',
  'semver',
  'simple-swizzle',
  'tesseract.js',
  'tesseract.js-core',
  'bmp-js',
  'is-url',
  'zlibjs',
  'idb-keyval',
  'node-fetch',
  'whatwg-url',
  'tr46',
  'webidl-conversions',
  'regenerator-runtime',
  'wasm-feature-detect',
];

const isSharpRuntimeFile = (file: string): boolean => sharpRuntimePackages.some((packageName) => (
  file === `/node_modules/${packageName}` || file.startsWith(`/node_modules/${packageName}/`)
));

const retainViteOutputAndNativeStorage = (file: string): boolean => Boolean(file)
  && file !== '/package.json'
  && file !== '/THIRD_PARTY_NOTICES.md'
  && file !== '/licenses'
  && !file.startsWith('/licenses/')
  && !file.startsWith('/.vite')
  && file !== '/node_modules'
  && file !== '/node_modules/better-sqlite3'
  && !file.startsWith('/node_modules/better-sqlite3/')
  && file !== '/node_modules/@napi-rs'
  && file !== '/node_modules/@napi-rs/keyring'
  && !file.startsWith('/node_modules/@napi-rs/keyring/')
  && !file.startsWith('/node_modules/@napi-rs/keyring-')
  && !isSharpRuntimeFile(file)
  && file !== '/node_modules/@tesseract.js-data'
  && !file.startsWith('/node_modules/@tesseract.js-data/')
  && file !== '/node_modules/@img'
  && !file.startsWith('/node_modules/@img/');

const config = {
  packagerConfig: {
    name: appName,
    executableName: appName,
    icon: 'build/icons/formelier',
    appBundleId: 'com.chrisifan.designhub',
    ...(buildVersion ? { appVersion: buildVersion } : {}),
    ...(process.env.DESIGNHUB_MAC_SIGN_IDENTITY ? { osxSign: { identity: process.env.DESIGNHUB_MAC_SIGN_IDENTITY, ...(testUpdate ? { preAutoEntitlements: false, preEmbedProvisioningProfile: false, optionsForFile: () => ({ timestamp: 'none' }) } : {}) } } : {}),
    ...(!testUpdate && process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID ? {
      osxNotarize: { appleId: process.env.APPLE_ID, appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD, teamId: process.env.APPLE_TEAM_ID },
    } : {}),
    ...(windowsSign ? { windowsSign } : {}),
    asar: { unpack: '**/node_modules/{tesseract.js,tesseract.js-core}/**/*', unpackDir: 'node_modules/@img/sharp-*/lib' },
    ignore: retainViteOutputAndNativeStorage
  },
  rebuildConfig: {},
  hooks: {
    readPackageJson: async (_config: unknown, value: Record<string, unknown>) => mutatePackage(value),
    packageAfterCopy: updatePackagedMetadata,
    packageAfterPrune: updatePackagedMetadata,
  },
  makers: [
    { name: '@electron-forge/maker-dmg', config: { name: appName } },
    { name: '@electron-forge/maker-squirrel', config: { name: packageName, authors: 'Formelier', setupIcon: 'build/icons/formelier.ico', iconUrl, noDelta: true, ...(windowsSign ? { windowsSign } : {}) } },
    { name: '@electron-forge/maker-zip', config: {} },
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new VitePlugin({
      build: [
        { entry: 'src/desktop/main.ts', config: 'vite.main.config.ts' },
        { entry: 'src/desktop/preload.ts', config: 'vite.preload.config.ts' },
        { entry: 'src/desktop/services/psd-writer.ts', config: 'vite.psd-worker.config.ts' }
      ],
      renderer: [{ name: 'main_window', config: 'vite.config.ts' }]
    })
  ]
} satisfies ForgeConfig;

export default config;
