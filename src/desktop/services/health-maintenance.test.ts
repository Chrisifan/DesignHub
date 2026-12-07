import { expect, it } from 'vitest';
import { createHealthMaintenanceGate } from './health-maintenance';
it('prevents repair while an earlier business request is pending and fences new requests during repairs', async () => {
  const gate = createHealthMaintenanceGate();
  let finish!: () => void;
  const pending = gate.run('project:save', () => new Promise<void>((resolve) => { finish = resolve; }));
  expect(() => gate.acquire()).toThrow('HEALTH_REQUESTS_IN_FLIGHT');
  finish(); await pending;
  gate.acquire();
  await expect(gate.run('design-agent:message', async () => true)).rejects.toThrow('HEALTH_REPAIR_IN_PROGRESS');
  await expect(gate.run('environment:health', async () => 'report')).resolves.toBe('report');
  gate.release();
  await expect(gate.run('project:save', async () => true)).resolves.toBe(true);
});
it('releases pending accounting on request failure', async () => {
  const gate = createHealthMaintenanceGate();
  await expect(gate.run('project:list', async () => { throw new Error('read failed'); })).rejects.toThrow('read failed');
  expect(() => gate.acquire()).not.toThrow();
});
