import { jest } from '@jest/globals';

const generateContent = jest.fn();
const createMessage = jest.fn();
const GoogleGenAI = jest.fn(function () {
  this.models = { generateContent };
});
const Anthropic = jest.fn(function () {
  this.messages = { create: createMessage };
});

jest.unstable_mockModule('@google/genai', () => ({ GoogleGenAI }));
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: Anthropic }));

const { createAiProvider } = await import('../../ai/createAiProvider.js');

const request = {
  systemPrompt: 'Extract ride details as JSON.',
  userMessage: 'Gravel ride tomorrow at 9am'
};
const responseText = '{"title":"Gravel ride","when":"tomorrow at 9am"}';

beforeEach(() => {
  jest.clearAllMocks();
  generateContent.mockResolvedValue({
    candidates: [{ finishReason: 'STOP' }],
    text: responseText
  });
  createMessage.mockResolvedValue({ content: [{ type: 'text', text: responseText }] });
});

it('uses the configured Gemini model with its own thinking defaults', async () => {
  const provider = createAiProvider({
    geminiApiKey: 'gemini-key',
    geminiModel: 'gemini-3.5-flash-lite'
  });

  expect(await provider.generateJson(request)).toBe(responseText);
  const [[payload]] = generateContent.mock.calls;
  expect(payload.model).toBe('gemini-3.5-flash-lite');
  expect(payload.config).not.toHaveProperty('thinkingConfig');
});

it.each([
  { geminiApiKey: 'gemini-key' },
  { geminiApiKey: 'gemini-key', anthropicApiKey: 'claude-key' },
  { provider: 'gemini', geminiApiKey: 'gemini-key', anthropicApiKey: 'claude-key' }
])('maps the request to Gemini with configuration %j', async (options) => {
  const provider = createAiProvider(options);

  expect(await provider.generateJson(request)).toBe(responseText);
  expect(GoogleGenAI).toHaveBeenCalledWith({ apiKey: 'gemini-key', vertexai: false });
  expect(generateContent).toHaveBeenCalledWith({
    model: 'gemini-3.8-flash',
    contents: request.userMessage,
    config: {
      systemInstruction: request.systemPrompt,
      maxOutputTokens: 4096,
      thinkingConfig: { thinkingLevel: 'LOW' },
      abortSignal: expect.any(AbortSignal),
      responseMimeType: 'application/json'
    }
  });
  expect(Anthropic).not.toHaveBeenCalled();
});

it.each([
  { anthropicApiKey: 'claude-key' },
  { provider: 'anthropic', geminiApiKey: 'gemini-key', anthropicApiKey: 'claude-key' }
])('maps the request to Claude with configuration %j', async (options) => {
  const provider = createAiProvider(options);

  expect(await provider.generateJson(request)).toBe(responseText);
  expect(Anthropic).toHaveBeenCalledWith({ apiKey: 'claude-key' });
  expect(createMessage).toHaveBeenCalledWith({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    system: request.systemPrompt,
    messages: [{ role: 'user', content: request.userMessage }]
  });
  expect(GoogleGenAI).not.toHaveBeenCalled();
});

it.each([
  {},
  { provider: 'gemini', anthropicApiKey: 'claude-key' },
  { provider: 'anthropic', geminiApiKey: 'gemini-key' },
  { provider: 'unknown', geminiApiKey: 'gemini-key', anthropicApiKey: 'claude-key' }
])('does not initialize an SDK with configuration %j', (options) => {
  expect(createAiProvider(options)).toBeNull();
  expect(GoogleGenAI).not.toHaveBeenCalled();
  expect(Anthropic).not.toHaveBeenCalled();
});

it('returns empty text when Gemini has no text to extract', async () => {
  generateContent.mockResolvedValue({ candidates: [{ finishReason: 'STOP' }] });

  const provider = createAiProvider({ geminiApiKey: 'gemini-key' });
  expect(await provider.generateJson(request)).toBe('');
});

it.each(['MAX_TOKENS', 'SAFETY'])('discards Gemini output terminated with %s', async (finishReason) => {
  generateContent.mockResolvedValue({
    candidates: [{ finishReason }],
    text: responseText
  });

  const provider = createAiProvider({ geminiApiKey: 'gemini-key' });
  expect(await provider.generateJson(request)).toBe('');
});

it('propagates a Gemini request failure without trying Claude', async () => {
  generateContent.mockRejectedValue(new Error('Quota exceeded'));

  const provider = createAiProvider({ geminiApiKey: 'gemini-key', anthropicApiKey: 'claude-key' });
  await expect(provider.generateJson(request)).rejects.toThrow('Quota exceeded');
  expect(Anthropic).not.toHaveBeenCalled();
});
