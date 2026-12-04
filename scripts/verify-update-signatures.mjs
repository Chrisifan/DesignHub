import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const verifyUpdateSignatures = async ({ platform, arch, packagePath, setupPath, channel = 'stable', appName = 'DesignHub', macIdentity }) => {
  if (!['test', 'stable'].includes(channel)) throw new Error('INVALID_UPDATE_CHANNEL');
  if (platform !== process.platform) throw new Error('SIGNATURE_VERIFICATION_REQUIRES_NATIVE_HOST');
  if (channel === 'test' && platform === 'win32') return;
  const directory = await mkdtemp(join(tmpdir(), 'designhub-signature-'));
  const run = (command, args, env = process.env) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env });
  try {
    if (platform === 'darwin') {
      const team = process.env.APPLE_TEAM_ID;
      if (channel === 'stable' && (!team || !/^[A-Z0-9]{10}$/u.test(team))) throw new Error('APPLE_TEAM_ID_REQUIRED');
      run('/usr/bin/ditto', ['-x', '-k', packagePath, directory]);
      const apps = (await readdir(directory)).filter((name) => name.endsWith('.app'));
      if (apps.length !== 1) throw new Error('EXPECTED_ONE_APPLICATION');
      const appPath = join(directory, apps[0]);
      if (channel === 'stable') {
        run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', `anchor apple generic and certificate leaf[subject.OU] = "${team}"`, appPath]);
        run('/usr/sbin/spctl', ['--assess', '--type', 'execute', appPath]);
      } else {
        if (!macIdentity || macIdentity === '-') throw new Error('MAC_TEST_SIGNING_IDENTITY_REQUIRED');
        const identities = run('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']);
        const matches = [...identities.matchAll(/([A-F\d]{40}) "([^"]+)"/gu)].filter((entry) => entry[1] === macIdentity.toUpperCase() || entry[2] === macIdentity);
        if (matches.length !== 1) throw new Error('MAC_TEST_SIGNING_IDENTITY_NOT_FOUND');
        run('/usr/bin/codesign', ['--verify', '--deep', '--strict', '-R', `certificate leaf = H"${matches[0][1]}"`, appPath]);
      }
      run('/usr/bin/lipo', ['-verify_arch', arch, join(appPath, `Contents/MacOS/${appName}`)]);
    } else {
      const thumbprint = process.env.DESIGNHUB_WINDOWS_CERT_THUMBPRINT;
      if (!thumbprint || !/^[a-f\d]{40}$/iu.test(thumbprint) || !setupPath) throw new Error('WINDOWS_CERT_THUMBPRINT_REQUIRED');
      const env = { ...process.env, DESIGNHUB_VERIFY_PACKAGE: packagePath, DESIGNHUB_VERIFY_DIRECTORY: directory, DESIGNHUB_VERIFY_SETUP: setupPath };
      run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        [System.IO.Compression.ZipFile]::ExtractToDirectory($env:DESIGNHUB_VERIFY_PACKAGE, $env:DESIGNHUB_VERIFY_DIRECTORY)
        $apps = @(Get-ChildItem -LiteralPath $env:DESIGNHUB_VERIFY_DIRECTORY -Recurse -Filter DesignHub.exe)
        if ($apps.Count -ne 1) { throw 'EXPECTED_ONE_APPLICATION' }
        foreach ($file in @($apps[0].FullName, $env:DESIGNHUB_VERIFY_SETUP)) {
          $signature = Get-AuthenticodeSignature -LiteralPath $file
          if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $env:DESIGNHUB_WINDOWS_CERT_THUMBPRINT) { throw 'SIGNATURE_INVALID' }
        }
      `], env);
      const findApplication = async (root) => {
        for (const entry of await readdir(root, { withFileTypes: true })) {
          const path = join(root, entry.name);
          if (entry.isDirectory()) { const found = await findApplication(path); if (found) return found; }
          else if (entry.name === 'DesignHub.exe') return path;
        }
      };
      const application = await findApplication(directory);
      const bytes = await readFile(application);
      if (bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4) !== 0x8664 || arch !== 'x64') throw new Error('WRONG_PACKAGE_ARCHITECTURE');
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
};
