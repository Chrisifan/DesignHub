import { AsyncLocalStorage } from 'node:async_hooks';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentDiagnostic, TraceContext } from '../features/agent/diagnostics';

const context = new AsyncLocalStorage<TraceContext>();
export const currentTraceContext = (): TraceContext => ({ ...context.getStore() });
export const withTraceContext = <T>(trace: TraceContext, operation: () => Promise<T>): Promise<T> => context.run({ ...context.getStore(), ...trace }, operation);
const token = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/u.test(value);
/** An allowlist is deliberate: no text, arguments, image bytes, URLs or raw errors. */
export const createAgentDiagnosticWriter = (directory: string) => {
  let writes = Promise.resolve();
  return (input: AgentDiagnostic): Promise<void> => {
    const record: Record<string, unknown> = { timestamp: input.timestamp, event: token(input.event) ? input.event : 'diagnostic.invalid' };
    for (const key of ['purpose', 'traceId', 'libraryId', 'projectId', 'runId', 'messageId', 'stepId', 'callId', 'state', 'reason', 'tool'] as const) if (token(input[key])) record[key] = input[key];
    for (const key of ['attempt', 'durationMs', 'stepCount'] as const) if (typeof input[key] === 'number' && Number.isFinite(input[key]) && input[key]! >= 0) record[key] = input[key];
    if (input.plannerResult && ['tool', 'delivery', 'final', 'complete', 'invalid-action'].includes(input.plannerResult)) record.plannerResult = input.plannerResult;
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'contextWindow', 'inputBudget'] as const) if (Number.isSafeInteger(input[key]) && input[key]! >= 0 && input[key]! <= 2_000_000) record[key] = input[key];
    if (input.capacitySource && ['provider', 'catalog', 'manual', 'fallback'].includes(input.capacitySource)) record.capacitySource = input.capacitySource;
    if (input.model && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/u.test(input.model)) record.model = input.model;
    if (token(input.requestId)) record.requestId = input.requestId;
    if (input.usageSource && ['provider', 'estimated'].includes(input.usageSource)) record.usageSource = input.usageSource;
    if (input.compactionStatus && ['running', 'completed', 'failed'].includes(input.compactionStatus)) record.compactionStatus = input.compactionStatus;
    if (input.taskIds) record.taskIds = input.taskIds.filter(token).slice(0, 512);
    if (input.downloadPhase === 'headers' || input.downloadPhase === 'body') record.downloadPhase = input.downloadPhase;
    for (const key of ['receivedBytes', 'contentLength'] as const) if (Number.isSafeInteger(input[key]) && input[key]! >= 0) record[key] = input[key];
    if (input.error) {
      const error: Record<string, unknown> = {};
      for (const key of ['code', 'kind', 'providerCode', 'requestId'] as const) if (token(input.error[key])) error[key] = input.error[key];
      for (const key of ['status', 'retryAfterSeconds'] as const) if (typeof input.error[key] === 'number' && Number.isFinite(input.error[key])) error[key] = input.error[key];
      record.error = error;
    }
    const line = `${JSON.stringify(record)}\n`;
    const pending = writes.catch(() => undefined).then(async () => {
      await mkdir(directory, { recursive: true });
      await appendFile(join(directory, 'agent-events.jsonl'), line, { encoding: 'utf8', mode: 0o600 });
    });
    writes = pending;
    return pending;
  };
};
