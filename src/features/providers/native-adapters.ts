import { createOpenAICompatibleAdapter, structuredToolResponse, toolRequestFields, validateToolCalls, type MainOnlyAdapterOptions, type ChatMessage, type ChatRequest, type ChatResponse, type ChatStreamEvent, type OpenAICompatibleAdapter } from './adapter';
import type { NativeProviderType } from './config';

type NativeProviderOptions = MainOnlyAdapterOptions & { provider: Exclude<NativeProviderType, 'openai-compatible'> };
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const trimBase = (value: string): string => value.replace(/\/+$/u, '');
const contentText = (value: unknown): string => typeof value === 'string' ? value : Array.isArray(value)
  ? value.flatMap((part) => isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : []).join('') : '';
const dataUrl = (url: string): { mediaType: string; data: string } | undefined => {
  const match = url.match(/^data:([^;,]+);base64,([\s\S]+)$/u);
  return match ? { mediaType: match[1]!, data: match[2]! } : undefined;
};
const anthropicContent = (value: ChatMessage['content']): unknown[] => {
  if (typeof value === 'string') return [{ type: 'text', text: value }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((part): unknown[] => {
    if (part.type === 'text') return [{ type: 'text', text: part.text }];
    const image = dataUrl(part.image_url.url);
    return image ? [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } }] : [{ type: 'text', text: `[Image URL: ${part.image_url.url}]` }];
  });
};
const geminiParts = (value: ChatMessage['content']): unknown[] => {
  if (typeof value === 'string') return [{ text: value }];
  if (!Array.isArray(value)) return [];
  return value.flatMap((part): unknown[] => {
    if (part.type === 'text') return [{ text: part.text }];
    const image = dataUrl(part.image_url.url);
    return image ? [{ inlineData: { mimeType: image.mediaType, data: image.data } }] : [{ fileData: { fileUri: part.image_url.url } }];
  });
};
const anthropicMessages = (messages: readonly ChatMessage[]) => {
  const system = messages.filter((message) => message.role === 'system').map((message) => contentText(message.content)).filter(Boolean).join('\n\n');
  const converted = messages.filter((message) => message.role !== 'system').map((message) => ({
    role: message.role === 'assistant' ? 'assistant' : 'user',
    content: message.role === 'tool'
      ? [{ type: 'tool_result', tool_use_id: message.tool_call_id ?? '', content: contentText(message.content) }]
      : [...anthropicContent(message.content), ...(message.tool_calls ?? []).map((call) => ({ type: 'tool_use', id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) as unknown }))],
  }));
  return { ...(system ? { system } : {}), messages: converted };
};
const geminiMessages = (messages: readonly ChatMessage[]) => {
  const system = messages.filter((message) => message.role === 'system').map((message) => contentText(message.content)).filter(Boolean).join('\n\n');
  const toolNames = new Map(messages.flatMap((message) => (message.tool_calls ?? []).map((call) => [call.id, call.function.name] as const)));
  const contents = messages.filter((message) => message.role !== 'system').map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: message.role === 'tool'
      ? [{ functionResponse: { name: toolNames.get(message.tool_call_id ?? '') ?? message.tool_call_id ?? 'tool', response: { result: contentText(message.content) } } }]
      : [...geminiParts(message.content), ...(message.tool_calls ?? []).map((call) => ({ functionCall: { name: call.function.name, args: JSON.parse(call.function.arguments) as unknown } }))],
  }));
  return { system, contents };
};
const toolCalls = (parts: unknown, idPrefix: string): ChatResponse['toolCalls'] => Array.isArray(parts) ? parts.flatMap((part, index) => {
  if (!isRecord(part)) return [];
  if (part.type === 'tool_use' && typeof part.name === 'string' && isRecord(part.input)) return [{ id: typeof part.id === 'string' ? part.id : `${idPrefix}-${index}`, type: 'function' as const, function: { name: part.name, arguments: JSON.stringify(part.input) } }];
  if (isRecord(part.functionCall) && typeof part.functionCall.name === 'string' && isRecord(part.functionCall.args)) return [{ id: `${idPrefix}-${index}`, type: 'function' as const, function: { name: part.functionCall.name, arguments: JSON.stringify(part.functionCall.args) } }];
  return [];
}) : undefined;
const textParts = (parts: unknown): string => Array.isArray(parts) ? parts.flatMap((part) => isRecord(part) && typeof part.text === 'string' ? [part.text] : []).join('') : '';
const requestTools = (request: ChatRequest) => request.tools?.map((tool) => ({ name: tool.function.name, description: tool.function.description, input_schema: tool.function.parameters }));
const safeJson = async (response: Response): Promise<Record<string, unknown>> => {
  if (!response.ok) throw Object.assign(new Error(`PROVIDER_HTTP_${response.status}`), { kind: response.status === 429 ? 'rate_limited' : 'http', status: response.status });
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > 4_000_000) throw Object.assign(new Error('PROVIDER_RESPONSE_TOO_LARGE'), { kind: 'invalid_response' });
  const reader = response.body?.getReader();
  if (!reader) throw Object.assign(new Error('PROVIDER_RESPONSE_INVALID'), { kind: 'invalid_response' });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4_000_000) throw Object.assign(new Error('PROVIDER_RESPONSE_TOO_LARGE'), { kind: 'invalid_response' });
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch { body = null; }
  if (!isRecord(body)) throw Object.assign(new Error('PROVIDER_RESPONSE_INVALID'), { kind: 'invalid_response' });
  return body;
};
// Async generator syntax is required to yield provider SSE frames incrementally.
// eslint-disable-next-line designhub/arrow-functions
async function* eventData(response: Response, signal?: AbortSignal): AsyncGenerator<string> {
    const reader = response.body?.getReader();
    if (!reader) throw Object.assign(new Error('PROVIDER_STREAM_INVALID'), { kind: 'invalid_response' });
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      while (true) {
        signal?.throwIfAborted();
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const frames = buffer.split(/\r?\n\r?\n/u);
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          const data = frame.split(/\r?\n/u).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
          if (data && data !== '[DONE]') yield data;
        }
        if (done) break;
      }
    } finally { await reader.cancel().catch(() => undefined); }
}
const usage = (value: unknown, promptKey: string, completionKey: string): ChatResponse['usage'] => {
  if (!isRecord(value)) return undefined;
  const promptTokens = typeof value[promptKey] === 'number' ? value[promptKey] as number : undefined;
  const completionTokens = typeof value[completionKey] === 'number' ? value[completionKey] as number : undefined;
  if (promptTokens === undefined && completionTokens === undefined) return undefined;
  return { promptTokens, completionTokens, ...(promptTokens !== undefined && completionTokens !== undefined ? { totalTokens: promptTokens + completionTokens } : {}) };
};

/** Normalizes native conversation protocols; image operations remain on the existing compatible adapter. */
export const createNativeChatAdapter = (options: NativeProviderOptions): Pick<OpenAICompatibleAdapter, 'chat' | 'streamChat' | 'analyzeVision'> => {
  const baseUrl = trimBase(options.baseUrl);
  if (!options.apiKey.trim()) throw new Error('PROVIDER_API_KEY_REQUIRED');
  if (!baseUrl) throw new Error('PROVIDER_BASE_URL_REQUIRED');
  const fetcher = options.fetch ?? fetch;
  if (options.provider === 'openai') {
    const adapter = createOpenAICompatibleAdapter({ ...options, baseUrl });
    return { chat: adapter.chat, streamChat: adapter.streamChat, analyzeVision: adapter.analyzeVision };
  }
  const nativeProvider: 'anthropic' | 'gemini' = options.provider;
  const buildRequest = (request: ChatRequest, stream = false): { url: string; headers: Record<string, string>; body: Record<string, unknown> } => {
    const fields = toolRequestFields(request);
    request = { ...request, messages: fields.messages };
    const converted = options.provider === 'anthropic' ? anthropicMessages(request.messages) : geminiMessages(request.messages);
    const geminiSystem = 'system' in converted ? converted.system : '';
    const model = request.model?.trim() || options.models?.conversation;
    if (!model) throw new Error('PROVIDER_MODEL_REQUIRED');
    let url: string;
    let headers: Record<string, string>;
    let body: Record<string, unknown>;
    if (options.provider === 'anthropic') {
      url = `${baseUrl}/messages`;
      headers = { 'content-type': 'application/json', 'x-api-key': options.apiKey, 'anthropic-version': '2023-06-01' };
      body = { ...converted, model, max_tokens: request.maxTokens ?? 4096, ...(request.tools?.length && request.toolMode === 'native' ? { tools: requestTools(request) } : {}), ...(stream ? { stream: true } : {}) };
    } else {
      url = `${baseUrl}/models/${encodeURIComponent(model)}:generateContent`;
      headers = { 'content-type': 'application/json', 'x-goog-api-key': options.apiKey };
      body = { contents: 'contents' in converted ? converted.contents : [], ...(geminiSystem ? { systemInstruction: { parts: [{ text: geminiSystem }] } } : {}), generationConfig: { ...(request.maxTokens ? { maxOutputTokens: request.maxTokens } : {}), ...(request.temperature === undefined ? {} : { temperature: request.temperature }) }, ...(fields.tools ? { tools: [{ functionDeclarations: fields.tools.map(({ function: fn }) => ({ name: fn.name, description: fn.description, parameters: fn.parameters })) }] } : {}) };
      if (stream) url = url.replace(':generateContent', ':streamGenerateContent?alt=sse');
    }
    return { url, headers, body };
  };
  const finalize = (result: ChatResponse, request: ChatRequest): ChatResponse => {
    if (request.toolMode === 'structured') return { ...result, ...structuredToolResponse(result.text, request) };
    if (result.toolCalls?.length && request.toolMode !== 'native') throw Object.assign(new Error('PROVIDER_TOOL_RESPONSE_INVALID'), { kind: 'invalid_response' });
    return { ...result, ...(request.toolMode === 'native' ? { toolCalls: validateToolCalls(result.toolCalls ?? [], request) } : {}) };
  };
  const normalizeResponse = (payload: Record<string, unknown>, provider: 'anthropic' | 'gemini', model: string): ChatResponse => {
    if (provider === 'anthropic') {
      const blocks = payload.content;
      if (!Array.isArray(blocks)) throw Object.assign(new Error('PROVIDER_RESPONSE_INVALID'), { kind: 'invalid_response' });
      return { text: textParts(blocks), ...(toolCalls(blocks, String(payload.id ?? 'anthropic-call'))?.length ? { toolCalls: toolCalls(blocks, String(payload.id ?? 'anthropic-call')) } : {}), ...(typeof payload.model === 'string' ? { model: payload.model } : {}), usage: usage(payload.usage, 'input_tokens', 'output_tokens'), cost: null };
    }
    const candidates = payload.candidates;
    const first = Array.isArray(candidates) && isRecord(candidates[0]) ? candidates[0] : {};
    const content = isRecord(first.content) ? first.content : {};
    const parts = content.parts;
    const calls = toolCalls(parts, 'gemini-call');
    return { text: textParts(parts), ...(calls?.length ? { toolCalls: calls } : {}), model, usage: usage(payload.usageMetadata, 'promptTokenCount', 'candidatesTokenCount'), cost: null };
  };
  const chat = async (request: ChatRequest, signal?: AbortSignal): Promise<ChatResponse> => {
    signal?.throwIfAborted();
    const prepared = buildRequest(request);
    const payload = await safeJson(await fetcher(prepared.url, { method: 'POST', headers: prepared.headers, body: JSON.stringify(prepared.body), signal, redirect: 'error' }));
    if (request.toolMode && (payload.stop_reason === 'max_tokens' || payload.stop_reason === 'refusal')) throw Object.assign(new Error('PROVIDER_TOOL_RESPONSE_INVALID'), { kind: 'invalid_response' });
    return finalize(normalizeResponse(payload, nativeProvider, request.model?.trim() || options.models?.conversation || ''), request);
  };
  const streamChat = (request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatStreamEvent> => streamNativeChat(request, signal);
  // Async generator syntax preserves the normalized incremental provider stream.
  // eslint-disable-next-line designhub/arrow-functions
  async function* streamNativeChat(request: ChatRequest, signal?: AbortSignal): AsyncGenerator<ChatStreamEvent> {
      signal?.throwIfAborted();
      const prepared = buildRequest(request, true);
      const response = await fetcher(prepared.url, { method: 'POST', headers: prepared.headers, body: JSON.stringify(prepared.body), signal, redirect: 'error' });
      if (!response.ok) { await safeJson(response); return; }
      let accumulatedText = '';
      let ended = false;
      let finishReason = '';
      const geminiCalls: NonNullable<ChatResponse['toolCalls']> = [];
      let payloadForMetadata: Record<string, unknown> = {};
      const anthropicTools = new Map<number, { id: string; name: string; arguments: string }>();
      for await (const raw of eventData(response, signal)) {
      let event: unknown;
      try { event = JSON.parse(raw); } catch { throw Object.assign(new Error('PROVIDER_STREAM_INVALID'), { kind: 'invalid_response' }); }
      if (!isRecord(event) || event.type === 'error' || event.error) throw Object.assign(new Error('PROVIDER_TOOL_RESPONSE_INVALID'), { kind: 'invalid_response' });
      if (nativeProvider === 'anthropic') {
        if (event.type === 'message_stop') ended = true;
        if (event.type === 'message_delta' && isRecord(event.delta)) finishReason = String(event.delta.stop_reason ?? '');
        if (event.type === 'message_start' && isRecord(event.message)) payloadForMetadata = event.message;
        if (event.type === 'content_block_start' && isRecord(event.content_block) && event.content_block.type === 'tool_use') {
          anthropicTools.set(Number(event.index), { id: String(event.content_block.id ?? `anthropic-call-${event.index}`), name: String(event.content_block.name ?? ''), arguments: '' });
        }
        if (event.type === 'content_block_delta' && isRecord(event.delta)) {
          if (event.delta.type === 'text_delta' && typeof event.delta.text === 'string') { accumulatedText += event.delta.text; yield { text: event.delta.text }; }
          if (event.delta.type === 'input_json_delta' && typeof event.delta.partial_json === 'string') {
            const target = anthropicTools.get(Number(event.index));
            if (target) target.arguments += event.delta.partial_json;
          }
        }
        if (event.type === 'message_delta' && isRecord(event.usage)) payloadForMetadata = { ...payloadForMetadata, usage: { ...(isRecord(payloadForMetadata.usage) ? payloadForMetadata.usage : {}), ...event.usage } };
      } else {
        const candidates = event.candidates;
        const first = Array.isArray(candidates) && isRecord(candidates[0]) ? candidates[0] : {};
        const content = isRecord(first.content) ? first.content : {};
        const parts = content.parts;
        if (typeof first.finishReason === 'string') { finishReason = first.finishReason; ended = finishReason === 'STOP'; }
        for (const call of toolCalls(parts, `gemini-call-${geminiCalls.length}`) ?? []) geminiCalls.push(call);
        const delta = textParts(parts);
        if (delta) { accumulatedText += delta; yield { text: delta }; }
        if (isRecord(event.usageMetadata)) payloadForMetadata = { ...payloadForMetadata, usageMetadata: event.usageMetadata };
        if (Array.isArray(parts)) payloadForMetadata = { ...payloadForMetadata, candidates: [{ content: { parts } }] };
      }
      }
      if (!ended || nativeProvider === 'anthropic' && !['end_turn', 'tool_use', 'stop_sequence'].includes(finishReason)) throw Object.assign(new Error('PROVIDER_TOOL_RESPONSE_INVALID'), { kind: 'invalid_response' });
      const result = nativeProvider === 'anthropic'
      ? { text: accumulatedText, ...(anthropicTools.size ? { toolCalls: [...anthropicTools.values()].map((tool) => ({ id: tool.id, type: 'function' as const, function: { name: tool.name, arguments: tool.arguments || '{}' } })) } : {}), ...(typeof payloadForMetadata.model === 'string' ? { model: payloadForMetadata.model } : {}), usage: usage(payloadForMetadata.usage, 'input_tokens', 'output_tokens') }
      : normalizeResponse(payloadForMetadata, 'gemini', request.model?.trim() || options.models?.conversation || '');
      const final = finalize({ ...result, text: accumulatedText, ...(nativeProvider === 'gemini' && geminiCalls.length ? { toolCalls: geminiCalls } : {}), cost: null }, request);
      yield { text: '', ...(final.toolCalls ? { toolCalls: final.toolCalls } : {}), ...(final.model ? { model: final.model } : {}), ...(final.usage ? { usage: final.usage } : {}), finishReason: final.toolCalls?.length ? 'tool_calls' : 'stop' };
  }
  const analyzeVision = async (request: Parameters<OpenAICompatibleAdapter['analyzeVision']>[0], signal?: AbortSignal): Promise<ChatResponse> => {
    const images = request.images.map((image) => ({ type: 'image_url' as const, image_url: { url: 'url' in image ? image.url : `data:${image.mimeType ?? 'image/png'};base64,${image.base64}` } }));
    const response = await chat({ messages: [{ role: 'user', content: [{ type: 'text', text: request.prompt }, ...images] }], model: request.model ?? options.models?.['vision-analysis'] }, signal);
    return response;
  };
  return { chat, streamChat, analyzeVision };
};
