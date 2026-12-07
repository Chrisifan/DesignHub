/** Prevent file repair from racing earlier IPC writes; environment scans stay independent. */
export const createHealthMaintenanceGate = () => {
  let active = false; let pending = 0;
  return {
    run: async <T>(channel: string, operation: () => T | Promise<T>): Promise<T> => {
      if (channel === 'environment:health') return operation();
      if (active) throw new Error('HEALTH_REPAIR_IN_PROGRESS');
      ++pending;
      try { return await operation(); } finally { --pending; }
    },
    acquire: () => {
      if (active) throw new Error('HEALTH_REPAIR_IN_PROGRESS');
      if (pending) throw new Error('HEALTH_REQUESTS_IN_FLIGHT');
      active = true;
    },
    release: () => { active = false; },
    isActive: () => active,
  };
};
