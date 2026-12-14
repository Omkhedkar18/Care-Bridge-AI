export class AIProviderError extends Error {
  constructor(message) {
    super(message || 'The configured AI provider could not complete the request. Check its API key, model, and network connection, then try again.');
    this.name = 'AIProviderError';
  }
}

function providerResponseError(provider, status) {
  if (status === 401 || status === 403) {
    return new AIProviderError(`${provider} rejected the API key or API access (HTTP ${status}). Check the key and its API permissions.`);
  }
  if (status === 404) {
    return new AIProviderError(`${provider} model was not found or is unavailable (HTTP 404). Check the configured model name.`);
  }
  if (status === 429) {
    return new AIProviderError(`${provider} rate limit or quota was reached (HTTP 429). Check the provider quota and try again later.`);
  }
  if (status >= 500) {
    return new AIProviderError(`${provider} is temporarily unavailable (HTTP ${status}). Try again later.`);
  }
  return new AIProviderError(`${provider} rejected the request (HTTP ${status}). Check the model and request configuration.`);
}

function providerRequestError(error, provider) {
  if (error instanceof AIProviderError) return error;
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return new AIProviderError(`${provider} request timed out. Try again or choose a faster model.`);
  }
  if (error instanceof SyntaxError) {
    return new AIProviderError(`${provider} returned an invalid response. Try again later.`);
  }
  return new AIProviderError(`Could not connect to ${provider}. Check server internet access and try again.`);
}

export function getAIConfiguration(env = process.env) {
  const preferred = String(env.AI_PROVIDER || '').trim().toLowerCase();
  const providers = {
    openai: env.OPENAI_API_KEY ? { provider: 'openai', apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL || 'gpt-4o-mini' } : null,
    gemini: env.GEMINI_API_KEY ? { provider: 'gemini', apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || 'gemini-3.5-flash-lite' } : null
  };
  if (preferred === 'openai' || preferred === 'gemini') return providers[preferred];
  return providers.openai || providers.gemini;
}

export function getAIStatus(env = process.env) {
  const config = getAIConfiguration(env);
  return { configured: Boolean(config), provider: config?.provider || null, model: config?.model || null };
}

export function toGeminiFunctionDeclarations(definitions) {
  return definitions.map(item => ({
    name: item.function.name,
    description: item.function.description,
    parameters: cleanGeminiSchema(item.function.parameters)
  }));
}

function cleanGeminiSchema(schema) {
  if (Array.isArray(schema)) return schema.map(cleanGeminiSchema);
  if (!schema || typeof schema !== 'object') return schema;
  const result = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties' || key === 'format') continue;
    result[key] = cleanGeminiSchema(value);
  }
  return result;
}

export async function callOpenAI(config, messages, tools) {
  const base = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
  let response;
  try {
    response = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.model, temperature: 0.3, max_tokens: 1200, messages, tools, tool_choice: 'auto' }),
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) throw providerResponseError('OpenAI', response.status);
    const data = await response.json();
    const message = data.choices?.[0]?.message;
    if (!message) throw new AIProviderError('OpenAI returned no message content. Try again later.');
    return message;
  } catch (error) {
    throw providerRequestError(error, 'OpenAI');
  }
}

export async function callGemini(config, systemPrompt, contents, definitions) {
  let response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': config.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: [{ functionDeclarations: toGeminiFunctionDeclarations(definitions) }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 1200 }
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) throw providerResponseError('Gemini', response.status);
    const data = await response.json();
    const candidate = data.candidates?.[0];
    if (!candidate?.content?.parts) throw new AIProviderError('Gemini returned no generated content. Try rephrasing the request.');
    return candidate.content;
  } catch (error) {
    throw providerRequestError(error, 'Gemini');
  }
}
