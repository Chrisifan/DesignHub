import { expect, it, vi } from 'vitest';
import { createInstallReadiness } from './readiness';
import { createUpdateWorkGate } from './work-gate';

it('flushes the renderer before fencing writes, then rejects active background work', async () => {
  const gate = createUpdateWorkGate();
  let active = true;
  const readiness = createInstallReadiness({ gate, prepareRenderer: async () => { await gate.run('settings:save', async () => true); }, hasBackgroundWork: async () => active, flush: async () => undefined });
  expect(await readiness.prepare()).toBe(false);
  readiness.release();
  active = false;
  expect(await readiness.prepare()).toBe(true);
  await expect(gate.run('project:create', async () => true)).rejects.toThrow('UPDATE_INSTALLING');
  readiness.release();
});
it('does not restart if background persistence fails', async () => {
  const flush = vi.fn(async () => { throw new Error('DISK_FULL'); });
  const readiness = createInstallReadiness({ gate: createUpdateWorkGate(), prepareRenderer: async () => undefined, hasBackgroundWork: async () => false, flush });
  await expect(readiness.prepare()).rejects.toThrow('DISK_FULL');
  readiness.release();
});
