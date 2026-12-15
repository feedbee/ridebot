/**
 * @typedef {Object} AiRequest
 * @property {string} systemPrompt - Instructions for extracting ride data
 * @property {string} userMessage - Ride description and any follow-up details
 */

/**
 * @typedef {Object} AiProvider
 * @property {string} [name] - Provider name for diagnostics
 * @property {string} [model] - Model ID for diagnostics
 * @property {(request: AiRequest) => Promise<string>} generateJson -
 *   Returns the model's response text, or an empty string when there is no text.
 *   Rejects on request failure. The caller parses and validates the response.
 */

export {};
