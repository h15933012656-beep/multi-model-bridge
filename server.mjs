import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';


const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '127.0.0.1';
const LOCAL_API_KEY = process.env.LOCAL_API_KEY || 'my-bridge-key';
const MOCK_MODE = /^(1|true|yes)$/i.test(process.env.MOCK_MODE || '');
const MAX_HISTORY = Number(process.env.MAX_HISTORY || 200);
const REQUEST_TIMEOUT_MS = Number(process.env.REQUEST_TIMEOUT_MS || 300000);

const store = new Map();
const toolCallMessageStore = new Map();
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const BACKENDS_FILE = join(SCRIPT_DIR, 'backends.json');

// ── Backend Configuration ──

let backendsConfig = loadBackendsConfig();

function loadBackendsConfig() {
  if (!existsSync(BACKENDS_FILE)) {
    return {
      backends: [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          baseUrl: 'https://api.deepseek.com',
          apiKeyFile: 'api-key.txt',
          models: ['deepseek-v4-pro', 'deepseek-chat'],
          defaultModel: 'deepseek-v4-pro',
        },
        {
          id: 'mimo',
          name: 'MiMo',
          baseUrl: '',
          apiKeyFile: 'mimo-api-key.txt',
          models: [],
          defaultModel: '',
        },
      ],
      defaultBackend: 'deepseek',
    };
  }
  return JSON.parse(readFileSync(BACKENDS_FILE, 'utf8'));
}

function saveBackendsConfig() {
  writeFileSync(BACKENDS_FILE, JSON.stringify(backendsConfig, null, 2), 'utf8');
}

function getBackendApiKeyFile(backend) {
  return join(SCRIPT_DIR, backend.apiKeyFile || `${backend.id}-api-key.txt`);
}

function loadBackendApiKey(backend) {
  const filePath = getBackendApiKeyFile(backend);
  if (existsSync(filePath)) {
    const fileKey = readFileSync(filePath, 'utf8').trim();
    if (fileKey) return fileKey;
  }
  const envKey = process.env[`${backend.id.toUpperCase()}_API_KEY`] || '';
  if (envKey.trim()) return envKey.trim();
  return '';
}

function saveBackendApiKey(backend, apiKey) {
  const normalized = String(apiKey || '').trim();
  writeFileSync(getBackendApiKeyFile(backend), normalized, 'utf8');
}

function maskApiKey(apiKey) {
  if (!apiKey) return '';
  if (apiKey.length <= 12) return `${apiKey.slice(0, 3)}****`;
  return `${apiKey.slice(0, 8)}****${apiKey.slice(-6)}`;
}

function resolveBackend(model) {
  for (const backend of backendsConfig.backends) {
    if (backend.models.includes(model)) return backend;
  }
  const defaultBackend = backendsConfig.backends.find((b) => b.id === backendsConfig.defaultBackend);
  return defaultBackend || backendsConfig.backends[0];
}

function getBackendInfo(backend) {
  const apiKey = loadBackendApiKey(backend);
  return {
    id: backend.id,
    name: backend.name,
    baseUrl: backend.baseUrl,
    apiKeySet: Boolean(apiKey),
    maskedApiKey: maskApiKey(apiKey),
    models: backend.models,
    defaultModel: backend.defaultModel,
  };
}

function addBackend(data) {
  let id = data.id || data.name.toLowerCase().replace(/[^a-z0-9]/g, '') || `backend_${Date.now()}`;
  const existingIds = new Set(backendsConfig.backends.map((b) => b.id));
  if (existingIds.has(id)) {
    let n = 2;
    while (existingIds.has(`${id}${n}`)) n += 1;
    id = `${id}${n}`;
  }
  const backend = {
    id,
    name: data.name || id,
    baseUrl: (data.baseUrl || '').replace(/\/+$/, ''),
    apiKeyFile: data.apiKeyFile || `${id}-api-key.txt`,
    models: Array.isArray(data.models) ? data.models : (data.models || '').split(',').map((m) => m.trim()).filter(Boolean),
    defaultModel: data.defaultModel || '',
  };
  backendsConfig.backends.push(backend);
  saveBackendsConfig();
  if (data.apiKey) saveBackendApiKey(backend, data.apiKey);
  return backend;
}

function updateBackend(id, data) {
  const backend = backendsConfig.backends.find((b) => b.id === id);
  if (!backend) return null;
  if (data.name !== undefined) backend.name = data.name;
  if (data.baseUrl !== undefined) backend.baseUrl = data.baseUrl.replace(/\/+$/, '');
  if (data.models !== undefined) {
    backend.models = Array.isArray(data.models) ? data.models : String(data.models).split(',').map((m) => m.trim()).filter(Boolean);
  }
  if (data.defaultModel !== undefined) backend.defaultModel = data.defaultModel;
  if (data.apiKey !== undefined) saveBackendApiKey(backend, data.apiKey);
  saveBackendsConfig();
  return backend;
}

function deleteBackend(id) {
  const index = backendsConfig.backends.findIndex((b) => b.id === id);
  if (index < 0) return false;
  backendsConfig.backends.splice(index, 1);
  if (backendsConfig.defaultBackend === id && backendsConfig.backends.length) {
    backendsConfig.defaultBackend = backendsConfig.backends[0].id;
  }
  saveBackendsConfig();
  return true;
}


// ── Utilities ──

function nowTs() {
  return Math.floor(Date.now() / 1000);
}

function newId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function log(...args) {
  console.log(new Date().toISOString(), '-', ...args);
}

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
}

function sendJson(res, statusCode, payload) {
  setCors(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function makeError(message, type = 'invalid_request_error', extra = {}) {
  return { error: { message, type, ...extra } };
}

function sendError(res, statusCode, message, type = 'invalid_request_error', extra = {}) {
  sendJson(res, statusCode, makeError(message, type, extra));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch (error) {
    const err = new Error(`请求体不是合法 JSON：${error.message}`);
    err.statusCode = 400;
    throw err;
  }
}

function requireLocalAuth(req, res) {
  if (!LOCAL_API_KEY) return true;
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (token === LOCAL_API_KEY) return true;
  sendError(res, 401, '本地桥接服务鉴权失败，请检查客户端 api_key。', 'authentication_error');
  return false;
}

function normalizeRole(role) {
  if (role === 'developer') return 'system';
  if (role === 'system') return 'system';
  if (role === 'assistant') return 'assistant';
  if (role === 'tool') return 'tool';
  return 'user';
}

function stringifyUnknown(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

function clonePlain(value) {
  if (value == null) return value;
  return JSON.parse(JSON.stringify(value));
}

function rememberAssistantMessageToolCalls(message) {
  if (!Array.isArray(message?.tool_calls)) return;
  for (const toolCall of message.tool_calls) {
    if (toolCall?.id) toolCallMessageStore.set(toolCall.id, clonePlain(message));
  }
  while (toolCallMessageStore.size > MAX_HISTORY * 8) {
    const firstKey = toolCallMessageStore.keys().next().value;
    toolCallMessageStore.delete(firstKey);
  }
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (content == null) return '';
  if (!Array.isArray(content)) return stringifyUnknown(content);
  return content
    .map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      if (typeof part.text === 'string') return part.text;
      if (typeof part.output_text === 'string') return part.output_text;
      if (typeof part.input_text === 'string') return part.input_text;
      if (part.type === 'input_text' && typeof part.text === 'string') return part.text;
      if (part.type === 'output_text' && typeof part.text === 'string') return part.text;
      if (part.type === 'text' && typeof part.text === 'string') return part.text;
      if (part.type === 'refusal' && typeof part.refusal === 'string') return part.refusal;
      if (part.type === 'input_image' || part.image_url) return '[图片]';
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function convertFunctionCallInput(item) {
  const callId = item.call_id || item.id || newId('call');
  const remembered = toolCallMessageStore.get(callId);
  if (remembered) return clonePlain(remembered);
  const message = {
    role: 'assistant',
    content: '',
    tool_calls: [{
      id: callId,
      type: 'function',
      function: {
        name: item.name || item.function?.name || 'unknown_function',
        arguments: typeof item.arguments === 'string' ? item.arguments : stringifyUnknown(item.arguments || item.function?.arguments || {}),
      },
    }],
  };
  if (typeof item.reasoning_content === 'string') message.reasoning_content = item.reasoning_content;
  return message;
}

function convertFunctionCallOutputInput(item) {
  return {
    role: 'tool',
    tool_call_id: item.call_id || item.tool_call_id || item.id || '',
    content: typeof item.output === 'string' ? item.output : stringifyUnknown(item.output ?? item.content ?? ''),
  };
}

function toolCallIds(message) {
  if (!Array.isArray(message?.tool_calls)) return [];
  return message.tool_calls.map((tc) => tc?.id).filter(Boolean);
}

function isAssistantToolMessage(message) {
  return message?.role === 'assistant' && toolCallIds(message).length > 0;
}

function hasToolCallId(message, callId) {
  return toolCallIds(message).includes(callId);
}

function sameToolCallIds(a, b) {
  const left = toolCallIds(a).sort();
  const right = toolCallIds(b).sort();
  return left.length === right.length && left.every((id, i) => id === right[i]);
}

function appendToolOutputWithContext(messages, toolMessage) {
  const callId = toolMessage.tool_call_id;
  const remembered = callId ? toolCallMessageStore.get(callId) : null;
  if (remembered && !messages.some((m) => hasToolCallId(m, callId))) {
    messages.push(clonePlain(remembered));
  }
  messages.push(toolMessage);
}

function makeSyntheticToolMessage(callId) {
  return {
    role: 'tool',
    tool_call_id: callId,
    content: '[工具结果缺失：桥接服务已补齐占位结果。]',
  };
}

function sanitizeMessagesForChatCompletions(messages) {
  const sanitized = [];
  for (let i = 0; i < messages.length; i += 1) {
    const message = clonePlain(messages[i]);
    if (message.role === 'tool') continue;
    if (!isAssistantToolMessage(message)) { sanitized.push(message); continue; }

    const expectedIds = toolCallIds(message);
    const toolMessages = [];
    const receivedIds = new Set();
    let nextIndex = i + 1;
    while (nextIndex < messages.length && messages[nextIndex]?.role === 'tool') {
      const tm = clonePlain(messages[nextIndex]);
      if (expectedIds.includes(tm.tool_call_id) && !receivedIds.has(tm.tool_call_id)) {
        toolMessages.push(tm);
        receivedIds.add(tm.tool_call_id);
      }
      nextIndex += 1;
    }

    const nextMessage = messages[nextIndex];
    if (!toolMessages.length && isAssistantToolMessage(nextMessage) && sameToolCallIds(message, nextMessage)) continue;
    if (!toolMessages.length && nextMessage && nextMessage.role !== 'tool') continue;

    sanitized.push(message);
    sanitized.push(...toolMessages);
    for (const callId of expectedIds) {
      if (!receivedIds.has(callId)) sanitized.push(makeSyntheticToolMessage(callId));
    }
    i = nextIndex - 1;
  }
  return sanitized;
}

function buildMessagesFromInput(body) {
  const messages = [];
  if (typeof body.instructions === 'string' && body.instructions.trim()) {
    messages.push({ role: 'system', content: body.instructions.trim() });
  }
  const input = body.input ?? body.messages;
  if (typeof input === 'string') {
    if (input.trim()) messages.push({ role: 'user', content: input });
    return messages;
  }
  if (!Array.isArray(input)) return messages;

  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    if (item.type === 'function_call') { messages.push(convertFunctionCallInput(item)); continue; }
    if (item.type === 'function_call_output') { appendToolOutputWithContext(messages, convertFunctionCallOutputInput(item)); continue; }
    if (item.type === 'input_text' && typeof item.text === 'string') { messages.push({ role: 'user', content: item.text }); continue; }
    if (item.type === 'message' || item.role) {
      const role = normalizeRole(item.role || 'user');
      const content = extractText(item.content ?? item.input ?? item.text);
      const message = { role, content };
      if (role === 'tool') {
        message.tool_call_id = item.tool_call_id || item.call_id || item.id || '';
        appendToolOutputWithContext(messages, message);
        continue;
      }
      if (role === 'assistant' && Array.isArray(item.tool_calls)) message.tool_calls = item.tool_calls;
      if (role === 'assistant' && typeof item.reasoning_content === 'string') message.reasoning_content = item.reasoning_content;
      messages.push(message);
    }
  }
  return messages;
}

function convertTools(tools) {
  if (!Array.isArray(tools)) return undefined;
  const converted = tools
    .map((tool) => {
      if (!tool || typeof tool !== 'object' || tool.type !== 'function') return null;
      if (tool.function?.name) {
        return {
          type: 'function',
          function: {
            name: tool.function.name,
            description: tool.function.description || '',
            parameters: tool.function.parameters || { type: 'object', properties: {} },
            ...(typeof tool.function.strict === 'boolean' ? { strict: tool.function.strict } : {}),
          },
        };
      }
      if (!tool.name) return null;
      return {
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description || '',
          parameters: tool.parameters || { type: 'object', properties: {} },
          ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {}),
        },
      };
    })
    .filter(Boolean);
  return converted.length ? converted : undefined;
}

function convertToolChoice(toolChoice) {
  if (!toolChoice) return undefined;
  if (toolChoice === 'auto' || toolChoice === 'none' || toolChoice === 'required') return toolChoice;
  if (typeof toolChoice === 'object' && toolChoice.type === 'function') {
    const name = toolChoice.name || toolChoice.function?.name;
    if (name) return { type: 'function', function: { name } };
  }
  return undefined;
}

function trimStore() {
  while (store.size > MAX_HISTORY) {
    const firstKey = store.keys().next().value;
    store.delete(firstKey);
  }
}

function buildChatPayload(body, stream = false) {
  const previous = body.previous_response_id ? store.get(body.previous_response_id) : null;
  const incomingMessages = buildMessagesFromInput(body);
  const rawMessages = [...(previous?.messages || []), ...incomingMessages];
  const messages = sanitizeMessagesForChatCompletions(rawMessages);
  if (!messages.length) {
    const err = new Error('没有可转发的消息内容，请至少提供 input。');
    err.statusCode = 400;
    throw err;
  }
  const payloadMessages = [...messages];
  const payload = {
    model: body.model || backendsConfig.backends.find((b) => b.id === backendsConfig.defaultBackend)?.defaultModel || 'deepseek-v4-pro',
    messages: payloadMessages,
    stream,
  };
  if (typeof body.temperature === 'number') payload.temperature = body.temperature;
  if (typeof body.top_p === 'number') payload.top_p = body.top_p;
  if (typeof body.max_output_tokens === 'number') payload.max_tokens = body.max_output_tokens;
  if (typeof body.max_tokens === 'number') payload.max_tokens = body.max_tokens;

  const tools = convertTools(body.tools);
  const toolChoice = convertToolChoice(body.tool_choice);
  if (tools && toolChoice !== 'none') payload.tools = tools;
  if (tools && toolChoice === 'required') {
    payloadMessages.unshift({ role: 'system', content: '当前请求要求必须调用一个可用工具。请根据用户目标选择最合适的工具并返回 tool_call，不要只用文字回答。' });
  } else if (tools && typeof toolChoice === 'object') {
    payloadMessages.unshift({ role: 'system', content: `当前请求要求调用工具 ${toolChoice.function.name}。请返回该工具的 tool_call，不要只用文字回答。` });
  }

  return { payload, previousMessages: previous?.messages || [], incomingMessages };
}

// ── Mock ──

function pickToolForMock(chatRequest) {
  const tools = Array.isArray(chatRequest.tools) ? chatRequest.tools : [];
  if (!tools.length) return null;
  if (chatRequest.tool_choice === 'required') return tools[0];
  if (typeof chatRequest.tool_choice === 'object') {
    const name = chatRequest.tool_choice.function?.name;
    return tools.find((t) => t.function?.name === name) || tools[0];
  }
  const last = chatRequest.messages.at(-1)?.content || '';
  if (/工具|tool|function|调用/i.test(last)) return tools[0];
  return null;
}

function validateToolMessageOrder(messages) {
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    if (!isAssistantToolMessage(message)) continue;
    const expectedIds = toolCallIds(message);
    const receivedIds = new Set();
    let nextIndex = i + 1;
    while (nextIndex < messages.length && messages[nextIndex]?.role === 'tool') {
      if (messages[nextIndex].tool_call_id) receivedIds.add(messages[nextIndex].tool_call_id);
      nextIndex += 1;
    }
    if (!expectedIds.every((callId) => receivedIds.has(callId))) {
      const err = new Error("An assistant message with 'tool_calls' must be followed by tool messages responding to each 'tool_call_id'.");
      err.statusCode = 400;
      err.payload = { error: { message: err.message, type: 'invalid_request_error', code: 'invalid_request_error' } };
      throw err;
    }
  }
}

function buildMockChatCompletion(chatRequest) {
  validateToolMessageOrder(chatRequest.messages);
  const hasToolResult = chatRequest.messages.some((m) => m.role === 'tool');
  const assistantToolMessage = chatRequest.messages.find((m) => m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length);
  if (hasToolResult && assistantToolMessage && !assistantToolMessage.reasoning_content) {
    const err = new Error('The `reasoning_content` in the thinking mode must be passed back to the API.');
    err.statusCode = 400;
    err.payload = { error: { message: err.message, type: 'invalid_request_error', code: 'invalid_request_error' } };
    throw err;
  }

  const tool = pickToolForMock(chatRequest);
  if (tool) {
    const callId = newId('call');
    return {
      id: newId('chatcmpl'),
      object: 'chat.completion',
      created: nowTs(),
      model: chatRequest.model,
      choices: [{
        index: 0,
        message: {
          role: 'assistant',
          content: '',
          reasoning_content: 'mock reasoning for tool call',
          tool_calls: [{ id: callId, type: 'function', function: { name: tool.function.name, arguments: JSON.stringify({ query: 'mock' }) } }],
        },
        finish_reason: 'tool_calls',
      }],
      usage: { prompt_tokens: 16, completion_tokens: 8, total_tokens: 24 },
    };
  }

  const lastMessage = chatRequest.messages.at(-1)?.content || '';
  return {
    id: newId('chatcmpl'),
    object: 'chat.completion',
    created: nowTs(),
    model: chatRequest.model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: `这是本地 mock 响应。最后一条用户消息：${lastMessage}` },
      finish_reason: 'stop',
    }],
    usage: { prompt_tokens: 16, completion_tokens: 16, total_tokens: 32 },
  };
}

// ── Upstream Fetch ──

async function fetchUpstream(chatRequest) {
  if (MOCK_MODE && !chatRequest.stream) return buildMockChatCompletion(chatRequest);

  const backend = resolveBackend(chatRequest.model);
  const apiKey = loadBackendApiKey(backend);
  if (!MOCK_MODE && !apiKey) {
    const err = new Error(`后端 [${backend.name}] 未设置 API Key，请在管理页面配置。`);
    err.statusCode = 500;
    throw err;
  }
  if (!backend.baseUrl) {
    const err = new Error(`后端 [${backend.name}] 未设置 Base URL，请在管理页面配置。`);
    err.statusCode = 500;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(`${backend.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(!MOCK_MODE ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(chatRequest),
    });

    if (chatRequest.stream) return response;

    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }

    if (!response.ok) {
      const message = data?.error?.message || data?.message || text || `${backend.name} 返回 ${response.status}`;
      const err = new Error(message);
      err.statusCode = response.status;
      err.payload = data;
      throw err;
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') {
      const err = new Error(`请求 ${backend.name} 超时：${REQUEST_TIMEOUT_MS}ms`);
      err.statusCode = 504;
      throw err;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchModelsFromBackend(backend) {
  const apiKey = loadBackendApiKey(backend);
  if (!backend.baseUrl) throw new Error('Base URL 未设置');
  if (!apiKey) throw new Error('API Key 未设置');

  const response = await fetch(`${backend.baseUrl}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`获取模型列表失败: ${response.status} ${text}`);
  }
  const data = await response.json();
  return Array.isArray(data.data) ? data.data.map((m) => m.id) : [];
}

// ── Mock Stream ──

async function* mockChatStream(chatRequest) {
  const completion = buildMockChatCompletion({ ...chatRequest, stream: false });
  const message = completion.choices[0].message;
  const base = { id: completion.id, object: 'chat.completion.chunk', created: completion.created, model: completion.model };

  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    const tc = message.tool_calls[0];
    yield { ...base, choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: message.reasoning_content || '', tool_calls: [{ index: 0, id: tc.id, type: 'function', function: { name: tc.function.name, arguments: '' } }] }, finish_reason: null }] };
    yield { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: tc.function.arguments } }] }, finish_reason: null }] };
    yield { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] };
    return;
  }

  const text = message.content || '';
  const chunks = text.match(/.{1,12}/gs) || [''];
  yield { ...base, choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }] };
  for (const chunk of chunks) {
    yield { ...base, choices: [{ index: 0, delta: { content: chunk }, finish_reason: null }] };
  }
  yield { ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] };
}

async function* parseSseJsonStream(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    buffer = buffer.replace(/\r\n/g, '\n');
    let index;
    while ((index = buffer.indexOf('\n\n')) !== -1) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (!data) continue;
      if (data === '[DONE]') return;
      yield JSON.parse(data);
    }
  }
  buffer += decoder.decode();
  const tail = buffer.trim();
  if (tail.startsWith('data:')) {
    const data = tail.slice(5).trim();
    if (data && data !== '[DONE]') yield JSON.parse(data);
  }
}

async function* getChatStream(chatRequest) {
  if (MOCK_MODE) { yield* mockChatStream(chatRequest); return; }
  const response = await fetchUpstream(chatRequest);
  if (!response.ok) {
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    const err = new Error(data?.error?.message || data?.message || text || `上游返回 ${response.status}`);
    err.statusCode = response.status;
    err.payload = data;
    throw err;
  }
  yield* parseSseJsonStream(response.body);
}

// ── Response Conversion ──

function responseOutputFromChat(chatData) {
  const message = chatData?.choices?.[0]?.message || {};
  const assistantText = typeof message.content === 'string' ? message.content : '';
  const reasoningContent = typeof message.reasoning_content === 'string' ? message.reasoning_content : '';
  const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const output = [];

  if (assistantText || !toolCalls.length) {
    output.push({
      id: newId('msg'),
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: assistantText, annotations: [] }],
    });
  }

  for (const tc of toolCalls) {
    const callId = tc.id || newId('call');
    output.push({
      id: callId,
      type: 'function_call',
      status: 'completed',
      call_id: callId,
      name: tc.function?.name || 'unknown_function',
      arguments: tc.function?.arguments || '{}',
    });
  }

  return { assistantText, output, toolCalls, reasoningContent };
}

function buildUsage(usage = {}) {
  return {
    input_tokens: usage.prompt_tokens || usage.input_tokens || 0,
    output_tokens: usage.completion_tokens || usage.output_tokens || 0,
    total_tokens: usage.total_tokens || 0,
    output_tokens_details: { reasoning_tokens: usage.reasoning_tokens || usage.completion_tokens_details?.reasoning_tokens || 0 },
  };
}

function buildResponseObject(body, chatData, responseId, outputOverride) {
  const converted = outputOverride || responseOutputFromChat(chatData);
  const backend = resolveBackend(body.model);
  return {
    id: responseId,
    object: 'response',
    created_at: nowTs(),
    status: 'completed',
    error: null,
    incomplete_details: null,
    instructions: body.instructions || null,
    max_output_tokens: body.max_output_tokens || body.max_tokens || null,
    model: chatData?.model || body.model || backend.defaultModel,
    output: converted.output,
    output_text: converted.assistantText || '',
    parallel_tool_calls: true,
    previous_response_id: body.previous_response_id || null,
    reasoning: { effort: null, summary: null },
    store: true,
    temperature: typeof body.temperature === 'number' ? body.temperature : null,
    text: { format: { type: 'text' } },
    tool_choice: body.tool_choice || 'auto',
    tools: body.tools || [],
    top_p: typeof body.top_p === 'number' ? body.top_p : null,
    truncation: 'disabled',
    usage: buildUsage(chatData?.usage),
    user: body.user || null,
    metadata: body.metadata || {},
  };
}

function outputToAssistantMessage(output, reasoningContent = '') {
  const textItem = output.find((item) => item.type === 'message');
  const toolItems = output.filter((item) => item.type === 'function_call');
  const content = textItem?.content?.map((p) => p.text || '').join('') || '';
  const message = { role: 'assistant', content };
  if (reasoningContent) message.reasoning_content = reasoningContent;
  if (toolItems.length) {
    message.tool_calls = toolItems.map((item) => ({
      id: item.call_id || item.id,
      type: 'function',
      function: { name: item.name, arguments: item.arguments || '{}' },
    }));
  }
  return message;
}

function storeResponse(responseId, responseObject, priorMessages, incomingMessages, assistantMessageOverride) {
  const assistantMessage = assistantMessageOverride ? clonePlain(assistantMessageOverride) : outputToAssistantMessage(responseObject.output);
  rememberAssistantMessageToolCalls(assistantMessage);
  store.set(responseId, { response: responseObject, messages: [...priorMessages, ...incomingMessages, assistantMessage], createdAt: Date.now() });
  trimStore();
}

// ── SSE ──

function writeSse(res, event, payload) {
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

function startResponsesSse(res, responseId, model) {
  setCors(res);
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  writeSse(res, 'response.created', { type: 'response.created', response: { id: responseId, object: 'response', created_at: nowTs(), status: 'in_progress', model, output: [] } });
}

function emitSseError(res, responseId, error) {
  writeSse(res, 'response.failed', { type: 'response.failed', response: { id: responseId, object: 'response', created_at: nowTs(), status: 'failed', error: { message: error.message || '流式请求失败', type: error.statusCode ? 'upstream_error' : 'server_error' } } });
  res.write('data: [DONE]\n\n');
  res.end();
}

// ── Handlers ──

async function handleResponsesJson(res, body) {
  const responseId = newId('resp');
  const { payload, previousMessages, incomingMessages } = buildChatPayload(body, false);
  const chatData = await fetchUpstream(payload);
  const converted = responseOutputFromChat(chatData);
  const responseObject = buildResponseObject(body, chatData, responseId, converted);
  const assistantMessage = outputToAssistantMessage(converted.output, converted.reasoningContent);
  storeResponse(responseId, responseObject, previousMessages, incomingMessages, assistantMessage);
  sendJson(res, 200, responseObject);
}

async function handleResponsesStream(res, body) {
  const responseId = newId('resp');
  const { payload, previousMessages, incomingMessages } = buildChatPayload(body, true);
  const output = [];
  const toolStates = new Map();
  let textItem = null;
  let assistantText = '';
  let reasoningContent = '';
  let chatModel = payload.model;
  let usage = {};

  startResponsesSse(res, responseId, payload.model);

  function ensureTextItem() {
    if (textItem) return textItem;
    textItem = { id: newId('msg'), type: 'message', status: 'in_progress', role: 'assistant', content: [] };
    output.push(textItem);
    writeSse(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: output.length - 1, item: textItem });
    writeSse(res, 'response.content_part.added', { type: 'response.content_part.added', item_id: textItem.id, output_index: output.length - 1, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
    return textItem;
  }

  function ensureToolState(deltaTool) {
    const index = Number(deltaTool.index ?? 0);
    let state = toolStates.get(index);
    if (state) {
      if (deltaTool.function?.name) { state.name += deltaTool.function.name; const item = output[state.outputIndex]; if (item) item.name = state.name; }
      return state;
    }
    const callId = deltaTool.id || newId('call');
    state = { index, id: callId, call_id: callId, name: deltaTool.function?.name || '', arguments: '', outputIndex: output.length };
    toolStates.set(index, state);
    const item = { id: state.id, type: 'function_call', status: 'in_progress', call_id: state.call_id, name: state.name, arguments: '' };
    output.push(item);
    writeSse(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: state.outputIndex, item });
    return state;
  }

  try {
    for await (const chunk of getChatStream(payload)) {
      chatModel = chunk.model || chatModel;
      usage = chunk.usage || usage;
      const choice = chunk.choices?.[0] || {};
      const delta = choice.delta || {};

      if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length) reasoningContent += delta.reasoning_content;

      if (typeof delta.content === 'string' && delta.content.length) {
        const item = ensureTextItem();
        assistantText += delta.content;
        writeSse(res, 'response.output_text.delta', { type: 'response.output_text.delta', item_id: item.id, output_index: output.indexOf(item), content_index: 0, delta: delta.content });
      }

      if (Array.isArray(delta.tool_calls)) {
        for (const deltaTool of delta.tool_calls) {
          const state = ensureToolState(deltaTool);
          const item = output[state.outputIndex];
          if (deltaTool.id) { state.id = deltaTool.id; state.call_id = deltaTool.id; item.id = deltaTool.id; item.call_id = deltaTool.id; }
          item.name = state.name;
          if (deltaTool.function?.arguments) {
            state.arguments += deltaTool.function.arguments;
            writeSse(res, 'response.function_call_arguments.delta', { type: 'response.function_call_arguments.delta', item_id: state.id, output_index: state.outputIndex, delta: deltaTool.function.arguments });
          }
        }
      }
    }

    if (textItem) {
      textItem.status = 'completed';
      textItem.content = [{ type: 'output_text', text: assistantText, annotations: [] }];
      const oi = output.indexOf(textItem);
      writeSse(res, 'response.output_text.done', { type: 'response.output_text.done', item_id: textItem.id, output_index: oi, content_index: 0, text: assistantText });
      writeSse(res, 'response.content_part.done', { type: 'response.content_part.done', item_id: textItem.id, output_index: oi, content_index: 0, part: { type: 'output_text', text: assistantText, annotations: [] } });
      writeSse(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: oi, item: textItem });
    }

    for (const state of [...toolStates.values()].sort((a, b) => a.outputIndex - b.outputIndex)) {
      const item = output[state.outputIndex];
      item.status = 'completed';
      item.id = state.id;
      item.call_id = state.call_id;
      item.name = state.name || 'unknown_function';
      item.arguments = state.arguments || '{}';
      writeSse(res, 'response.function_call_arguments.done', { type: 'response.function_call_arguments.done', item_id: item.id, output_index: state.outputIndex, arguments: item.arguments });
      writeSse(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: state.outputIndex, item });
    }

    if (!output.length) {
      const emptyItem = { id: newId('msg'), type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: '', annotations: [] }] };
      output.push(emptyItem);
      writeSse(res, 'response.output_item.added', { type: 'response.output_item.added', output_index: 0, item: emptyItem });
      writeSse(res, 'response.output_item.done', { type: 'response.output_item.done', output_index: 0, item: emptyItem });
    }

    const responseObject = buildResponseObject(body, { model: chatModel, usage }, responseId, { assistantText, output, toolCalls: [], reasoningContent });
    const assistantMessage = outputToAssistantMessage(output, reasoningContent);
    storeResponse(responseId, responseObject, previousMessages, incomingMessages, assistantMessage);
    writeSse(res, 'response.completed', { type: 'response.completed', response: responseObject });
    res.write('data: [DONE]\n\n');
    res.end();
  } catch (error) {
    log('stream failed:', error);
    emitSseError(res, responseId, error);
  }
}

async function handleResponses(req, res) {
  const body = await readJsonBody(req);
  if (body.stream) { await handleResponsesStream(res, body); return; }
  await handleResponsesJson(res, body);
}

function responseIdFromPath(pathname) {
  const match = pathname.match(/^\/v1\/responses\/([^/]+)$/);
  return match?.[1] || null;
}

// ── Admin Page ──

function sendHtml(res, html) {
  setCors(res);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function renderAdminPage() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Multi-Model Bridge</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { min-height: 100vh; font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; background: #111; color: #e0e0e0; }
    .wrap { max-width: 1000px; margin: 0 auto; padding: 32px 16px; }
    h1 { font-size: 28px; font-weight: 800; margin-bottom: 8px; color: #fff; }
    .subtitle { color: #888; font-size: 14px; margin-bottom: 24px; }
    .section { background: #1a1a1a; border: 1px solid #333; border-radius: 12px; padding: 24px; margin-bottom: 20px; }
    .section-title { font-size: 18px; font-weight: 700; color: #fff; margin-bottom: 16px; }
    .card { background: #222; border: 1px solid #333; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
    .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
    .card-name { font-weight: 700; font-size: 16px; color: #fff; }
    .card-id { color: #666; font-size: 12px; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; }
    .badge-ok { background: #2d2d2d; color: #aaa; border: 1px solid #555; }
    .badge-empty { background: #1a1a1a; color: #555; border: 1px solid #333; }
    .info-row { display: flex; gap: 8px; margin-bottom: 6px; font-size: 13px; }
    .info-label { color: #666; min-width: 80px; }
    .info-value { color: #ccc; word-break: break-all; }
    .models-list { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .model-tag { background: #2a2a2a; border: 1px solid #444; padding: 2px 8px; border-radius: 4px; font-size: 12px; color: #aaa; }
    label { display: block; margin: 12px 0 6px; color: #999; font-size: 13px; font-weight: 600; }
    input, textarea { width: 100%; padding: 10px 12px; border-radius: 6px; border: 1px solid #333; background: #1a1a1a; color: #e0e0e0; font-size: 14px; outline: none; }
    input:focus, textarea:focus { border-color: #555; }
    textarea { resize: vertical; min-height: 60px; font-family: inherit; }
    .btn-row { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
    button { border: 1px solid #444; border-radius: 6px; padding: 8px 16px; background: #222; color: #e0e0e0; font-size: 13px; font-weight: 600; cursor: pointer; }
    button:hover { background: #333; border-color: #666; }
    button.primary { background: #fff; color: #000; border-color: #fff; }
    button.primary:hover { background: #ddd; }
    button.danger { border-color: #633; color: #f88; }
    button.danger:hover { background: #311; }
    .status { min-height: 20px; margin-top: 8px; font-size: 13px; }
    .ok { color: #8f8; }
    .bad { color: #f88; }
    .muted { color: #666; }
    .add-form { display: none; }
    .add-form.show { display: block; }
    .conn-info { margin-top: 16px; padding: 16px; background: #1a1a1a; border: 1px solid #333; border-radius: 8px; }
    .conn-info code { color: #ccc; background: #2a2a2a; padding: 2px 6px; border-radius: 3px; font-size: 13px; }
    .route-test { margin-top: 12px; }
    .key-input-wrap { position: relative; display: flex; align-items: center; }
    .key-input-wrap input { padding-right: 40px; }
    .eye-btn { position: absolute; right: 6px; border: 0; background: none; cursor: pointer; padding: 4px; color: #666; display: flex; align-items: center; }
    .eye-btn:hover { color: #ccc; }
    @media (max-width: 640px) { .wrap { padding: 16px 10px; } }
  </style>
</head>
<body>
  <main class="wrap">
    <h1>Multi-Model Bridge</h1>
    <p class="subtitle">OpenAI Responses API -> Multi-Backend Chat/Completions</p>

    <div class="section">
      <div class="section-title">连接配置</div>
      <p class="muted" style="font-size:13px;margin-bottom:12px">cc switch / Codex 配置：</p>
      <div class="conn-info">
        <p><code>base_url = http://127.0.0.1:${PORT}/v1</code></p>
        <p><code>model = deepseek-v4-pro</code> 或已配置的其他模型名</p>
        <p><code>api_key = ${LOCAL_API_KEY}</code></p>
      </div>
      <div class="route-test">
        <label for="routeModel">路由测试 - 输入模型名查看路由目标</label>
        <div style="display:flex;gap:8px">
          <input id="routeModel" type="text" placeholder="输入模型名，如 deepseek-v4-pro" />
          <button onclick="testRoute()">查询</button>
        </div>
        <div id="routeResult" class="status"></div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">后端管理</div>
      <div id="backendsList"></div>
      <button class="primary" onclick="toggleAddForm()" style="margin-top:12px">添加后端</button>
      <div id="addForm" class="add-form" style="margin-top:16px">
        <div class="card">
          <label>后端名称</label>
          <input id="newName" type="text" placeholder="如 MiMo" />
          <label>Base URL</label>
          <input id="newBaseUrl" type="text" placeholder="如 https://api.example.com" />
          <label>API Key</label>
          <input id="newApiKey" type="password" placeholder="sk-..." />
          <label>模型列表（逗号分隔）</label>
          <input id="newModels" type="text" placeholder="model-a, model-b" />
          <label>默认模型</label>
          <input id="newDefaultModel" type="text" placeholder="model-a" />
          <div class="btn-row">
            <button class="primary" onclick="addBackend()">保存</button>
            <button onclick="toggleAddForm()">取消</button>
          </div>
          <div id="addStatus" class="status"></div>
        </div>
      </div>
    </div>
  </main>

<script>
function esc(s) { return String(s || '').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

async function loadBackends() {
  const res = await fetch('/admin/backends');
  const data = await res.json();
  const container = document.getElementById('backendsList');
  if (!data.backends.length) { container.innerHTML = '<p class="muted">暂无后端配置</p>'; return; }
  container.innerHTML = data.backends.map(b => \`
    <div class="card" id="backend-\${esc(b.id)}">
      <div class="card-header">
        <div>
          <span class="card-name">\${esc(b.name)}</span>
          <span class="card-id">(\${esc(b.id)})</span>
          \${b.id === data.defaultBackend ? '<span class="badge badge-ok">默认</span>' : ''}
        </div>
        <div>
          <button onclick="startEdit('\${esc(b.id)}')" style="margin-right:4px">编辑</button>
          <button onclick="testBackend('\${esc(b.id)}')" style="margin-right:4px">测试</button>
          <button onclick="fetchModels('\${esc(b.id)}')" style="margin-right:4px">获取模型</button>
          <button class="danger" onclick="deleteBackend('\${esc(b.id)}')">删除</button>
        </div>
      </div>
      <div class="info-row"><span class="info-label">Base URL</span><span class="info-value">\${esc(b.baseUrl) || '<未设置>'}</span></div>
      <div class="info-row"><span class="info-label">API Key</span><span class="info-value">\${b.apiKeySet ? esc(b.maskedApiKey) : '<未设置>'}</span></div>
      <div class="info-row"><span class="info-label">模型数量</span><span class="info-value">\${b.models.length}</span></div>
      \${b.models.length ? '<div class="models-list">' + b.models.map(m => '<span class="model-tag">' + esc(m) + '</span>').join('') + '</div>' : '<p class="muted" style="font-size:12px;margin-top:6px">暂无模型，点击"获取模型"自动发现</p>'}
      <div id="edit-\${esc(b.id)}" class="edit-form" style="display:none;margin-top:16px;padding-top:16px;border-top:1px solid #333">
        <label>后端名称</label>
        <input id="edit-name-\${esc(b.id)}" type="text" value="\${esc(b.name)}" />
        <label>Base URL</label>
        <input id="edit-url-\${esc(b.id)}" type="text" value="\${esc(b.baseUrl)}" />
        <label>API Key</label>
        <div class="key-input-wrap">
          <input id="edit-key-\${esc(b.id)}" type="password" value="\${esc(b.maskedApiKey || '')}" data-orig="\${esc(b.maskedApiKey || '')}" placeholder="输入 API Key" />
          <button type="button" class="eye-btn" onclick="toggleKeyVis('\${esc(b.id)}')" title="显示/隐藏">
            <svg id="eye-open-\${esc(b.id)}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="display:none"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            <svg id="eye-closed-\${esc(b.id)}" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
          </button>
        </div>
        <label>模型列表（逗号分隔）</label>
        <input id="edit-models-\${esc(b.id)}" type="text" value="\${esc(b.models.join(', '))}" />
        <label>默认模型</label>
        <input id="edit-default-\${esc(b.id)}" type="text" value="\${esc(b.defaultModel || '')}" />
        <div class="btn-row">
          <button class="primary" onclick="saveEdit('\${esc(b.id)}')">保存</button>
          <button onclick="cancelEdit('\${esc(b.id)}')">取消</button>
        </div>
      </div>
      <div id="status-\${esc(b.id)}" class="status"></div>
    </div>
  \`).join('');
}

async function testRoute() {
  const model = document.getElementById('routeModel').value.trim();
  if (!model) return;
  const res = await fetch('/admin/route/' + encodeURIComponent(model));
  const data = await res.json();
  document.getElementById('routeResult').innerHTML = data.backend
    ? '<span class="ok">路由到: ' + data.backend.name + ' (' + data.backend.baseUrl + ')</span>'
    : '<span class="bad">无匹配后端</span>';
}

function toggleAddForm() {
  document.getElementById('addForm').classList.toggle('show');
}

async function addBackend() {
  const name = document.getElementById('newName').value.trim();
  const baseUrl = document.getElementById('newBaseUrl').value.trim();
  const apiKey = document.getElementById('newApiKey').value.trim();
  const models = document.getElementById('newModels').value.trim();
  const defaultModel = document.getElementById('newDefaultModel').value.trim();
  if (!name) { document.getElementById('addStatus').innerHTML = '<span class="bad">请填写后端名称</span>'; return; }
  const res = await fetch('/admin/backends', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, baseUrl, apiKey, models, defaultModel }) });
  if (!res.ok) { const d = await res.json(); document.getElementById('addStatus').innerHTML = '<span class="bad">' + (d.error?.message || '添加失败') + '</span>'; return; }
  document.getElementById('addForm').classList.remove('show');
  document.getElementById('newName').value = '';
  document.getElementById('newBaseUrl').value = '';
  document.getElementById('newApiKey').value = '';
  document.getElementById('newModels').value = '';
  document.getElementById('newDefaultModel').value = '';
  loadBackends();
}

async function deleteBackend(id) {
  if (!confirm('确认删除后端 ' + id + '？')) return;
  await fetch('/admin/backends/' + id, { method: 'DELETE' });
  loadBackends();
}

async function testBackend(id) {
  const el = document.getElementById('status-' + id);
  el.textContent = '测试中...';
  const res = await fetch('/admin/backends/' + id + '/test', { method: 'POST' });
  const data = await res.json();
  el.innerHTML = data.ok ? '<span class="ok">连接正常: ' + (data.output_text || 'OK') + '</span>' : '<span class="bad">测试失败: ' + (data.error?.message || data.message || '未知错误') + '</span>';
}

async function fetchModels(id) {
  const el = document.getElementById('status-' + id);
  el.textContent = '正在获取模型列表...';
  const res = await fetch('/admin/backends/' + id + '/models');
  const data = await res.json();
  if (data.models) {
    el.innerHTML = '<span class="ok">获取到 ' + data.models.length + ' 个模型，已保存。</span>';
    loadBackends();
  } else {
    el.innerHTML = '<span class="bad">获取失败: ' + (data.error?.message || '未知错误') + '</span>';
  }
}

loadBackends();

function startEdit(id) {
  const el = document.getElementById('edit-' + id);
  if (el) el.style.display = 'block';
}

function toggleKeyVis(id) {
  const input = document.getElementById('edit-key-' + id);
  const openIcon = document.getElementById('eye-open-' + id);
  const closedIcon = document.getElementById('eye-closed-' + id);
  if (!input) return;
  const isHidden = input.type === 'password';
  input.type = isHidden ? 'text' : 'password';
  if (openIcon) openIcon.style.display = isHidden ? 'block' : 'none';
  if (closedIcon) closedIcon.style.display = isHidden ? 'none' : 'block';
}

function cancelEdit(id) {
  const el = document.getElementById('edit-' + id);
  if (el) el.style.display = 'none';
}

async function saveEdit(id) {
  const name = document.getElementById('edit-name-' + id).value.trim();
  const baseUrl = document.getElementById('edit-url-' + id).value.trim();
  const keyInput = document.getElementById('edit-key-' + id);
  const apiKey = keyInput.value.trim();
  const origKey = (keyInput.dataset.orig || '').trim();
  const models = document.getElementById('edit-models-' + id).value.trim();
  const defaultModel = document.getElementById('edit-default-' + id).value.trim();
  const statusEl = document.getElementById('status-' + id);
  if (!name) { statusEl.innerHTML = '<span class="bad">请填写后端名称</span>'; return; }
  const body = { name, baseUrl, models, defaultModel };
  if (apiKey && apiKey !== origKey) body.apiKey = apiKey;
  const res = await fetch('/admin/backends/' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) { const d = await res.json(); statusEl.innerHTML = '<span class="bad">' + (d.error?.message || '保存失败') + '</span>'; return; }
  statusEl.innerHTML = '<span class="ok">已保存</span>';
  loadBackends();
}
</script>
</body>
</html>`;
}

// ── Admin API ──

async function handleAdminBackends(req, res) {
  if (req.method === 'GET') {
    sendJson(res, 200, { backends: backendsConfig.backends.map(getBackendInfo), defaultBackend: backendsConfig.defaultBackend });
    return;
  }
  if (req.method === 'POST') {
    const body = await readJsonBody(req);
    if (!body.name) { sendError(res, 400, '请填写后端名称。'); return; }
    const backend = addBackend(body);
    sendJson(res, 200, { ok: true, backend: getBackendInfo(backend) });
    return;
  }
  sendError(res, 405, 'Method not allowed');
}

async function handleBackendById(id, req, res) {
  const backend = backendsConfig.backends.find((b) => b.id === id);
  if (!backend) { sendError(res, 404, `未找到后端：${id}`); return; }

  if (req.method === 'PUT') {
    const body = await readJsonBody(req);
    updateBackend(id, body);
    sendJson(res, 200, { ok: true, backend: getBackendInfo(backend) });
    return;
  }
  if (req.method === 'DELETE') {
    deleteBackend(id);
    sendJson(res, 200, { ok: true, deleted: id });
    return;
  }
  sendError(res, 405, 'Method not allowed');
}

async function handleBackendTest(id, res) {
  const backend = backendsConfig.backends.find((b) => b.id === id);
  if (!backend) { sendError(res, 404, `未找到后端：${id}`); return; }
  try {
    const apiKey = loadBackendApiKey(backend);
    if (!backend.baseUrl) throw new Error('Base URL 未设置');
    if (!apiKey) throw new Error('API Key 未设置');

    const response = await fetch(`${backend.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: backend.defaultModel || backend.models[0] || 'gpt-3.5-turbo', messages: [{ role: 'user', content: 'Please reply only: ok' }], stream: false }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    sendJson(res, 200, { ok: true, output_text: data?.choices?.[0]?.message?.content || '', model: data?.model || '' });
  } catch (error) {
    sendJson(res, 200, { ok: false, message: error.message });
  }
}

async function handleBackendModels(id, res) {
  const backend = backendsConfig.backends.find((b) => b.id === id);
  if (!backend) { sendError(res, 404, `未找到后端：${id}`); return; }
  try {
    const models = await fetchModelsFromBackend(backend);
    backend.models = models;
    if (!backend.defaultModel && models.length) backend.defaultModel = models[0];
    saveBackendsConfig();
    sendJson(res, 200, { ok: true, models });
  } catch (error) {
    sendJson(res, 200, { ok: false, message: error.message });
  }
}

function handleRoute(model, res) {
  const backend = resolveBackend(model);
  sendJson(res, 200, { model, backend: backend ? getBackendInfo(backend) : null });
}

// ── Server ──

const server = http.createServer(async (req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || `${HOST}:${PORT}`}`);

    // Admin UI
    if ((url.pathname === '/' || url.pathname === '/admin') && req.method === 'GET') {
      sendHtml(res, renderAdminPage());
      return;
    }

    // Admin API - backends
    if (url.pathname === '/admin/backends') {
      await handleAdminBackends(req, res);
      return;
    }

    // Admin API - backend by id
    const backendIdMatch = url.pathname.match(/^\/admin\/backends\/([^/]+)$/);
    if (backendIdMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
      await handleBackendById(backendIdMatch[1], req, res);
      return;
    }

    // Admin API - backend test
    const backendTestMatch = url.pathname.match(/^\/admin\/backends\/([^/]+)\/test$/);
    if (backendTestMatch && req.method === 'POST') {
      await handleBackendTest(backendTestMatch[1], res);
      return;
    }

    // Admin API - backend models
    const backendModelsMatch = url.pathname.match(/^\/admin\/backends\/([^/]+)\/models$/);
    if (backendModelsMatch && req.method === 'GET') {
      await handleBackendModels(backendModelsMatch[1], res);
      return;
    }

    // Admin API - route test
    const routeMatch = url.pathname.match(/^\/admin\/route\/(.+)$/);
    if (routeMatch && req.method === 'GET') {
      handleRoute(decodeURIComponent(routeMatch[1]), res);
      return;
    }

    // Health
    if (url.pathname === '/health') {
      sendJson(res, 200, {
        ok: true,
        mock_mode: MOCK_MODE,
        host: HOST,
        port: PORT,
        local_auth_enabled: Boolean(LOCAL_API_KEY),
        backends: backendsConfig.backends.map((b) => ({ id: b.id, name: b.name, baseUrl: b.baseUrl, apiKeySet: Boolean(loadBackendApiKey(b)), models: b.models })),
        defaultBackend: backendsConfig.defaultBackend,
      });
      return;
    }

    // OpenAI - models
    if (url.pathname === '/v1/models' && req.method === 'GET') {
      if (!requireLocalAuth(req, res)) return;
      const models = backendsConfig.backends.flatMap((b) => b.models.map((m) => ({ id: m, object: 'model', created: nowTs(), owned_by: b.id })));
      sendJson(res, 200, { object: 'list', data: models });
      return;
    }

    // OpenAI - responses
    if (url.pathname === '/v1/responses' && req.method === 'POST') {
      if (!requireLocalAuth(req, res)) return;
      await handleResponses(req, res);
      return;
    }

    // OpenAI - response by id
    const responseId = responseIdFromPath(url.pathname);
    if (responseId && req.method === 'GET') {
      if (!requireLocalAuth(req, res)) return;
      const record = store.get(responseId);
      if (!record) { sendError(res, 404, `未找到 response：${responseId}`, 'not_found_error'); return; }
      sendJson(res, 200, record.response);
      return;
    }

    if (responseId && req.method === 'DELETE') {
      if (!requireLocalAuth(req, res)) return;
      const deleted = store.delete(responseId);
      sendJson(res, 200, { id: responseId, object: 'response.deleted', deleted });
      return;
    }

    sendError(res, 404, `未找到路由：${req.method} ${url.pathname}`, 'not_found_error');
  } catch (error) {
    log('request failed:', error);
    sendError(res, error.statusCode || 500, error.message || '服务器内部错误', error.statusCode && error.statusCode < 500 ? 'upstream_error' : 'server_error', error.payload ? { upstream: error.payload } : {});
  }
});

function startServer(retries = 3) {
  server.listen(PORT, HOST, () => {
    log(`bridge listening on http://${HOST}:${PORT}`);
    log(`mock mode: ${MOCK_MODE ? 'enabled' : 'disabled'}`);
    log(`default backend: ${backendsConfig.defaultBackend}`);
    for (const b of backendsConfig.backends) {
      log(`  backend [${b.id}]: ${b.baseUrl || '<no url>'} | models: ${b.models.length} | key: ${loadBackendApiKey(b) ? 'set' : 'not set'}`);
    }
  });

  server.on('error', (err) => {
    if ((err.code === 'EACCES' || err.code === 'EADDRINUSE') && retries > 0) {
      log(`端口 ${PORT} 暂不可用 (${err.code})，3 秒后重试...`);
      setTimeout(() => {
        server.close();
        startServer(retries - 1);
      }, 3000);
    } else {
      log(`启动失败: ${err.message}`);
      process.exit(1);
    }
  });
}

startServer();
