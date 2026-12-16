import { parseMeetingPoints, meetingPointsToInput } from '../utils/start-points.js';
import { InlineKeyboard } from 'grammy';
import { BaseCommandHandler } from './BaseCommandHandler.js';
import { parseDateTimeInput } from '../utils/date-input-parser.js';
import { normalizeCategory } from '../utils/category-utils.js';
import { parseSpeedField, speedInputError } from '../utils/pace-groups.js';
import { parseDuration } from '../utils/duration-parser.js';
import { RouteParser } from '../utils/route-parser.js';
import { getRideRoutes, parseRouteEntries } from '../utils/route-links.js';
import { UserProfile } from '../models/UserProfile.js';
import { TelegramRichText } from '../utils/telegram-rich-text.js';
import { FORMATTED_PARAM_FIELDS, formatMeetingInput, joinFormattedMeetingPoints } from '../utils/ride-formatted-fields.js';
import { escapeHtml } from '../utils/html-escape.js';
import { toOutgoingMessage } from '../telegram/RichMessage.js';
import { RIDE_ARCHIVE_AFTER_HOURS, isRideArchived } from '../services/ride-lifecycle.js';

const MAX_DIALOG_MESSAGES = 10;

function describeTelegramDates(source, start, message) {
  return source.dateTimes.filter(date => !date.inContentBlock && date.start >= start &&
    (!source.blocks || source.blocks.some(block => block.kind === 'paragraph' && date.start >= block.start && date.end <= block.end))
  ).map(date => {
    const lineStart = Math.max(start, source.text.lastIndexOf('\n', date.start - 1) + 1);
    const lineEnd = source.text.indexOf('\n', date.end);
    const label = source.text.slice(lineStart, date.start).trim();
    const trailingText = source.text.slice(date.end, lineEnd < 0 ? undefined : lineEnd).trim();
    const explicit = !trailingText && (/^(?:📅\s*)?(?:when|когда):$/i.test(label)
      || (date.start === start && !source.text.slice(date.end).trim()));
    return { ...date, message, explicit };
  });
}

function resolveAiDate(value, dates, previousTag) {
  const explicit = dates.filter(date => date.explicit);
  if (explicit.length === 1) return explicit[0];
  const matches = dates.filter(date => value?.trim() === date.text.trim() || value === date.iso);
  if (matches.length === 1) return matches[0];
  if (!explicit.length && previousTag && (!value || value === previousTag.iso || value.trim() === previousTag.text.trim())) {
    return previousTag;
  }
  return null;
}

function describeRichSources(inputs) {
  return inputs.flatMap(({ source, start }, messageIndex) =>
    (source.blocks || []).flatMap((block, blockIndex) => {
      if (block.end <= start) return [];
      return [{
        message: messageIndex + 1,
        block: blockIndex + 1,
        kind: block.kind,
        text: source.text.slice(Math.max(start, block.start), block.end).slice(0, 160)
      }];
    })
  ).slice(-100);
}

function restoreRichNotes(params, inputs, availableBlocks) {
  const { infoSource, ...rideParams } = params;
  const { message, first, last } = infoSource || {};
  if (rideParams.info === '-' || ![message, first, last].every(value => Number.isSafeInteger(value) && value > 0) || first > last) {
    return { params: rideParams };
  }
  const input = inputs[message - 1];
  const start = input?.source.blocks?.[first - 1]?.start;
  const end = input?.source.blocks?.[last - 1]?.end;
  const selected = availableBlocks.filter(entry =>
    entry.message === message && entry.block >= first && entry.block <= last
  );
  if (start === undefined || end === undefined || selected.length !== last - first + 1) {
    return { params: rideParams };
  }
  const notesStart = Math.max(input.start, start);
  const notes = input.source.format({ allowBlocks: true }, notesStart, end);
  if (!notes.text.trim()) return { params: rideParams };
  return { params: { ...rideParams, info: notes.text }, notes, notesRange: { message, start: notesStart, end } };
}

function findFormattedValue(value, inputs, format) {
  if (typeof value !== 'string' || !value || value === '-') return undefined;
  for (const { source, start } of inputs) {
    const offset = source.text.indexOf(value, start);
    if (offset < 0) continue;
    if (source.text.indexOf(value, offset + 1) >= 0) return undefined;
    const before = offset > start ? source.text[offset - 1] : '';
    const after = source.text[offset + value.length] || '';
    if ((/[\p{L}\p{N}]$/u.test(before) && /^[\p{L}\p{N}]/u.test(value))
        || (/[\p{L}\p{N}]$/u.test(value) && /^[\p{L}\p{N}]/u.test(after))) return undefined;
    const candidate = format(source, offset, offset + value.length);
    return candidate.html !== escapeHtml(candidate.text) ? candidate : undefined;
  }
}

function findSourceFormatting(params, inputs) {
  const formatted = {};
  const latestFirst = [...inputs].reverse();
  for (const [key, policy] of Object.entries(FORMATTED_PARAM_FIELDS)) {
    const value = params[key];
    const formatInline = (source, start, end) => source.format(source.blocks ? undefined : policy, start, end);
    if (key === 'meet' && Array.isArray(value)) {
      const { points } = parseMeetingPoints(value);
      if (!points) continue;
      const matches = points.map(point => findFormattedValue(point, latestFirst, formatInline));
      if (matches.some(Boolean)) {
        formatted.meet = joinFormattedMeetingPoints(points.map((point, index) =>
          matches[index] ?? { text: point, html: escapeHtml(point) }
        ));
      }
      continue;
    }
    const candidate = findFormattedValue(value, latestFirst, key === 'meet' ? formatMeetingInput : formatInline);
    if (candidate) formatted[key] = candidate;
  }
  return formatted;
}

/**
 * Handler for the /airide command.
 * Enters an iterative dialog mode: each user message refines the ride,
 * a single preview message is kept alive (edited in-place) with Confirm/Cancel
 * buttons. Up to 10 messages are allowed; on Confirm/Cancel all bot dialog
 * messages are deleted (same as the wizard).
 */
export class AiRideCommandHandler extends BaseCommandHandler {
  /**
   * @param {import('../services/RideService.js').RideService} rideService
   * @param {import('../formatters/MessageFormatter.js').MessageFormatter} messageFormatter
   * @param {import('../services/RideMessagesService.js').RideMessagesService} rideMessagesService
   * @param {import('../services/AiRideService.js').AiRideService} aiRideService
   */
  constructor(rideService, messageFormatter, rideMessagesService, aiRideService) {
    super(rideService, messageFormatter, rideMessagesService);
    this.aiRideService = aiRideService;
    /** @type {Map<string, Object>} keyed by `${userId}:${chatId}` */
    this.states = new Map();
  }

  /**
   * Entry point for the /airide command.
   * @param {import('grammy').Context} ctx
   */
  async handle(ctx) {
    const rawText = ctx.message.text.replace(/^\/airide(?:@\w+)?\s*/i, '').trim();
    await this._startDialog(ctx, rawText);
  }

  /**
   * Start an AI-assisted create dialog from the expanded main menu.
   * @param {import('grammy').Context} ctx
   * @returns {Promise<void>}
   */
  async handleInlineMenu(ctx) {
    await ctx.answerCallbackQuery();
    await this._startDialog(ctx, '');
  }

  /**
   * Start a create or update AI dialog from normalized input.
   * @param {import('grammy').Context} ctx
   * @param {string} rawText
   * @returns {Promise<void>}
   */
  async _startDialog(ctx, rawText) {
    const stateKey = this._stateKey(ctx.from.id, ctx.chat.id);

    if (this.states.has(stateKey)) {
      await ctx.reply(this.translate(ctx, 'commands.airide.sessionAlreadyActive'));
      return;
    }

    const resolvedInput = this._resolveCommandInput(ctx, rawText);
    if (resolvedInput.error) {
      await this.replyWithCodeExamples(ctx, resolvedInput.error);
      return;
    }

    const { mode, rideId, freeText } = resolvedInput;

    let ride = null;
    if (mode === 'update') {
      ride = await this.rideService.getRide(rideId);
      if (!ride) {
        await ctx.reply(this.translate(ctx, 'commands.common.rideNotFoundById', { id: rideId }));
        return;
      }
      if (!this.isRideCreator(ride, ctx.from.id)) {
        await ctx.reply(this.translate(ctx, 'commands.update.onlyCreator'));
        return;
      }
    }

    this.states.set(stateKey, {
      mode,
      rideId,
      ride,
      userMessages: [],
      userSources: [],
      messageCount: 0,
      lastParams: null,
      previewMessageId: null,
      botMessageIds: [],
      routeInfoCache: {}
    });

    if (freeText) {
      await this._processMessage(ctx, stateKey, freeText);
    } else {
      const promptKey = mode === 'update'
        ? 'commands.airide.dialogUpdatePrompt'
        : 'commands.airide.dialogPrompt';
      const msg = await ctx.reply(this.translate(ctx, promptKey));
      const state = this.states.get(stateKey);
      if (state) state.botMessageIds.push(msg.message_id);
    }
  }

  /**
   * Handles each user message in the dialog.
   * @param {import('grammy').Context} ctx
   */
  async handleTextInput(ctx) {
    if (ctx.message?.text?.startsWith('/')) return;

    const stateKey = this._stateKey(ctx.from.id, ctx.chat.id);
    const state = this.states.get(stateKey);
    if (!state) return;

    if (state.messageCount >= MAX_DIALOG_MESSAGES) return;

    const text = TelegramRichText.read(ctx.message).text;
    if (!text.trim() || text.startsWith('/')) return;
    await this._processMessage(ctx, stateKey, text);
  }

  /**
   * Handles confirm/cancel callback queries.
   * Callback data format: `airide:(confirm|cancel):<userId>:<chatId>`
   * @param {import('grammy').Context} ctx
   */
  async handleCallback(ctx) {
    const action = ctx.match[1];
    const stateKey = ctx.match[2];
    const state = this.states.get(stateKey);

    if (!state || state.saving) {
      await ctx.answerCallbackQuery(this.translate(ctx, 'commands.airide.sessionExpired'));
      return;
    }

    if (action === 'cancel') {
      this.states.delete(stateKey);
      await this._cleanupDialog(ctx, state);
      await ctx.answerCallbackQuery();
      await ctx.reply(this.translate(ctx, 'commands.airide.cancelled'));
      return;
    }

    if (action === 'confirm') {
      if (state.previewPending) {
        await ctx.answerCallbackQuery();
        return;
      }
      // Validate required fields before saving
      const params = state.lastParams ?? {};
      const existingRide = state.ride;
      const hasTitle = params.title || existingRide?.title;
      const hasWhen = params.when || existingRide?.date;

      if (state.mode === 'update' && isRideArchived(existingRide) && !params.when) {
        await ctx.answerCallbackQuery(this.translate(ctx, 'services.ride.archivedUpdate', {
          hours: RIDE_ARCHIVE_AFTER_HOURS
        }));
        return;
      }

      if (!hasTitle || !hasWhen) {
        const missing = [
          !hasTitle ? (ctx.lang === 'ru' ? 'название' : 'title') : null,
          !hasWhen  ? (ctx.lang === 'ru' ? 'дата'    : 'date')  : null
        ].filter(Boolean).join(', ');
        await ctx.answerCallbackQuery(
          this.translate(ctx, 'commands.airide.missingFieldsError', { fields: missing })
        );
        return;
      }

      state.saving = true;
      try {
        await this._executeRideOperation(ctx, stateKey, state);
      } finally {
        state.saving = false;
      }
    }
  }

  // ─── Private helpers ────────────────────────────────────────────────────────

  _stateKey(userId, chatId) {
    return `${userId}:${chatId}`;
  }

  /**
   * Detect update mode when text starts with optional `#rideId`.
   * `/airide`          → create, no freeText
   * `/airide <text>`   → create, freeText = text
   * `/airide #id`      → update, no freeText
   * `/airide #id text` → update, freeText = text
   */
  _parseCommandInput(text) {
    if (!text) return { mode: 'create', rideId: null, freeText: null };

    const match = text.match(/^#([a-zA-Z0-9]+)(?:\s+([\s\S]+))?$/);
    if (match) {
      return { mode: 'update', rideId: match[1], freeText: match[2]?.trim() || null };
    }
    return { mode: 'create', rideId: null, freeText: text };
  }

  /**
   * Resolve create/update mode from command text and replied ride message.
   * Explicit `#rideId` in the command takes precedence. If the command is sent
   * as a reply to a ride message, reuse the same ride ID extraction logic that
   * other ride commands already rely on.
   * @param {import('grammy').Context} ctx
   * @param {string} rawText
   * @returns {{mode: string, rideId: string|null, freeText: string|null, error: string|null}}
   */
  _resolveCommandInput(ctx, rawText) {
    const parsedInput = this._parseCommandInput(rawText);
    if (parsedInput.mode === 'update' || !ctx.message?.reply_to_message) {
      return { ...parsedInput, error: null };
    }

    const extractOptions = ctx.lang ? { language: ctx.lang } : undefined;
    const extraction = extractOptions
      ? this.rideMessagesService.extractRideId(ctx.message, extractOptions)
      : this.rideMessagesService.extractRideId(ctx.message);

    if (extraction.error) {
      return { ...parsedInput, error: extraction.error };
    }

    return {
      mode: 'update',
      rideId: extraction.rideId,
      freeText: parsedInput.freeText,
      error: null
    };
  }

  /**
   * Process a single dialog message: call AI, update preview.
   */
  async _processMessage(ctx, stateKey, text) {
    const state = this.states.get(stateKey);
    if (!state || state.saving) return;

    state.previewPending = true;
    state.userMessages.push(text);
    const source = TelegramRichText.read(ctx.message);
    (state.userSources ??= []).push({ source, start: Math.max(0, source.text.trimEnd().length - text.trimEnd().length) });
    state.messageCount++;

    const requestVersion = state.messageCount;
    const isCurrent = () => this.states.get(stateKey) === state && state.messageCount === requestVersion;
    const richSources = describeRichSources(state.userSources);
    const telegramDates = state.userSources.flatMap(({ source, start }, index) =>
      describeTelegramDates(source, start, index + 1)
    ).slice(-50);
    const { params: extracted, error } = await this.aiRideService.parseRideText('', {
      isUpdate: state.mode === 'update',
      dialogMessages: [...state.userMessages],
      ...(richSources.length ? { richSources } : {}),
      ...(telegramDates.length ? { telegramDates: telegramDates.map(({ message, text, iso, explicit }) =>
        ({ message, text, iso, explicit })) } : {})
    });

    if (!isCurrent()) return;
    if (error) {
      this.states.delete(stateKey);
      await this._cleanupDialog(ctx, state);
      const messageKey = error === 'service_unavailable'
        ? 'commands.airide.serviceUnavailable'
        : 'commands.airide.parseError';
      await ctx.reply(this.translate(ctx, messageKey));
      return;
    }

    const { params, notes, notesRange } = restoreRichNotes(extracted, state.userSources, richSources);
    const isNotesDate = date => notesRange && date?.message === notesRange.message
      && date.start >= notesRange.start && date.end <= notesRange.end;
    const message = state.userSources.length;
    const dates = telegramDates.filter(date => !isNotesDate(date));
    const currentDates = dates.filter(date => date.message === message);
    // A newer reply can supersede an in-flight request that contained an explicit start.
    const pending = dates.filter(date => date.explicit && date.message < message
      && date.message > (state.resolvedDateMessage ?? 0));
    const latestPending = pending.filter(date => date.message === pending.at(-1)?.message);
    const previousTag = isNotesDate(state.startDateTag) ? null : state.startDateTag;
    state.startDateTag = resolveAiDate(params.when, currentDates,
      latestPending.length === 1 ? latestPending[0] : previousTag);
    state.resolvedDateMessage = message;
    if (state.startDateTag) params.when = state.startDateTag.iso;
    state.lastParams = params;
    state.formattedParams = findSourceFormatting(params, state.userSources);
    if (notes) state.formattedParams.info = notes;
    if (params.when) {
      const { error: dateError } = parseDateTimeInput(params.when, { language: ctx.lang });
      if (dateError) {
        await this._queuePreview(ctx, stateKey, state, isCurrent, dateError,
          new InlineKeyboard().text(this.translate(ctx, 'buttons.cancel'), `airide:cancel:${stateKey}`));
        return;
      }
    }
    if (params.meet !== undefined) {
      const meeting = parseMeetingPoints(state.mode === 'update' && params.meet === '-' ? '' : params.meet);
      if (meeting.error) {
        await this._queuePreview(ctx, stateKey, state, isCurrent, this.translate(ctx, `startPoints.${meeting.error}`),
          new InlineKeyboard().text(this.translate(ctx, 'buttons.cancel'), `airide:cancel:${stateKey}`));
        return;
      }
    }
    for (const prefix of ['speed', 'cruisingSpeed']) {
      if (params[prefix] === undefined) continue;
      const parsed = parseSpeedField(params[prefix], prefix, state.mode === 'update');
      if (parsed.error) {
        await this._queuePreview(ctx, stateKey, state, isCurrent, speedInputError(prefix, parsed, ctx.lang),
          new InlineKeyboard().text(this.translate(ctx, 'buttons.cancel'), `airide:cancel:${stateKey}`));
        return;
      }
    }

    // Enrich a copy of params with route-parsed data for the preview only.
    // Keep the un-enriched values for confirmation. RideService re-parses routes.
    const previewParams = await this._enrichWithRouteInfo(params, state);
    if (!isCurrent()) return;

    const creatorProfile = UserProfile.fromTelegramUser(ctx.from);
    const previewObj = this._buildPreviewObject(previewParams, state, {
      creatorProfile,
      language: ctx.lang
    });
    for (const [key, { valueKey, htmlKey }] of Object.entries(FORMATTED_PARAM_FIELDS)) {
      const pair = state.formattedParams[key];
      if (pair && pair.text === previewObj[valueKey]) previewObj[htmlKey] = pair.html;
      else if (params[key] === undefined && state.ride?.[htmlKey]) previewObj[htmlKey] = state.ride[htmlKey];
    }
    const footer = state.messageCount >= MAX_DIALOG_MESSAGES
      ? this.translate(ctx, 'commands.airide.dialogLimitReached')
      : '';
    const preview = this.messageFormatter.formatRidePreview(previewObj, ctx.lang, footer);

    const keyboard = new InlineKeyboard()
      .text(this.translate(ctx, 'buttons.cancel'),             `airide:cancel:${stateKey}`)
      .text(this.translate(ctx, 'commands.airide.confirmButton'), `airide:confirm:${stateKey}`);

    const shown = await this._queuePreview(ctx, stateKey, state, isCurrent, toOutgoingMessage(preview), keyboard);
    if (shown && isCurrent()) state.previewPending = false;
  }

  async _queuePreview(ctx, stateKey, state, isCurrent, payload, keyboard) {
    const pending = Promise.resolve(state.previewWrite).then(async () => {
      if (!isCurrent()) return false;
      try {
        await this._updateOrSendPreview(ctx, state, payload, keyboard);
        return true;
      } catch (error) {
        console.error('Error showing AI ride preview:', error);
        return false;
      }
    });
    state.previewWrite = pending;
    const shown = await pending;
    if (!shown && isCurrent()) {
      const cancel = new InlineKeyboard().text(this.translate(ctx, 'buttons.cancel'), `airide:cancel:${stateKey}`);
      const message = await ctx.reply(this.translate(ctx, 'commands.airide.previewFailed'), { reply_markup: cancel });
      if (isCurrent()) state.botMessageIds.push(message.message_id);
    }
    return shown;
  }

  /**
   * Edit the existing preview in-place, or send a new one if not yet created.
   * Mirrors the pattern used by RideWizard.updatePreviewMessage().
   */
  async _updateOrSendPreview(ctx, state, payload, keyboard) {
    const rich = typeof payload !== 'string';
    const opts = { reply_markup: keyboard, ...(rich ? {} : { parse_mode: 'HTML' }) };
    const send = () => rich ? ctx.replyWithRichMessage(payload, opts) : ctx.reply(payload, opts);

    if (!state.previewMessageId) {
      const msg = await send();
      state.previewMessageId = msg.message_id;
      state.botMessageIds.push(msg.message_id);
      return;
    }

    try {
      await ctx.api.editMessageText(ctx.chat.id, state.previewMessageId, payload, opts);
    } catch (err) {
      if (err.description?.includes('message is not modified') ||
          err.message?.includes('message is not modified')) {
        return;
      }
      // On any other edit error, re-send and update the tracked ID
      const msg = await send();
      const previousId = state.previewMessageId;
      state.botMessageIds.push(msg.message_id);
      try {
        await ctx.api.deleteMessage(ctx.chat.id, previousId);
        state.botMessageIds = state.botMessageIds.filter(id => id !== previousId);
      } catch { /* Retry cleanup when the dialog ends. */ }
      state.previewMessageId = msg.message_id;
    }
  }

  /**
   * Delete all bot messages in the dialog (in reverse order).
   */
  async _cleanupDialog(ctx, state) {
    await state.previewWrite;
    for (const msgId of [...state.botMessageIds].reverse()) {
      try {
        await ctx.api.deleteMessage(ctx.chat.id, msgId);
      } catch { /* ignore individual failures */ }
    }
  }

  /**
   * Returns a copy of params enriched with distance/duration fetched from the route URL.
   * Results are cached in state.routeInfoCache keyed by URL to avoid re-fetching on
   * every dialog message. Does not mutate params or state.lastParams.
   * @param {Object} params - AI-extracted params
   * @param {Object} state - handler state (holds routeInfoCache)
   */
  async _enrichWithRouteInfo(params, state) {
    const routeInputs = params.routes ?? (params.route ? [params.route] : null);
    if (!routeInputs || routeInputs.length === 0) return params;
    if (routeInputs.length === 1 && routeInputs[0] === '-') return params;

    const parsedRoutes = parseRouteEntries(routeInputs);
    if (parsedRoutes.error) return params;

    let info = null;
    for (const route of parsedRoutes.routes) {
      if (!(route.url in state.routeInfoCache)) {
        try {
          state.routeInfoCache[route.url] = await RouteParser.processRouteInfo(route.url);
        } catch {
          state.routeInfoCache[route.url] = null;
        }
      }

      if (!info) {
        const cachedInfo = state.routeInfoCache[route.url];
        if (cachedInfo && !cachedInfo.error && (cachedInfo.distance || cachedInfo.duration)) {
          info = cachedInfo;
        }
      }
    }

    if (!info) return params;

    const enriched = { ...params };
    if (info.distance && !params.dist) {
      enriched.dist = String(info.distance);
    }
    if (info.duration && !params.duration) {
      // parseDuration (used in _buildPreviewObject) accepts e.g. "90m"
      enriched.duration = `${info.duration}m`;
    }
    return enriched;
  }

  /**
   * Build a ride-like preview object from raw AI params for formatRidePreview().
   * In update mode, existing ride fields are used as fallback so the preview
   * reflects the full final state (existing + changes).
   * @param {Object} params - AI-extracted params
   * @param {Object|null} state - handler state (used to access existing ride in update mode)
   * @param {{creatorProfile?: UserProfile|null, language?: string}} options
   */
  _buildPreviewObject(params, state = null, options = {}) {
    const existingRide = state?.mode === 'update' ? state.ride : null;
    const routeInputs = params.routes ?? (params.route ? [params.route] : null);
    const clearsRoutes = Array.isArray(routeInputs) && routeInputs.length === 1 && routeInputs[0] === '-';
    const parsedPreviewRoutes = routeInputs && !clearsRoutes
      ? parseRouteEntries(routeInputs).routes
      : null;

    const preview = {
      title:        params.title     || existingRide?.title       || null,
      date:         null,
      category:     normalizeCategory(params.category ?? existingRide?.category),
      organizer:    this._resolvePreviewOrganizer(params, state, options),
      meetingPoint: existingRide?.meetingPoint || null,
      meetingPoints: existingRide?.meetingPoints,
      routes:       clearsRoutes ? [] : (routeInputs ? (parsedPreviewRoutes || null) : getRideRoutes(existingRide)),
      distance:     params.dist      ? parseFloat(params.dist)
                                     : (existingRide?.distance   ?? null),
      duration:     null, // parsed below
      speedMin:     null,
      speedMax:     null,
      cruisingSpeedMin: null,
      cruisingSpeedMax: null,
      chat: null,
      additionalInfo: null
    };

    if (params.meet !== undefined) {
      const parsed = parseMeetingPoints(state?.mode === 'update' && params.meet === '-' ? '' : params.meet);
      preview.meetingPoint = meetingPointsToInput(parsed.points || []);
      preview.meetingPoints = parsed.points || [];
    }

    // date: AI param takes priority, else fall back to existing ride date
    if (params.when) {
      try {
        const result = parseDateTimeInput(params.when, { language: options.language });
        preview.date = result?.date ?? null;
      } catch { /* show no date if parsing fails */ }
    } else if (existingRide?.date) {
      preview.date = existingRide.date;
    }

    // duration: parse string into minutes (same as FieldProcessor does on save)
    if (params.duration) {
      const durationResult = parseDuration(params.duration);
      preview.duration = durationResult.duration ?? null;
    } else if (existingRide?.duration != null) {
      preview.duration = existingRide.duration; // already in minutes
    }

    for (const prefix of ['speed', 'cruisingSpeed']) {
      if (params[prefix] !== undefined) {
        const parsed = parseSpeedField(params[prefix], prefix, state?.mode === 'update');
        if (parsed.data) Object.assign(preview, parsed.data);
      } else if (existingRide) {
        for (const suffix of ['Min', 'Max', 'Groups']) {
          preview[`${prefix}${suffix}`] = existingRide[`${prefix}${suffix}`];
        }
      }
    }

    preview.chat = params.chat === '-' ? null : (params.chat || existingRide?.chat || null);

    preview.additionalInfo = existingRide && params.info === '-'
      ? null
      : (params.info ?? existingRide?.additionalInfo ?? null);

    return preview;
  }

  /**
   * Resolve organizer for preview using the same creator fallback as ride creation.
   * @param {Object} params
   * @param {Object|null} state
   * @param {{creatorProfile?: UserProfile|null, language?: string}} options
   * @returns {string|null}
   */
  _resolvePreviewOrganizer(params, state = null, options = {}) {
    const existingRide = state?.mode === 'update' ? state.ride : null;
    if (existingRide) {
      return params.organizer === '-' ? null : (params.organizer ?? existingRide.organizer ?? null);
    }

    return this.rideService.resolveCreateOrganizer(
      params.organizer,
      options.creatorProfile || null,
      { language: options.language }
    ) || null;
  }

  async _executeRideOperation(ctx, stateKey, state) {
    const options = { language: ctx.lang };
    if (Object.keys(state.formattedParams || {}).length) options.formattedParams = state.formattedParams;
    const creatorProfile = UserProfile.fromTelegramUser(ctx.from);
    let result;

    if (state.mode === 'create') {
      result = await this.rideService.createRideFromParams(
        state.lastParams,
        ctx.chat.id,
        creatorProfile,
        options
      );
    } else {
      result = await this.rideService.updateRideFromParams(
        state.rideId,
        state.lastParams,
        ctx.from.id,
        options
      );
    }

    this.states.delete(stateKey);
    await this._cleanupDialog(ctx, state);

    if (result.error) {
      await ctx.answerCallbackQuery();
      await ctx.reply(result.error);
      return;
    }

    await ctx.answerCallbackQuery();

    if (state.mode === 'create') {
      await this.rideMessagesService.createRideMessage(result.ride, ctx);
    } else {
      const updateResult = await this.updateRideMessage(result.ride, ctx);
      if (updateResult.success) {
        const msg = this.formatUpdateResultMessage(
          ctx,
          updateResult,
          this.translate(ctx, 'commands.common.actions.updated')
        );
        await ctx.reply(msg);
      } else {
        await ctx.reply(this.translate(ctx, 'commands.update.messageUpdateError'));
      }
    }
  }
}
