import { agentRequestSteps, type AgentArtifact, type AgentRun, type AgentStep } from './run-model';

/** Recovery links preserve the failed attempt instead of deleting its audit history. */
export const agentRecoveredStepIds = (run: AgentRun): Set<string> => {
  const current = agentRequestSteps(run);
  const recovered = new Set<string>();
  for (const step of current) {
    if (step.state !== 'completed' || step.acceptance?.status === 'failed') continue;
    let previous = step.recoveryOf;
    while (previous && !recovered.has(previous)) {
      const target = current.find((entry) => entry.id === previous);
      if (!target || target.tool !== step.tool) break;
      recovered.add(previous);
      previous = target.recoveryOf;
    }
  }
  return recovered;
};

export const agentEffectiveStep = (run: AgentRun, id: string): AgentStep | undefined => {
  const seen = new Set<string>();
  const follow = (target: string): AgentStep | undefined => {
    const original = run.steps.find((entry) => entry.id === target);
    if (!original || seen.has(target)) return original;
    seen.add(target);
    for (const retry of [...run.steps].reverse().filter((entry) => entry.recoveryOf === target && entry.messageId === original.messageId && entry.tool === original.tool)) {
      const result = follow(retry.id);
      if (result?.state === 'completed' && result.acceptance?.status !== 'failed') return result;
    }
    return original;
  };
  return follow(id);
};

export const agentStepImages = (run: AgentRun, id: string): AgentArtifact[] => {
  let step = agentEffectiveStep(run, id);
  const seen = new Set<string>();
  while (step?.reusedFrom && !seen.has(step.id)) { seen.add(step.id); step = agentEffectiveStep(run, step.reusedFrom); }
  return step ? run.artifacts.filter((artifact) => artifact.sourceStepId === step!.id && artifact.kind === 'image') : [];
};

export const agentUnresolvedSteps = (run: AgentRun): AgentStep[] => {
  const recovered = agentRecoveredStepIds(run);
  return agentRequestSteps(run).filter((step) => ['failed', 'blocked', 'unknown', 'waiting-input'].includes(step.state)
    && !recovered.has(step.id) && !(step.state === 'failed' && step.attempt === 0 && /^(?:AGENT_PLAN|AGENT_DELIVERY_(?:INVALID|SLOT)|AGENT_RECOVERY_INVALID|AGENT_TOOL_(?:UNAVAILABLE|PARAMS_INVALID|ARGUMENTS_INVALID))/u.test(step.errorCode ?? '')));
};
