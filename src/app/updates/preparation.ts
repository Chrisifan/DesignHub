export const createUpdatePreparation = () => {
  const flushers = new Set<() => Promise<void>>();
  const register = (flush: () => Promise<void>): (() => void) => {
    flushers.add(flush);
    return () => { flushers.delete(flush); };
  };
  const flush = async (): Promise<void> => { await Promise.all([...flushers].map((operation) => operation())); };
  return { register, flush };
};

export const updatePreparation = createUpdatePreparation();
