import { jest } from '@jest/globals';
import { createAiProvider } from '../../ai/createAiProvider.js';

afterEach(() => {
  jest.restoreAllMocks();
});

it('serializes the Gemini request and reads a completed candidate through the real SDK', async () => {
  const responseText = '{"title":"Gravel ride","when":"tomorrow at 9am"}';
  const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    candidates: [{
      finishReason: 'STOP',
      content: { role: 'model', parts: [{ text: responseText }] }
    }]
  }));
  const provider = createAiProvider({ geminiApiKey: 'test-key' });

  expect(await provider.generateJson({
    systemPrompt: 'Extract ride details as JSON.',
    userMessage: 'Gravel ride tomorrow at 9am'
  })).toBe(responseText);

  expect(fetch).toHaveBeenCalledTimes(1);
  const [[url, options]] = fetch.mock.calls;
  expect(new URL(url).pathname).toMatch(/\/models\/gemini-3\.8-flash:generateContent$/);
  expect(options.method).toBe('POST');
  expect(options.headers.get('x-goog-api-key')).toBe('test-key');
  expect(options.headers.has('x-server-timeout')).toBe(false);
  expect(options.signal.aborted).toBe(false);
  expect(JSON.parse(options.body)).toMatchObject({
    systemInstruction: { parts: [{ text: 'Extract ride details as JSON.' }] },
    contents: [{ role: 'user', parts: [{ text: 'Gravel ride tomorrow at 9am' }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: 'LOW' }
    }
  });
});
