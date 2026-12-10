import type { ProjectLibraryHandle } from '../../features/project-library/open-project-library';
import type { ToolActivity } from '../../features/delivery/tool-activity';
import { saveToolActivity } from '../storage/tool-activity-store';

export const recordToolOperation = async <T>(
  library: ProjectLibraryHandle,
  activity: ToolActivity,
  operation: () => Promise<T | null>,
  resultPath?: (result: T) => string,
): Promise<T | null> => {
  await saveToolActivity(library, activity);
  try {
    const result = await operation();
    // The session record is updated before disk IO. A history-write failure must
    // not turn an already exported file or copied image into a failed operation.
    await saveToolActivity(library, { ...activity, state: result === null ? 'cancelled' : 'completed', updatedAt: new Date().toISOString(), ...(result !== null && resultPath ? { path: resultPath(result) } : {}) }).catch(() => undefined);
    return result;
  } catch (error) {
    const code = error instanceof Error ? error.message : 'TOOL_FAILED';
    await saveToolActivity(library, { ...activity, state: code.includes('CANCELLED') ? 'cancelled' : 'failed', error: code.slice(0, 1000), updatedAt: new Date().toISOString() }).catch(() => undefined);
    throw error;
  }
};
