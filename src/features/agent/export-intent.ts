import { agentRequestMessage, type AgentRun, type AgentStepInput } from './run-model';

/** Only the current user request can authorize writing a separate exported file. */
export const agentExportRequested = (run: Pick<AgentRun, 'goal' | 'messages'>): boolean => {
  const message = (agentRequestMessage(run)?.text ?? run.goal)
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"|'[^']*'|`[^`]*`/gu, '');
  let requested = false;
  for (const clause of message.split(/[，,。.!！;；\n]/u)) {
    if (!/导出|(?:保存|下载).{0,6}(?:本地|文件|电脑|桌面|目录|文件夹)|\bexport\b|\b(?:save|download)\b.{0,30}\b(?:file|locally|disk|desktop|folder|png|jpg|jpeg|pdf|webp|psd)\b/iu.test(clause)) continue;
    requested = !/不要|不用|无需|不必|(?<!分)别|禁止|不需要|取消|怎么|如何|为什么|什么是|是否|[?？]|\b(?:don['’]?t|do not|never|without|cancel|how|why|what|can i)\b/iu.test(clause);
  }
  return requested;
};

/** Remove the export branch, including replies claiming the suppressed export succeeded. */
export const removeUnrequestedExports = (steps: AgentStepInput[]): AgentStepInput[] => {
  const removed = new Set(steps.filter(({ tool }) => tool === 'export-image').map(({ id }) => id));
  // A final reply can claim export success without declaring its dependency.
  if (removed.size) for (const step of steps) if (step.tool === 'discuss' && step.params.purpose !== 'progress') removed.add(step.id);
  let changed = true;
  while (changed) {
    changed = false;
    for (const step of steps) if (!removed.has(step.id) && step.dependsOn?.some((id) => removed.has(id))) { removed.add(step.id); changed = true; }
  }
  return steps.filter(({ id }) => !removed.has(id));
};
