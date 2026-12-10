import { buildAgentContext, type AgentContextBuildResult, type AgentContextSection } from './context-budget';
import type { AgentRunMessage } from './run-model';

export type PlannerContextInput = {
  required: readonly AgentContextSection[];
  optional: readonly AgentContextSection[];
  summary?: string;
  recentMessages: readonly AgentRunMessage[];
  maxInputTokens: number;
  countTokens: (text: string) => number;
};

export const compileAgentPlannerContext = (input: PlannerContextInput): AgentContextBuildResult => {
  const conversation = [
    ...(input.summary?.trim() ? [{ id: 'conversation-summary', text: `Summary of older conversation (later user instructions take priority):\n${input.summary.trim()}` }] : []),
    ...(input.recentMessages.length ? [{ id: 'recent-messages', text: `Recent user messages, verbatim and in order:\n${input.recentMessages.map((message) => `User: ${message.text}${message.assetIds?.length ? `\nAttached image IDs: ${message.assetIds.join(', ')}` : ''}`).join('\n\n')}` }] : []),
  ];
  return buildAgentContext({
    required: [...conversation, ...input.required],
    optional: input.optional,
    maxInputTokens: input.maxInputTokens,
    countTokens: input.countTokens,
    countTokensIsEstimate: true,
  });
};

export type CompactionSelection = { messages: AgentRunMessage[]; coveredThroughMessageId: string; characterCount: number };
export const selectMessagesForCompaction = (
  messages: readonly AgentRunMessage[],
  coveredThroughMessageId?: string,
  options: { keepRecentCount?: number; maxMessages?: number; maxCharacters?: number } = {},
): CompactionSelection | undefined => {
  const keepRecentCount = Math.max(1, Math.min(12, options.keepRecentCount ?? 4));
  const maxMessages = Math.max(1, Math.min(64, options.maxMessages ?? 32));
  const maxCharacters = Math.max(1000, Math.min(48_000, options.maxCharacters ?? 24_000));
  const coveredIndex = coveredThroughMessageId === undefined ? -1 : messages.findIndex((message) => message.id === coveredThroughMessageId);
  if (coveredThroughMessageId !== undefined && coveredIndex < 0) throw new Error('AGENT_CONTEXT_COVERAGE_INVALID');
  const firstEligible = coveredIndex + 1;
  const lastEligible = Math.max(firstEligible, messages.length - keepRecentCount);
  const selected: AgentRunMessage[] = [];
  let characterCount = 0;
  for (let index = firstEligible; index < lastEligible && selected.length < maxMessages; index++) {
    const message = messages[index]!;
    const nextCount = characterCount + message.text.length;
    if (selected.length && nextCount > maxCharacters) break;
    selected.push({ ...message, text: message.text.slice(0, maxCharacters - characterCount) });
    characterCount = Math.min(maxCharacters, nextCount);
  }
  const last = selected.at(-1);
  return last ? { messages: selected, coveredThroughMessageId: last.id, characterCount } : undefined;
};

export const isCompactionUseful = (estimatedTokens: number, inputLimit: number, threshold = 0.8): boolean => {
  if (!Number.isSafeInteger(estimatedTokens) || estimatedTokens < 0 || !Number.isSafeInteger(inputLimit) || inputLimit <= 0 || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new Error('AGENT_CONTEXT_BUDGET_INVALID');
  return estimatedTokens >= Math.floor(inputLimit * threshold);
};
