import { config } from '../config.js';

const MAX_INPUT_CHARS = 2000;
const TEXT_FIELDS = ['title', 'when', 'category', 'organizer', 'route', 'duration', 'chat', 'info'];

/**
 * Service for parsing free-form ride descriptions using an AI provider.
 */
export class AiRideService {
  /**
   * @param {import('../ai/AiProvider.js').AiProvider|null} [provider]
   */
  constructor(provider = null) {
    this.provider = provider;
  }

  /**
   * Parse a free-form ride description into structured params.
   *
   * @param {string} userText - Free-form input from the user (ignored when dialogMessages provided)
   * @param {Object} [options]
   * @param {boolean} [options.isUpdate] - True when updating an existing ride
   * @param {string} [options.originalText] - Original text for follow-up re-parse
   * @param {string} [options.followUpText] - Clarification provided by user
   * @param {string[]} [options.dialogMessages] - Full dialog history; when provided, used instead of userText
   * @returns {Promise<{params: Object|null, error: string|null}>}
   *   params keys match RideParamsHelper.VALID_PARAMS (title, when, category, etc.)
   */
  async parseRideText(userText, options = {}) {
    if (!this.provider) {
      console.warn('/airide AI provider is not configured', { provider: config.aiRide.provider });
      return { params: null, error: 'service_unavailable' };
    }

    const { name: provider, model } = this.provider;
    const started = Date.now();
    try {
      const rawText = await this.provider.generateJson({
        systemPrompt: this._buildSystemPrompt(options),
        userMessage: this._buildUserMessage(userText, options)
      });
      const result = this._parseResponse(rawText);
      if (result.error) {
        console.warn('/airide AI response could not be parsed', {
          provider, model, durationMs: Date.now() - started, emptyResponse: !rawText?.trim()
        });
      }
      return result;
    } catch (error) {
      // SDK errors can include request or response data. Log only diagnostic metadata.
      console.error('/airide AI request failed', {
        provider, model, durationMs: Date.now() - started,
        httpStatus: Number.isInteger(error?.status) ? error.status : null,
        timedOut: error?.name === 'TimeoutError' || error?.name === 'AbortError'
      });
      return { params: null, error: 'service_unavailable' };
    }
  }

  _buildSystemPrompt(options = {}) {
    const now = new Date();
    const timezone = config.dateFormat?.defaultTimezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const currentDate = now.toLocaleString('en-GB', { timeZone: timezone, dateStyle: 'full', timeStyle: 'short' });

    const base = `You are a structured data extractor for a cycling ride scheduling bot.
Extract ride details from the user's message and return ONLY a valid JSON object.
Use these exact field names:
  title: ride name or short description
  when: date/time in natural language (e.g. "tomorrow at 6pm", "Saturday 10am")
  category: one of "mixed","road","gravel","mtb","mtb-xc","e-bike","virtual"
  organizer: name of the organizer
  meet: one meeting point as a string (preserving line breaks), or an array of strings for explicitly described alternative starting points, in order of mention
  routes: array of strings, each string either a route URL or "Label | URL"
  dist: distance in km as a string number, e.g. "70"
  duration: e.g. "2h 30m", "90m", "1.5h"
  speed: average moving speed string, e.g. "25-28", "25+", "-28", "~25", or an array of these strings for separate pace groups
  cruisingSpeed: cruising speed normally held on flat, fast sections, using the same string or array forms
  chat: Telegram coordination chat or invite link
  info: additional notes
  settings: optional object
  settings.notifyParticipation: boolean
  settings.requireParticipationApproval: boolean
  settings.participantLimit: integer from 0 through 1000; 0 means unlimited

Set chat to a link only when the user explicitly identifies it as the ride's Telegram coordination chat or invite.
Do not map route links, event links, or arbitrary URLs from notes to chat.
In update mode, return {"chat":"-"} if the user asks to remove the coordination chat, even when no link is supplied.

Meeting points: At most five starting points are supported. Do not invent alternatives or split descriptive line breaks into points. Never truncate an oversized explicit list; return it for validation feedback.

When extracting organizer, meet, or info, prefer the user's exact wording and line breaks for the value. Leave out surrounding instructions and field labels.

Speed classification rules:
- Explicit average wording ("average speed", "average moving speed", "avg speed", "средняя скорость", "средняя скорость движения") maps to speed.
- Otherwise unqualified riding speed, pace, cruising speed, riding/holding wording (including "скорость", "темп группы", "едем", "держим") maps to cruisingSpeed.
- Return both when both concepts are supplied. Never infer one from the other.
- Multiple explicitly described pace groups use arrays in the user's order, without sorting or inventing groups.
- A single common speed stays a string. Lists can have different lengths. Each position corresponds to A, B, C, D, E.
- At most five groups are supported. Never truncate an oversized explicit list; return it for validation feedback.

Today: ${currentDate} (${timezone})
Return ONLY valid JSON, no markdown, no explanation. Omit fields that are not mentioned.`;

    const mode = options.isUpdate
      ? 'UPDATE MODE: The ride already exists. Return only fields the user explicitly wants to change. Omit unchanged fields, including title and when. Title and when are required and cannot be cleared. Use "-" to clear an optional field the user explicitly asks to remove.'
      : 'CREATE MODE: Title and when are required to save the ride. Omit either field until the user supplies it.';

    if (options.dialogMessages) {
      const richInstructions = options.richSources?.length
        ? '\n\nRich Text blocks are indexed in the input. When consecutive blocks from one message are intended as ride notes, return infoSource: {"message":1,"first":2,"last":5} using their actual indexes. Include all intended notes blocks, including quotes, photos, maps, formulas and dividers. Exclude instructions and blocks used for other ride fields. Also return the human-readable notes in info as a fallback if the block references cannot be resolved. For composed or paraphrased notes, return info alone.'
        : '';
      const dateInstructions = options.telegramDates?.length
        ? '\n\nThe input includes exact UTC times from Telegram date tags. If a tag provides the ride start, copy its iso value into when. Use a later correction over an earlier tag. Ignore tags used for deadlines or other dates.'
        : '';
      return `${base}\n\n${mode}\n\nThis is a multi-turn conversation. Keep earlier details or edits that still apply. Later messages take priority over earlier ones for the same field.${richInstructions}${dateInstructions}`;
    }

    return `${base}\n\n${mode}`;
  }

  _buildUserMessage(userText, options) {
    const { originalText, followUpText, dialogMessages } = options;

    // Dialog mode: combine numbered messages into one block
    if (dialogMessages && dialogMessages.length > 0) {
      const combined = dialogMessages
        .map((msg, i) => `[${i + 1}] ${msg.slice(0, MAX_INPUT_CHARS)}`)
        .join('\n');
      const rich = options.richSources?.length
        ? `\n\nRich Text block index (text previews): ${JSON.stringify(options.richSources)}` : '';
      const dateTags = options.telegramDates?.map(({ text, ...date }) => ({ ...date, text: text.slice(0, 160) }));
      const dates = dateTags?.length ? `\n\nTelegram date tags: ${JSON.stringify(dateTags)}` : '';
      return combined + rich + dates;
    }

    // Follow-up re-parse: combine original + clarification
    if (originalText && followUpText) {
      return `Original description: ${originalText.slice(0, MAX_INPUT_CHARS)}\nUser's clarification: ${followUpText.slice(0, MAX_INPUT_CHARS)}`;
    }

    return userText.slice(0, MAX_INPUT_CHARS);
  }

  _parseResponse(rawText) {
    // Strip markdown code fences if present
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

    let parsed;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      return { params: null, error: 'invalid_response' };
    }

    if (typeof parsed !== 'object' || Array.isArray(parsed) || parsed === null) {
      return { params: null, error: 'invalid_response' };
    }

    if (TEXT_FIELDS.some(field => parsed[field] != null && typeof parsed[field] !== 'string')) {
      return { params: null, error: 'invalid_response' };
    }

    if (parsed.dist != null && typeof parsed.dist !== 'string' && !Number.isFinite(parsed.dist)) {
      return { params: null, error: 'invalid_response' };
    }

    if (parsed.title?.trim() === '-' || parsed.when?.trim() === '-') {
      return { params: null, error: 'invalid_response' };
    }

    if (typeof parsed.routes === 'string') {
      parsed.routes = [parsed.routes.trim()];
    }

    if (Array.isArray(parsed.routes)) {
      parsed.routes = parsed.routes
        .map(v => typeof v === 'string' ? v.trim() : v)
        .filter(v => typeof v === 'string' && v !== '');
    }

    // Remove null/empty-string fields so FieldProcessor isn't confused
    const params = Object.fromEntries(
      Object.entries(parsed).filter(([key, v]) => ['speed', 'cruisingSpeed'].includes(key) || (v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)))
    );

    return { params, error: null };
  }
}
