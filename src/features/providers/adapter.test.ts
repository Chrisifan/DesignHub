import { describe, expect, it, vi } from 'vitest';

import {
  createLocalCancellation,
  createOpenAICompatibleAdapter,
  providerCapabilityMatrix,
} from './adapter';

const response = (body: unknown, status = 200, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADElEQVR42mP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC';
const jpegBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBD';

describe('OpenAI-compatible provider adapter', () => {
  it.each(['images', 'responses'] as const)('requests real transparent PNG layers through %s transport', async (imageTransport) => {
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', imageTransport, fetch: async (_url, init) => {
      if (imageTransport === 'images') {
        const form = init?.body as FormData;
        expect(form.get('background')).toBe('transparent');
        expect(form.get('output_format')).toBe('png');
        return response({ data: [{ b64_json: pngBase64 }] });
      }
      const body = JSON.parse(String(init?.body));
      expect(body.tools[0]).toMatchObject({ background: 'transparent', output_format: 'png' });
      return response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
    } });
    await adapter.editImage({ prompt: 'Extract one layer', image: new Blob(['image'], { type: 'image/png' }), requiresTransparency: true });
  });
  it('treats the complete alpha mask as the edit area instead of restricting watermark removal to the first rectangle', async () => {
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: async (_url, init) => {
      const form = init?.body as FormData;
      expect(form.has('mask')).toBe(true);
      expect(form.has('region')).toBe(false);
      expect(String(form.get('prompt'))).toContain('transparent');
      expect(String(form.get('prompt'))).toContain('every');
      expect(String(form.get('prompt'))).not.toContain('Target region:');
      return response({ data: [{ b64_json: pngBase64 }] });
    } });
    await adapter.editImage({ tool: 'remove-watermark', prompt: 'Remove watermarks', toolParams: { rightsConfirmed: 'confirmed' }, image: new Blob(['source']), mask: new Blob(['mask']), region: { x: 1, y: 2, width: 3, height: 4 } });
  });
  it('exposes an explicit capability matrix', () => {
    expect(providerCapabilityMatrix).toEqual({
      conversation: true,
      'vision-analysis': true,
      'image-generation': true,
      'image-editing': true,
    });
    expect(createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key' }).capabilities).toEqual([
      'conversation', 'vision-analysis', 'image-generation', 'image-editing',
    ]);
  });

  it('exposes concrete tool capabilities and rejects unsupported requests before network access', async () => {
    const fetcher = vi.fn(async () => response({ data: [{ b64_json: 'edited' }] }));
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      fetch: fetcher,
      toolCapabilities: [{
        tool: 'inpaint',
        supportsMask: false,
        supportsTransparency: true,
        maxWidth: 1024,
        supportsRemoteCancellation: false,
        supportsStatusQuery: false,
        parameterRanges: { feather: { min: 0, max: 20 } },
      }],
    });
    expect(adapter.toolCapabilities).toEqual([expect.objectContaining({ tool: 'inpaint', maxWidth: 1024 })]);
    await expect(adapter.editImage({ tool: 'inpaint', prompt: 'remove', image: new Blob(['image']), mask: new Blob(['mask']) })).rejects.toMatchObject({ kind: 'capability', providerCode: 'PROVIDER_MASK_UNSUPPORTED' });
    await expect(adapter.editImage({ tool: 'inpaint', prompt: 'remove', image: new Blob(['image']), width: 2048 })).rejects.toMatchObject({ providerCode: 'PROVIDER_SIZE_UNSUPPORTED' });
    await expect(adapter.editImage({ tool: 'inpaint', prompt: 'remove', image: new Blob(['image']), toolParams: { feather: 21 } })).rejects.toMatchObject({ providerCode: 'PROVIDER_PARAMETER_OUT_OF_RANGE' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed concrete capability options instead of silently broadening support', () => {
    expect(() => createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      toolCapabilities: [{ tool: 'inpaint' } as never],
    })).toThrow('PROVIDER_CAPABILITY_INVALID');
  });

  it('sends non-streaming chat requests without exposing the API key', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://example.test/v1/chat/completions');
      expect(init?.headers).toEqual(expect.objectContaining({
        authorization: 'Bearer secret-key',
        'content-type': 'application/json',
        'x-client-request-id': expect.stringMatching(/^[0-9a-f-]{36}$/u),
      }));
      expect(JSON.stringify(init?.body)).not.toContain('secret-key');
      return response({ choices: [{ message: { role: 'assistant', content: 'hello' } }], usage: { total_tokens: 4 } });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    await expect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }] })).resolves.toMatchObject({ text: 'hello', usage: { totalTokens: 4 }, cost: null });
  });

  it('preserves TLS certificate details from a failed fetch', async () => {
    const tlsCause = Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' });
    const fetchError = Object.assign(new TypeError('fetch failed'), { cause: tlsCause });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://bad-certificate.example/v1',
      apiKey: 'secret-key',
      fetch: vi.fn(async () => { throw fetchError; }),
    });

    await expect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({
      message: 'PROVIDER_TLS_ERROR: self-signed certificate (DEPTH_ZERO_SELF_SIGNED_CERT)',
      providerCode: 'DEPTH_ZERO_SELF_SIGNED_CERT',
    });
  });

  it('uses the configured default model for each provider capability', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      if (typeof init?.body === 'string') bodies.push(JSON.parse(init.body) as Record<string, unknown>);
      return response({ choices: [{ message: { content: 'ok' } }], data: [{ b64_json: 'generated' }] });
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      models: { conversation: 'chat-model', 'vision-analysis': 'vision-model', 'image-generation': 'image-model' },
      fetch: fetcher,
    });

    await adapter.chat({ messages: [{ role: 'user', content: 'hi' }] });
    await adapter.analyzeVision({ prompt: 'describe', images: [{ url: 'https://img.test/a.png' }] });
    await adapter.generateImage({ prompt: 'a poster' });

    expect(bodies.map((body) => body.model)).toEqual(['chat-model', 'vision-model', 'image-model']);
  });

  it('logs failed vision requests with gateway correlation details without logging image or prompt data', async () => {
    const onProviderRequest = vi.fn();
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      expect(headers.get('x-client-request-id')).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/u));
      return response({ error: { message: 'upstream timed out' } }, 524, {
        'cf-ray': 'ray-123',
        'x-request-id': 'provider-request-456',
        'retry-after': '120',
      });
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'private-api-key',
      models: { 'vision-analysis': 'vision-model' },
      fetch: fetcher,
      onProviderRequest,
    });

    await expect(adapter.analyzeVision({
      prompt: 'private prompt text',
      images: [{ base64: 'private-image-bytes', mimeType: 'image/png' }],
    })).rejects.toMatchObject({ status: 524 });

    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      path: '/chat/completions',
      capability: 'vision-analysis',
      model: 'vision-model',
      outcome: 'http_error',
      status: 524,
      retryAfterSeconds: 120,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      responseHeaders: expect.objectContaining({ 'cf-ray': 'ray-123', 'x-request-id': 'provider-request-456' }),
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private prompt text');
    expect(logged).not.toContain('private-image-bytes');
    expect(logged).not.toContain('private-api-key');
  });

  it('logs the safe shape and provider response id for successful vision responses', async () => {
    const onProviderRequest = vi.fn();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      fetch: vi.fn(async () => response({
        id: 'provider-response-789',
        choices: [{ message: { content: 'private model response' } }],
        usage: { total_tokens: 17 },
      }, 200, { 'x-request-id': 'request-header-789' })),
      onProviderRequest,
    });

    await expect(adapter.analyzeVision({ prompt: 'private prompt', images: [{ base64: 'private-image' }] }))
      .resolves.toMatchObject({ text: 'private model response' });

    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      outcome: 'success',
      status: 200,
      providerResponseId: 'provider-response-789',
      responseKeys: ['choices', 'id', 'usage'],
      choiceCount: 1,
      contentLength: 'private model response'.length,
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private model response');
    expect(logged).not.toContain('private prompt');
    expect(logged).not.toContain('private-image');
  });

  it('logs image edit failures with correlation details without logging prompt or image data', async () => {
    const onProviderRequest = vi.fn();
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('x-client-request-id')).toMatch(/^[0-9a-f-]{36}$/u);
      return response({ error: { code: 'upstream_timeout' } }, 524, { 'cf-ray': 'edit-ray', 'x-request-id': 'edit-provider-id' });
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher, onProviderRequest,
      models: { 'image-editing': 'edit-model' },
    });

    await expect(adapter.editImage({ prompt: 'private edit prompt', image: new Blob(['private-image-bytes']) }))
      .rejects.toMatchObject({ status: 524, providerCode: 'upstream_timeout' });

    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      path: '/images/edits', capability: 'image-editing', model: 'edit-model', outcome: 'http_error', status: 524,
      responseHeaders: expect.objectContaining({ 'cf-ray': 'edit-ray', 'x-request-id': 'edit-provider-id' }),
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private edit prompt');
    expect(logged).not.toContain('private-image-bytes');
    expect(logged).not.toContain('secret-key');
  });

  it('logs successful Responses image edit shape and returned image count', async () => {
    const onProviderRequest = vi.fn();
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1', apiKey: 'secret-key', imageTransport: 'responses', onProviderRequest,
      fetch: vi.fn(async () => response({ id: 'edit-response-id', output: [{ type: 'image_generation_call', result: pngBase64 }] }, 200, { 'x-request-id': 'edit-header-id' })),
    });

    await expect(adapter.editImage({ prompt: 'private edit prompt', image: new Blob(['private-image']) })).resolves.toMatchObject({ images: [{ base64: pngBase64 }] });
    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      path: '/responses', capability: 'image-editing', outcome: 'success', status: 200,
      providerResponseId: 'edit-response-id', imageCount: 1,
      responseHeaders: expect.objectContaining({ 'x-request-id': 'edit-header-id' }),
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private edit prompt');
    expect(logged).not.toContain(pngBase64);
  });

  it('parses SSE chat deltas and terminates at [DONE]', async () => {
    const stream = new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"he"}}]}\n\n'));
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"llo"}}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    });
    const fetcher = vi.fn(async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });
    const deltas: string[] = [];

    for await (const event of adapter.streamChat({ messages: [{ role: 'user', content: 'hi' }] })) deltas.push(event.text);

    expect(deltas).toEqual(['he', 'llo']);
  });

  it('logs streamed chat HTTP failures with request and provider correlation without prompt content', async () => {
    const onProviderRequest = vi.fn();
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('x-client-request-id')).toMatch(/^[0-9a-f-]{36}$/u);
      return response({ error: { message: 'private provider body' } }, 524, {
        'cf-ray': 'stream-ray', 'x-request-id': 'stream-provider-id', 'retry-after': '90',
      });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'stream-secret', fetch: fetcher, onProviderRequest });

    await expect((async () => {
      for await (const event of adapter.streamChat({ messages: [{ role: 'user', content: 'private prompt content' }] })) { expect(event).toBeDefined(); }
    })()).rejects.toMatchObject({ status: 524, retryAfterSeconds: 90 });

    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      path: '/chat/completions', capability: 'conversation', outcome: 'http_error', status: 524,
      retryAfterSeconds: 90, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      responseHeaders: expect.objectContaining({ 'cf-ray': 'stream-ray', 'x-request-id': 'stream-provider-id' }),
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private prompt content');
    expect(logged).not.toContain('stream-secret');
    expect(logged).not.toContain('private provider body');
  });

  it('logs streamed chat success after consuming the stream', async () => {
    const onProviderRequest = vi.fn();
    const stream = new ReadableStream({ start: (controller) => {
      controller.enqueue(new TextEncoder().encode('data: {"id":"stream-response-id","choices":[{"delta":{"content":"private response"}}]}\n\n'));
      controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
      controller.close();
    } });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1', apiKey: 'stream-secret', onProviderRequest,
      fetch: async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'x-request-id': 'stream-success-id' } }),
    });

    for await (const event of adapter.streamChat({ messages: [{ role: 'user', content: 'private prompt' }] })) { expect(event).toBeDefined(); }

    expect(onProviderRequest.mock.calls.filter(([record]) => record.outcome === 'success')).toHaveLength(1);
    expect(onProviderRequest).toHaveBeenCalledWith(expect.objectContaining({
      path: '/chat/completions', capability: 'conversation', outcome: 'success', status: 200,
      providerResponseId: 'stream-response-id', responseHeaders: expect.objectContaining({ 'x-request-id': 'stream-success-id' }),
    }));
    const logged = JSON.stringify(onProviderRequest.mock.calls.map(([record]) => record));
    expect(logged).not.toContain('private prompt');
    expect(logged).not.toContain('private response');
    expect(logged).not.toContain('stream-secret');
  });

  it('parses a non-stream JSON chat response when a provider ignores stream mode', async () => {
    const fetcher = vi.fn(async () => response({ choices: [{ message: { role: 'assistant', content: 'fallback response' } }] }));
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });
    const events: string[] = [];

    for await (const event of adapter.streamChat({ messages: [{ role: 'user', content: 'hi' }] })) events.push(event.text);

    expect(events).toEqual(['fallback response']);
  });

  it('preserves structured rate-limit errors for streaming requests', async () => {
    const fetcher = vi.fn(async () => response({ error: { message: 'slow down', code: 'rate_limit_exceeded' } }, 429, { 'retry-after': '7' }));
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    const iterator = adapter.streamChat({ messages: [{ role: 'user', content: 'hi' }] })[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toMatchObject({ kind: 'rate_limited', status: 429, retryAfterSeconds: 7 });
  });

  it('rejects malformed SSE frames as invalid provider responses', async () => {
    const records: import('./adapter').ProviderRequestLog[] = [];
    const stream = new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('data: {not-json}\n\n'));
        controller.close();
      },
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      onProviderRequest: (record) => { records.push(record); },
      fetch: vi.fn(async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })),
    });

    const iterator = adapter.streamChat({ messages: [{ role: 'user', content: 'hi' }] })[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toMatchObject({ kind: 'invalid_response' });
    expect(records.find((record) => record.outcome === 'invalid_response')?.streamFailure).toMatchObject({
      phase: 'sse-frame-json', frameIndex: 1, framePreview: '{not-json}',
    });
  });

  it('records bounded structured content when a streamed tool response is invalid', async () => {
    const records: import('./adapter').ProviderRequestLog[] = [];
    const stream = new ReadableStream({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"not a tool response"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'));
        controller.close();
      },
    });
    const tool = { type: 'function' as const, function: { name: 'propose_steps', parameters: { type: 'object' } } };
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1', apiKey: 'secret-key',
      onProviderRequest: (record) => { records.push(record); },
      fetch: async () => new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    });
    const iterator = adapter.streamChat({ toolMode: 'structured', tools: [tool], messages: [{ role: 'user', content: 'hi' }] })[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toMatchObject({ kind: 'invalid_response' });
    const failure = records.find((record) => record.outcome === 'invalid_response')?.streamFailure;
    expect(failure).toMatchObject({ phase: 'sse-frame-payload', frameIndex: 1, responsePreview: 'not a tool response' });
    expect(failure?.framePreview).toContain('not a tool response');
    expect(JSON.stringify(records)).not.toContain('secret-key');
  });

  it('sends all portfolio images in one vision request', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init).toBeDefined();
      if (url.endsWith('/chat/completions')) return response({ choices: [{ message: { content: 'vision result' } }] });
      if (url.endsWith('/images/generations')) return response({ data: [{ b64_json: 'generated' }] });
      return response({ data: [{ url: 'https://cdn.test/edited.png' }] });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    await expect(adapter.analyzeVision({
      prompt: 'describe selected work',
      images: [
        { url: 'https://img.test/a.png' },
        { base64: pngBase64, mimeType: 'image/png' },
      ],
    })).resolves.toMatchObject({ text: 'vision result' });
    const body = JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body)) as { messages: Array<{ content: Array<{ type: string; image_url?: { url: string } }> }> };
    expect(body.messages[0]?.content).toEqual([
      { type: 'text', text: 'describe selected work' },
      { type: 'image_url', image_url: { url: 'https://img.test/a.png' } },
      { type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } },
    ]);
    await expect(adapter.generateImage({ prompt: 'a poster' })).resolves.toMatchObject({ images: [{ base64: 'generated' }], cost: null });
    await expect(adapter.editImage({ prompt: 'remove logo', image: new Blob(['image']) })).resolves.toMatchObject({ images: [{ url: 'https://cdn.test/edited.png' }] });
  });

  it('keeps hosted image URLs intact for the asset downloader', async () => {
    const hostedUrl = 'https://cdn.test/generated.png?token=secret-key';
    const fetcher = vi.fn(async () => response({ data: [{ url: hostedUrl }] }));
    const onImageResponse = vi.fn();
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher, onImageResponse });

    await expect(adapter.generateImage({ prompt: 'a poster' })).resolves.toMatchObject({ images: [{ url: hostedUrl }] });
    expect(onImageResponse).toHaveBeenCalledWith(expect.objectContaining({
      path: '/images/generations',
      status: 200,
      contentType: 'application/json',
      payloadKeys: ['data'],
      dataCount: 1,
      images: [{ keys: ['url'], url: hostedUrl, urlHost: 'cdn.test', hasBase64: false, base64Length: 0 }],
    }));
  });

  it('does not fail a successful generation when writing the response diagnostic fails', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://example.test/v1',
      apiKey: 'secret-key',
      fetch: vi.fn(async () => response({ data: [{ b64_json: 'generated' }] })),
      onImageResponse: async () => { throw new Error('disk full'); },
    });

    await expect(adapter.generateImage({ prompt: 'a poster' })).resolves.toMatchObject({ images: [{ base64: 'generated' }] });
  });

  it('preserves the provider MIME type for base64 image results', async () => {
    const fetcher = vi.fn(async () => response({ data: [{ b64_json: pngBase64, mime_type: 'image/webp' }] }));
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    await expect(adapter.generateImage({ prompt: 'a poster' })).resolves.toMatchObject({ images: [{ base64: pngBase64, mimeType: 'image/webp' }] });
  });

  it('uses a custom Responses endpoint and parses hosted image tool output', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://gateway.example.test/openai/v1/responses');
      expect(init?.headers).toEqual(expect.objectContaining({
        authorization: 'Bearer secret-key',
        'content-type': 'application/json',
        'x-client-request-id': expect.stringMatching(/^[0-9a-f-]{36}$/u),
      }));
      expect(JSON.parse(String(init?.body))).toEqual({
        model: 'gpt-5.6-terra',
        input: [{ role: 'user', content: [{ type: 'input_text', text: 'A minimal poster' }] }],
        tools: [{ type: 'image_generation', size: '1024x1024' }],
        tool_choice: { type: 'image_generation' },
      });
      return response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/openai/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      models: { 'image-generation': 'gpt-5.6-terra' },
      fetch: fetcher,
    });

    await expect(adapter.generateImage({ prompt: 'A minimal poster', size: '1024x1024' })).resolves.toEqual({
      images: [{ base64: pngBase64 }],
      cost: null,
    });
  });

  it('includes reference images in Responses image generation requests', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { input: Array<{ content: Array<{ type: string; image_url?: string }> }> };
      expect(payload.input[0]?.content).toEqual([
        { type: 'input_image', image_url: 'data:image/png;base64,b25l' },
        { type: 'input_image', image_url: 'data:image/jpeg;base64,dHdv' },
        { type: 'input_text', text: 'Compose the supplied references' },
      ]);
      return response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'secret-key', imageTransport: 'responses', fetch: fetcher });

    await expect(adapter.generateImage({
      prompt: 'Compose the supplied references',
      referenceImages: [new Blob(['one'], { type: 'image/png' }), new Blob(['two'], { type: 'image/jpeg' })],
    })).resolves.toMatchObject({ images: [{ base64: pngBase64 }] });
  });

  it('uses the multi-image edit endpoint for references with the Images transport', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://gateway.example.test/v1/images/edits');
      const form = init?.body as FormData;
      expect(form.get('prompt')).toBe('Compose the supplied references');
      expect(form.getAll('image[]')).toHaveLength(2);
      return response({ data: [{ b64_json: 'generated' }] });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    await expect(adapter.generateImage({
      prompt: 'Compose the supplied references',
      referenceImages: [new Blob(['one'], { type: 'image/png' }), new Blob(['two'], { type: 'image/png' })],
    })).resolves.toEqual({ images: [{ base64: 'generated' }], cost: null });
  });

  it('uses input images and explicit edit guidance with the Responses transport', async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe('https://gateway.example.test/v1/responses');
      const payload = JSON.parse(String(init?.body)) as { input: Array<{ content: Array<{ type: string; image_url?: string; text?: string }> }> };
      expect(payload.input[0]?.content).toEqual(expect.arrayContaining([
        { type: 'input_image', image_url: 'data:image/png;base64,c291cmNl' },
        { type: 'input_image', image_url: 'data:image/png;base64,bWFzaw==' },
        expect.objectContaining({ type: 'input_text', text: expect.stringContaining('inpaint') }),
      ]));
      expect(payload.input[0]?.content.find((item) => item.type === 'input_text')?.text).toContain('"feather":12');
      expect(payload.input[0]?.content.find((item) => item.type === 'input_text')?.text).toContain('mask uses alpha');
      expect(payload.input[0]?.content.find((item) => item.type === 'input_text')?.text).not.toContain('Target region');
      return response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'secret-key', imageTransport: 'responses', fetch: fetcher });

    await expect(adapter.editImage({
      prompt: 'Remove the selected object',
      image: new Blob(['source'], { type: 'image/png' }),
      mask: new Blob(['mask'], { type: 'image/png' }),
      tool: 'inpaint',
      toolParams: { feather: 12 },
      region: { x: 1, y: 2, width: 30, height: 40 },
    })).resolves.toEqual({ images: [{ base64: pngBase64 }], cost: null });
  });

  it('tells background removal edits to preserve subject pixels and dimensions', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { input: Array<{ content: Array<{ type: string; text?: string }> }> };
      const instruction = payload.input[0]?.content.find((item) => item.type === 'input_text')?.text ?? '';
      expect(instruction).toContain('Preserve the subject exactly');
      expect(instruction).toContain('original image dimensions');
      return response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1', apiKey: 'secret-key', imageTransport: 'responses', fetch: fetcher,
    });

    await expect(adapter.editImage({
      prompt: 'Remove the background',
      image: new Blob(['source'], { type: 'image/png' }),
      tool: 'remove-background',
      requiresTransparency: true,
    })).resolves.toMatchObject({ images: [{ base64: pngBase64 }] });
  });

  it('rejects unsupported multi-image Responses requests before making a network call', async () => {
    const fetcher = vi.fn();
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://gateway.example.test/v1', apiKey: 'secret-key', imageTransport: 'responses', fetch: fetcher });

    await expect(adapter.generateImage({ prompt: 'A poster', count: 2 })).rejects.toThrow('RESPONSES_IMAGE_COUNT_UNSUPPORTED');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects Responses payloads without a hosted image result', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: vi.fn(async () => response({ output: [{ type: 'message', content: [] }] })),
    });

    await expect(adapter.generateImage({ prompt: 'A poster' })).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('rejects a hosted image result that is not base64', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: vi.fn(async () => response({ output: [{ type: 'image_generation_call', result: 'not-base64' }] })),
    });

    await expect(adapter.generateImage({ prompt: 'A poster' })).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('rejects an empty hosted Base64 result', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: vi.fn(async () => response({ output: [{ type: 'image_generation_call', result: '' }] })),
    });

    await expect(adapter.generateImage({ prompt: 'A poster' })).rejects.toMatchObject({ kind: 'invalid_response' });
  });

  it('accepts a valid non-PNG Responses image data URL and preserves its MIME type', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: vi.fn(async () => response({ output: [{ type: 'image_generation_call', result: `data:image/jpeg;base64,${jpegBase64}` }] })),
    });

    await expect(adapter.generateImage({ prompt: 'A poster' })).resolves.toEqual({
      images: [{ base64: jpegBase64, mimeType: 'image/jpeg' }],
      cost: null,
    });
  });

  it('maps an aborted Responses image request to local cancellation', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBe(controller.signal);
      throw new DOMException('Request aborted', 'AbortError');
    });
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: fetcher,
    });
    controller.abort();

    await expect(adapter.generateImage({ prompt: 'A poster' }, controller.signal)).rejects.toMatchObject({ kind: 'cancelled' });
  });

  it('redacts the API key from Responses provider errors', async () => {
    const adapter = createOpenAICompatibleAdapter({
      baseUrl: 'https://gateway.example.test/v1',
      apiKey: 'secret-key',
      imageTransport: 'responses',
      fetch: vi.fn(async () => response({ error: { message: 'Request rejected for secret-key' } }, 401)),
    });

    await expect(adapter.generateImage({ prompt: 'A poster' })).rejects.toMatchObject({
      kind: 'http',
      message: 'Request rejected for [redacted]',
    });
  });

  it('sends image tool metadata, parameters, and region with edit requests', async () => {
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const form = init?.body as FormData;
      expect(form.get('tool')).toBe('inpaint');
      expect(form.get('tool_params')).toBe(JSON.stringify({ feather: 12 }));
      expect(form.get('region')).toBe(JSON.stringify({ x: 1, y: 2, width: 30, height: 40 }));
      return response({ data: [] });
    });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });
    await adapter.editImage({ prompt: 'remove object', image: new Blob(['image']), tool: 'inpaint', toolParams: { feather: 12 }, region: { x: 1, y: 2, width: 30, height: 40 } });
  });

  it('reports rate limits without leaking credentials and exposes local-only cancellation', async () => {
    const fetcher = vi.fn(async () => response({ error: { message: 'slow down', code: 'rate_limit_exceeded' } }, 429, { 'retry-after': '3' }));
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetch: fetcher });

    await expect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({ kind: 'rate_limited', retryAfterSeconds: 3 });
    await expect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.not.toThrow('secret-key');

    const cancellation = createLocalCancellation();
    expect(cancellation.remoteCancellation).toBe(false);
    cancellation.cancel();
    expect(cancellation.signal.aborted).toBe(true);
  });

  it('redacts credentials from injected network failures', async () => {
    const fetchImpl = vi.fn(async () => { throw new Error('request failed for secret-key'); });
    const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret-key', fetchImpl });

    await expect(adapter.chat({ messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({ message: 'request failed for [redacted]' });
  });
});


it.each(['network', 'malformed', 'abort', 'early-return'] as const)('records one terminal streamed event for %s', async (scenario) => {
  const records: import('./adapter').ProviderRequestLog[] = [];
  const controller = new AbortController();
  let bodyController!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (value) => { bodyController = value; } });
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'private-key',
    onProviderRequest: (record) => { records.push(record); },
    fetch: async () => {
      if (scenario === 'network') throw new TypeError('private network message');
      bodyController.enqueue(new TextEncoder().encode(scenario === 'malformed' ? 'data: not-json\n\n' : 'data: {"choices":[{"delta":{"content":"private text"}}]}\n\n'));
      if (scenario === 'malformed') bodyController.close();
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    },
  });
  const iterator = adapter.streamChat({ messages: [{ role: 'user', content: 'private prompt' }] }, controller.signal)[Symbol.asyncIterator]();
  if (scenario === 'network' || scenario === 'malformed') await expect(iterator.next()).rejects.toMatchObject({ kind: scenario === 'malformed' ? 'invalid_response' : 'http' });
  else {
    await iterator.next();
    if (scenario === 'abort') controller.abort(new Error('PROVIDER_STAGE_TIMEOUT'));
    else await iterator.return!();
  }
  const terminal = records.filter((record) => !['started', 'response_received'].includes(record.outcome));
  expect(terminal).toHaveLength(1);
  expect(terminal[0]?.outcome).toBe(scenario === 'network' ? 'network_error' : scenario === 'malformed' ? 'invalid_response' : 'cancelled');
  if (scenario === 'abort') expect(terminal[0]?.error?.code).toBe('PROVIDER_STAGE_TIMEOUT');
  expect(JSON.stringify(records)).not.toContain('private');
  if (scenario !== 'malformed' && scenario !== 'early-return') bodyController.close();
});


it.each(['json', 'form'] as const)('logs start and response boundaries before completing a %s request', async (transport) => {
  const records: import('./adapter').ProviderRequestLog[] = [];
  let resolve!: (response: Response) => void;
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret',
    onProviderRequest: (record) => { records.push(record); }, fetch: () => new Promise<Response>((done) => { resolve = done; }),
  });
  const pending = transport === 'json' ? adapter.chat({ messages: [{ role: 'user', content: 'private' }] })
    : adapter.editImage({ prompt: 'private', image: new Blob(['private bytes']) });
  await vi.waitFor(() => expect(resolve).toBeDefined());
  expect(records[0]).toMatchObject({ outcome: 'started', requestId: expect.any(String) });
  resolve(new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], data: [{ b64_json: 'aW1hZ2U=' }] }), { headers: { 'content-type': 'application/json' } }));
  await pending;
  expect(records.map((record) => record.outcome)).toEqual(['started', 'response_received', 'success']);
  expect(new Set(records.map((record) => record.requestId)).size).toBe(1);
});

it('records cancellation during JSON body reading as cancelled rather than malformed response', async () => {
  const records: import('./adapter').ProviderRequestLog[] = [];
  const controller = new AbortController();
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret', onProviderRequest: (record) => { records.push(record); },
    fetch: async () => Object.assign(new Response('{}', { headers: { 'content-type': 'application/json' } }), { text: async () => { controller.abort(new Error('PROVIDER_STAGE_TIMEOUT')); throw new DOMException('Aborted', 'AbortError'); } }),
  });
  await expect(adapter.chat({ messages: [] }, controller.signal)).rejects.toBeDefined();
  expect(records.at(-1)).toMatchObject({ outcome: 'cancelled', error: { code: 'PROVIDER_STAGE_TIMEOUT' } });
});


it.each(['images', 'responses'] as const)('labels source-first image uploads with explicit edit roles over %s', async (imageTransport) => {
  const base = new Blob(['warrior-base'], { type: 'image/png' });
  const face = new Blob(['phone-face'], { type: 'image/jpeg' });
  const adapter = createOpenAICompatibleAdapter({ baseUrl: 'https://example.test/v1', apiKey: 'secret', imageTransport, fetch: async (_url, init) => {
    let prompt: string;
    if (imageTransport === 'images') {
      const form = init!.body as FormData;
      expect(form.getAll('image[]').map((image) => (image as Blob).type)).toEqual(['image/png', 'image/jpeg']);
      prompt = String(form.get('prompt'));
    } else {
      const body = JSON.parse(String(init!.body));
      const content = body.input[0].content as Array<{ type: string; text?: string; image_url?: string }>;
      expect(content.filter((part) => part.type === 'input_image').map((part) => part.image_url)).toEqual(['data:image/png;base64,d2Fycmlvci1iYXNl', 'data:image/jpeg;base64,cGhvbmUtZmFjZQ==']);
      prompt = content.filter((part) => part.type === 'input_text').map((part) => part.text).join('\n');
    }
    expect(prompt).toContain('Uploaded image 1 is BASE_IMAGE');
    expect(prompt).toContain('Uploaded image 2 is REFERENCE_IMAGE_1');
    expect(prompt).toContain('Return the edited BASE_IMAGE');
    expect(prompt).toContain('Apply the face from REFERENCE_IMAGE_1 to BASE_IMAGE');
    return imageTransport === 'images' ? response({ data: [{ b64_json: pngBase64 }] }) : response({ output: [{ type: 'image_generation_call', result: pngBase64 }] });
  } });
  await adapter.editImage({ image: base, referenceImages: [face], prompt: 'Apply the face from REFERENCE_IMAGE_1 to BASE_IMAGE' });
});
