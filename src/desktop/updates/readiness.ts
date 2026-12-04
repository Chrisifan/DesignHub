import type { createUpdateWorkGate } from './work-gate';

export const createInstallReadiness = (options: {
  gate: ReturnType<typeof createUpdateWorkGate>;
  prepareRenderer: () => Promise<void>;
  hasBackgroundWork: () => Promise<boolean>;
  flush: () => Promise<void>;
}) => {
  const prepare = async (): Promise<boolean> => {
    await options.prepareRenderer();
    if (!options.gate.acquire()) return false;
    if (await options.hasBackgroundWork()) return false;
    await options.flush();
    return !await options.hasBackgroundWork();
  };
  return { prepare, release: options.gate.release };
};
