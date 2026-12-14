import { test, expect } from 'playwright/test';
import { build } from 'vite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import electronPath from 'electron';
import mainConfig from '../../vite.main.config';

test('the production main bundle renders a PNG without a browser canvas', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'formelier-feishu-qr-'));
  try {
    await build({
      ...mainConfig, configFile: false, logLevel: 'error',
      build: { ...mainConfig.build, outDir: directory, lib: { entry: resolve('tests/fixtures/feishu-qr-probe.ts'), formats: ['cjs'], fileName: 'probe' } },
    });
    const { stdout } = await promisify(execFile)(String(electronPath), [join(directory, 'probe.cjs'), '--user-data-dir=' + join(directory, 'profile')], { cwd: directory, timeout: 15000, env: { ...process.env, NODE_PATH: '' } });
    expect(stdout).toContain('"png":true');
    expect(JSON.parse(stdout.trim().split('\n').at(-1)!)).toMatchObject({ width: 320, height: 320 });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
