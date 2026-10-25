import { expect, it, vi } from 'vitest';

import { appendProviderRequestLog } from './provider-request-log';

it('appends provider request diagnostics to a dedicated local JSONL log', async () => {
  const makeDirectory = vi.fn(async () => undefined);
  const append = vi.fn(async () => undefined);
  const record = {
    requestId: 'client-request-1',
    path: '/chat/completions',
    capability: 'vision-analysis' as const,
    model: 'vision-model',
    outcome: 'http_error' as const,
    durationMs: 12_345,
    status: 524,
    retryAfterSeconds: 120,
    responseHeaders: { 'x-request-id': 'provider-request-1' },
  };

  await appendProviderRequestLog('/profile/logs', record, {
    makeDirectory,
    append,
    timestamp: '2026-10-25T13:56:59.000Z',
  });

  expect(makeDirectory).toHaveBeenCalledWith('/profile/logs', { recursive: true });
  expect(append).toHaveBeenCalledWith('/profile/logs/provider-requests.jsonl', `${JSON.stringify({
    timestamp: '2026-10-25T13:56:59.000Z',
    ...record,
  })}\n`, 'utf8');
});
