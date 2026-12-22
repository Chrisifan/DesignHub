import { agentPricedOperations, type AgentBudgetCost, type AgentRun } from './run-model';

/** Entry prices are user-configured ceilings. Provider reports are tracked independently. */
export const reservedAgentCost = (run: AgentRun, additional: AgentBudgetCost = {}): number | undefined => {
  const rates = run.executionLimits?.ratesMicros;
  const prior = run.budget.costReservation;
  const bookedUsage = prior?.usage ?? run.budget.requestStart;
  let total = prior?.micros ?? 0;
  for (const kind of agentPricedOperations) {
    const calls = run.budget.used[kind] - (bookedUsage?.[kind] ?? 0) + (additional[kind] ?? 0);
    if (!calls) continue;
    const rate = rates?.[kind];
    if (rate === undefined) return undefined;
    total += rate * calls;
  }
  return Number.isSafeInteger(total) ? total : undefined;
};

export const agentCostPauseReason = (run: AgentRun, cost: AgentBudgetCost): string | undefined => {
  const cap = run.executionLimits?.maxCostMicros;
  if (cap === undefined || !agentPricedOperations.some(kind => cost[kind])) return undefined;
  const amount = reservedAgentCost(run, cost);
  return amount === undefined ? 'AGENT_COST_RATE_REQUIRED' : amount > cap ? 'AGENT_COST_LIMIT_EXCEEDED' : undefined;
};
