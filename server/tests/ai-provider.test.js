import test from 'node:test';
import assert from 'node:assert/strict';
import { callGemini, callOpenAI, getAIConfiguration, getAIStatus, toGeminiFunctionDeclarations } from '../src/agents/provider.js';
import { toolDefinitions } from '../src/agents/tooling.js';
import { runCareAgent } from '../src/agents/orchestrator.js';

test('AI provider selection honors the explicit provider and never exposes a key in status', () => {
  const env = { AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'test-only-secret', OPENAI_API_KEY: 'another-test-key' };
  assert.equal(getAIConfiguration(env).provider, 'gemini');
  assert.deepEqual(getAIStatus(env), { configured: true, provider: 'gemini', model: 'gemini-3.5-flash-lite' });
  assert.equal(JSON.stringify(getAIStatus(env)).includes('test-only-secret'), false);
  assert.equal(getAIConfiguration({ AI_PROVIDER: 'gemini', OPENAI_API_KEY: 'test-only-secret' }), null);
  assert.equal(getAIConfiguration({ OPENAI_API_KEY: 'test-only-secret' }).provider, 'openai');
});

test('Gemini function schemas omit unsupported JSON Schema-only fields', () => {
  const declarations = toGeminiFunctionDeclarations(toolDefinitions);
  assert.ok(declarations.some(item => item.name === 'createReminder'));
  assert.equal(JSON.stringify(declarations).includes('additionalProperties'), false);
  assert.equal(JSON.stringify(declarations).includes('date-time'), false);
});

test('Gemini call uses the API key header and parses model content', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Hello from a mocked model.' }] } }] }) };
  };
  try {
    const result = await callGemini({ model: 'gemini-test', apiKey: 'test-only-secret' }, 'System', [{ role: 'user', parts: [{ text: 'Hi' }] }], []);
    assert.equal(result.parts[0].text, 'Hello from a mocked model.');
    assert.match(request.url, /models\/gemini-test:generateContent$/);
    assert.equal(request.options.headers['x-goog-api-key'], 'test-only-secret');
    assert.equal(request.url.includes('test-only-secret'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test('Gemini HTTP failures report safe, actionable status information', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  try {
    await assert.rejects(
      callGemini({ model: 'gemini-test', apiKey: 'test-only-secret' }, 'System', [], []),
      { name: 'AIProviderError', message: /rejected the API key or API access \(HTTP 403\)/ }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Gemini timeouts are distinguished from API key or model failures', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new DOMException('Timed out', 'TimeoutError'); };
  try {
    await assert.rejects(
      callGemini({ model: 'gemini-test', apiKey: 'test-only-secret' }, 'System', [], []),
      { name: 'AIProviderError', message: /request timed out/ }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('OpenAI-compatible chat parses a response without exposing its key in the URL', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return { ok: true, json: async () => ({ choices: [{ message: { role: 'assistant', content: 'Hello from the mocked OpenAI-compatible API.' } }] }) };
  };
  try {
    const message = await callOpenAI({ provider: 'openai', apiKey: 'test-only-secret', model: 'test-model' }, [{ role: 'user', content: 'Hi' }], []);
    assert.equal(message.content, 'Hello from the mocked OpenAI-compatible API.');
    assert.equal(request.options.headers.Authorization, 'Bearer test-only-secret');
    assert.equal(request.url.includes('test-only-secret'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('CareBridge orchestrator uses Gemini for ordinary general questions', async () => {
  const originalFetch = globalThis.fetch;
  const originalProvider = process.env.AI_PROVIDER;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiModel = process.env.GEMINI_MODEL;
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'test-only-secret';
  process.env.GEMINI_MODEL = 'gemini-test';
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.contents.at(-1).parts[0].text, 'What is 2 plus 2?');
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '2 plus 2 equals 4.' }] } }] }) };
  };
  try {
    const result = await runCareAgent('What is 2 plus 2?', { _id: 'test-user' }, []);
    assert.equal(result.provider, 'gemini');
    assert.equal(result.mode, 'configured_ai');
    assert.equal(result.text, '2 plus 2 equals 4.');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = originalProvider;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalGeminiKey;
    if (originalGeminiModel === undefined) delete process.env.GEMINI_MODEL; else process.env.GEMINI_MODEL = originalGeminiModel;
  }
});

test('CareBridge skips the old canned replies when sending conversation context to AI', async () => {
  const originalFetch = globalThis.fetch;
  const originalProvider = process.env.AI_PROVIDER;
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'test-only-secret';
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.contents.length, 1);
    assert.equal(body.contents[0].parts[0].text, 'What is 2 plus 2?');
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: '2 plus 2 equals 4.' }] } }] }) };
  };
  try {
    const oldReply = 'I’m your care coordination assistant. I can help organize appointments, reminders, clinics, and questions for your care team. I don’t diagnose or prescribe. What would you like to organize today?';
    await runCareAgent('What is 2 plus 2?', { _id: 'test-user' }, [{ role: 'user', content: 'hello' }, { role: 'assistant', content: oldReply }]);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalProvider === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = originalProvider;
    if (originalGeminiKey === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = originalGeminiKey;
  }
});
