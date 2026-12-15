import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenAI } from '@google/genai';

// Leave time for the bot to reply before grammY's 10-second webhook deadline.
const GEMINI_REQUEST_TIMEOUT_MS = 8000;
const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

/**
 * Creates the configured provider. With no explicit selection, Gemini takes
 * precedence and existing Anthropic-only deployments keep using Claude.
 * @param {Object} options
 * @param {string|null} options.provider - Explicit provider, if configured
 * @param {string|null} options.geminiApiKey
 * @param {string} [options.geminiModel] - Model ID for Gemini
 * @param {string|null} options.anthropicApiKey
 * @returns {import('./AiProvider.js').AiProvider|null}
 */
export function createAiProvider({ provider, geminiApiKey, geminiModel = DEFAULT_GEMINI_MODEL, anthropicApiKey }) {
  switch (provider ?? (geminiApiKey ? 'gemini' : 'anthropic')) {
    case 'gemini':
      if (!geminiApiKey) return null;
      return createGeminiProvider(new GoogleGenAI({ apiKey: geminiApiKey, vertexai: false }), geminiModel);
    case 'anthropic':
      if (!anthropicApiKey) return null;
      return createAnthropicProvider(new Anthropic({ apiKey: anthropicApiKey }));
    default:
      return null;
  }
}

/**
 * @param {GoogleGenAI} client
 * @param {string} model
 * @returns {import('./AiProvider.js').AiProvider}
 */
function createGeminiProvider(client, model) {
  const config = {
    maxOutputTokens: 4096,
    responseMimeType: 'application/json'
  };
  if (model === DEFAULT_GEMINI_MODEL) {
    config.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  return {
    name: 'gemini',
    model,
    async generateJson({ systemPrompt, userMessage }) {
      const response = await client.models.generateContent({
        model,
        contents: userMessage,
        config: {
          ...config,
          abortSignal: AbortSignal.timeout(GEMINI_REQUEST_TIMEOUT_MS),
          systemInstruction: systemPrompt
        }
      });
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason !== 'STOP') {
        console.warn('/airide Gemini generation did not finish', {
          model,
          finishReason: ['MAX_TOKENS', 'SAFETY', 'RECITATION', 'OTHER'].includes(finishReason)
            ? finishReason
            : null
        });
        return '';
      }
      return response.text ?? '';
    }
  };
}

/**
 * @param {Anthropic} client
 * @returns {import('./AiProvider.js').AiProvider}
 */
function createAnthropicProvider(client) {
  const model = 'claude-haiku-4-5-20251001';
  return {
    name: 'anthropic',
    model,
    async generateJson({ systemPrompt, userMessage }) {
      const response = await client.messages.create({
        model,
        max_tokens: 1024,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }]
      });
      return response.content?.[0]?.text ?? '';
    }
  };
}
