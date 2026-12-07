export const createUpdateWorkGate = () => {
  let pending = 0;
  let fenced = false;
  const failedSaves = new Set<string>();
  const saveChannels = new Set([
    'designer:save-state', 'profile:save', 'project:update-metadata', 'project:save-canvas-layout',
    'provider:config-save', 'provider:status-save', 'task:save', 'workspace:settings-save',
    'design-agent:settings-save', 'design-agent:memory-update', 'design-agent:control', 'design-agent:message',
  ]);
  const saveIdentity = (channel: string, input: unknown): string => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return 'application';
    const value = input as Record<string, unknown>;
    const libraryId = typeof value.libraryId === 'string' ? value.libraryId : '';
    const projectId = typeof value.projectId === 'string' ? value.projectId : '';
    if (channel === 'project:update-metadata' || channel === 'project:save-canvas-layout' || channel === 'design-agent:memory-update' || channel === 'design-agent:message') return `${libraryId}:${projectId}`;
    if (channel === 'design-agent:control') return `${libraryId}:${projectId}:${String(value.runId ?? '')}`;
    if (channel === 'task:save') return libraryId;
    return 'application';
  };
  const run = async <T>(channel: string, operation: () => T | Promise<T>, input?: unknown): Promise<T> => {
    if (fenced) throw new Error('UPDATE_INSTALLING');
    pending += 1;
    const save = saveChannels.has(channel);
    const key = `${channel}:${saveIdentity(channel, input)}`;
    try {
      const result = await operation();
      if (save) {
        if (result === false || result === null) failedSaves.add(key);
        else failedSaves.delete(key);
      }
      return result;
    } catch (error) { if (save) failedSaves.add(key); throw error; }
    finally { pending -= 1; }
  };
  const acquire = (): boolean => {
    if (fenced || pending > 0 || failedSaves.size > 0) return false;
    fenced = true; return true;
  };
  return { run, acquire, release: () => { fenced = false; } };
};
