/** Metadata only: never pass conversation text, tool arguments or provider bodies. */
export type TraceContext = {
  purpose?: 'connection-test' | 'agent' | 'provider-call';
  traceId?: string;
  libraryId?: string;
  projectId?: string;
  runId?: string;
  messageId?: string;
  stepId?: string;
  callId?: string;
};
export type DiagnosticError = { code: string; kind?: string; status?: number; retryAfterSeconds?: number; providerCode?: string; requestId?: string };
export type AgentDiagnostic = TraceContext & {
  event: string;
  timestamp: string;
  state?: string;
  reason?: string;
  tool?: string;
  attempt?: number;
  durationMs?: number;
  stepCount?: number;
  plannerResult?: 'tool' | 'delivery' | 'final' | 'complete' | 'invalid-action';
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  contextWindow?: number;
  inputBudget?: number;
  capacitySource?: 'provider' | 'catalog' | 'manual' | 'fallback';
  model?: string;
  requestId?: string;
  usageSource?: 'provider' | 'estimated';
  compactionStatus?: 'running' | 'completed' | 'failed';
  taskIds?: string[];
  downloadPhase?: 'headers' | 'body';
  receivedBytes?: number;
  contentLength?: number;
  error?: DiagnosticError;
};
const safeCode = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,199}$/u.test(value);
export const diagnosticError = (error: unknown): DiagnosticError => {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : {};
  const kind = ['http', 'rate_limited', 'invalid_response', 'cancelled', 'capability'].includes(String(value.kind)) ? String(value.kind) : undefined;
  const code = error instanceof Error && /^[A-Z][A-Z0-9_]{2,100}$/u.test(error.message) ? error.message
    : kind === 'cancelled' || value.name === 'AbortError' ? 'CANCELLED'
    : kind === 'invalid_response' ? 'PROVIDER_RESPONSE_INVALID'
    : kind === 'rate_limited' ? 'PROVIDER_RATE_LIMITED'
    : kind === 'http' ? 'PROVIDER_HTTP_ERROR'
    : kind === 'capability' ? 'PROVIDER_CAPABILITY_ERROR' : 'AGENT_TOOL_FAILED';
  return { code, ...(kind ? { kind } : {}),
    ...(Number.isInteger(value.status) && Number(value.status) >= 100 && Number(value.status) <= 599 ? { status: Number(value.status) } : {}),
    ...(typeof value.retryAfterSeconds === 'number' && Number.isFinite(value.retryAfterSeconds) && value.retryAfterSeconds >= 0 ? { retryAfterSeconds: value.retryAfterSeconds } : {}),
    ...(safeCode(value.providerCode) ? { providerCode: value.providerCode } : {}),
    ...(safeCode(value.requestId) ? { requestId: value.requestId } : {}),
  };
};
