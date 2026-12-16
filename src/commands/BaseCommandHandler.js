/**
 * Base class for command handlers
 */
import { RideParamsHelper } from '../utils/RideParamsHelper.js';
import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { escapeHtml } from '../utils/html-escape.js';

export class BaseCommandHandler {
  /**
   * @param {import('../services/RideService.js').RideService} rideService
   * @param {import('../formatters/MessageFormatter.js').MessageFormatter} messageFormatter
   * @param {import('../services/RideMessagesService.js').RideMessagesService} rideMessagesService
   */
  constructor(rideService, messageFormatter, rideMessagesService) {
    this.rideService = rideService;
    this.messageFormatter = messageFormatter;
    this.rideMessagesService = rideMessagesService;
  }

  /**
   * Handle a command
   * @param {import('grammy').Context} ctx - Grammy context
   */
  async handle(ctx) {
    throw new Error('Method not implemented');
  }

  /**
   * Handle a persistent main-menu action using the regular command flow.
   * Override when the reply-keyboard text cannot be processed as a command.
   * @param {import('grammy').Context} ctx - Grammy context
   * @returns {Promise<void>}
   */
  async handleMainMenu(ctx) {
    await this.handle(ctx);
  }

  /**
   * Handle an expanded inline-menu action.
   * @param {import('grammy').Context} ctx - Grammy context
   * @returns {Promise<void>}
   */
  async handleInlineMenu(ctx) {
    await ctx.answerCallbackQuery();
    await this.handleMainMenu(ctx);
  }

  translate(ctx, key, params = {}) {
    if (ctx?.t) {
      return ctx.t(key, params);
    }
    const language = ctx?.lang || config.i18n.defaultLanguage;
    return t(language, key, params, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });
  }

  /**
   * Validate if user is the creator of a ride
   * @param {Object} ride - Ride object
   * @param {number} userId - User ID
   * @returns {boolean} - True if user is creator
   */
  isRideCreator(ride, userId) {
    return ride.createdBy === userId;
  }

  /**
   * Load a ride by ID.
   *
   * @param {import('grammy').Context} ctx - Grammy context used for localization
   * @param {string} rideId - Normalized ride ID
   * @returns {Promise<{ride: Object|null, error: string|null}>}
   */
  async getRideById(ctx, rideId) {
    try {
      const ride = await this.rideService.getRide(rideId);
      if (!ride) {
        return { ride: null, error: this.translate(ctx, 'commands.common.rideNotFoundById', { id: rideId }) };
      }

      return { ride, error: null };
    } catch (error) {
      console.error('Error extracting ride by ID:', error);
      return { ride: null, error: this.translate(ctx, 'commands.common.errorAccessingRideData') };
    }
  }

  /**
   * Extract and load a ride for the selected Telegram entry-point mode.
   *
   * @param {import('grammy').Context} ctx - Grammy context used for localization
   * @param {'message'|'callback'} [mode='message'] - Telegram entry-point mode
   * @param {number} [callbackMatchIndex=1] - Index of the regex capture group containing the ride ID
   * @returns {Promise<{ride: Object|null, error: string|null}>}
   */
  async extractRide(ctx, mode = 'message', callbackMatchIndex = 1) {
    let rideId;
    let error;

    if (mode === 'callback') {
      rideId = ctx?.match?.[callbackMatchIndex] || null;
      error = rideId ? null : this.translate(ctx, 'commands.common.errorAccessingRideData');
    } else {
      const extractOptions = ctx.lang ? { language: ctx.lang } : undefined;
      const result = extractOptions
        ? this.rideMessagesService.extractRideId(ctx.message, extractOptions)
        : this.rideMessagesService.extractRideId(ctx.message);
      rideId = result.rideId;
      error = result.error;
    }

    if (error) {
      return { ride: null, error };
    }

    return this.getRideById(ctx, rideId);
  }

  /**
   * Extract and load a ride with creator ownership enforcement.
   *
   * @param {import('grammy').Context} ctx - Grammy context used for localization
   * @param {string} errorMessageKey - Localization key for the ownership error
   * @param {'message'|'callback'} [mode='message'] - Telegram entry-point mode
   * @param {number} [callbackMatchIndex=1] - Index of the regex capture group containing the ride ID
   * @returns {Promise<{ride: Object|null, error: string|null}>}
   */
  async extractRideWithCreatorCheck(ctx, errorMessageKey, mode = 'message', callbackMatchIndex = 1) {
    const { ride, error } = await this.extractRide(ctx, mode, callbackMatchIndex);
    if (error) {
      return { ride: null, error };
    }

    if (!this.isRideCreator(ride, ctx.from.id)) {
      return { ride: null, error: this.translate(ctx, errorMessageKey) };
    }

    return { ride, error: null };
  }

  /**
   * Send a user-facing result using the transport of the current entry point.
   *
   * @param {import('grammy').Context} ctx - Grammy context
   * @param {'message'|'callback'} mode - Telegram entry-point mode
   * @param {string} message - User-facing message text
   * @returns {Promise<void>}
   */
  async replyOrAnswerCallback(ctx, mode, message) {
    if (mode === 'callback') {
      await ctx.answerCallbackQuery(message);
      return;
    }

    await this.replyWithCodeExamples(ctx, message);
  }

  /**
   * Render inline command examples while treating all other content as plain text.
   * @param {import('grammy').Context} ctx
   * @param {string} message - Localized text with optional code tags.
   * @returns {Promise<Object>}
   */
  async replyWithCodeExamples(ctx, message) {
    if (!message.includes('<code>')) return ctx.reply(message);
    const html = message.split(/(<code>[\s\S]*?<\/code>)/g).map(part => {
      if (part.startsWith('<code>') && part.endsWith('</code>')) {
        return `<code>${escapeHtml(part.slice(6, -7))}</code>`;
      }
      return escapeHtml(part);
    }).join('');
    return ctx.reply(html, { parse_mode: 'HTML' });
  }

  
  /**
   * Update the ride message
   * @param {Object} ride - Ride object
   * @param {import('grammy').Context} ctx - Grammy context
   * @returns {Promise<{success: boolean, updatedCount: number, removedCount: number, error: string|null}>}
   */
  async updateRideMessage(ride, ctx) {
    // Use the centralized method in RideMessagesService
    const result = await this.rideMessagesService.updateRideMessages(ride, ctx);
    
    if (!result.success) {
      console.error('Error updating ride messages:', result.error);
    } else if (result.removedCount > 0) {
      console.info(`Removed ${result.removedCount} unavailable messages from tracking for ride ${ride.id}`);
    }
    
    return result;
  }

  /**
   * Parse ride parameters from text and handle any unknown parameters
   * @param {import('grammy').Context} ctx - Grammy context
   * @param {string|Object} messageOrText - Telegram message or legacy plain text
   * @returns {Promise<{params: Object, formattedParams: Object, hasUnknownParams: boolean}>} - Parsed parameters and formatting
   */
  async parseRideParams(ctx, messageOrText) {
    const message = typeof messageOrText === 'string'
      ? { ...ctx.message, text: messageOrText }
      : messageOrText;
    const { params, formattedParams, unknownParams, error } = RideParamsHelper.parseFormattedRideParams(message);

    if (error) {
      await ctx.reply(this.translate(ctx, `commands.common.${error.key}`, { parameter: error.parameter }));
      return { params, formattedParams, hasUnknownParams: true };
    }
    
    if (unknownParams.length > 0) {
      const validParams = RideParamsHelper.getValidParams(ctx.lang);
      const validParamsList = Object.entries(validParams)
        .map(([key, desc]) => `${key}: ${desc}`)
        .join('\n');
      
      await ctx.reply(
        `${this.translate(ctx, 'commands.common.unknownParameters', { params: unknownParams.join(', ') })}\n\n` +
        `${this.translate(ctx, 'commands.common.validParameters')}\n` +
        validParamsList
      );
      return { params, formattedParams, hasUnknownParams: true };
    }
    return { params, formattedParams, hasUnknownParams: false };
  }

  /**
   * Build framework-independent service options for parsed ride parameters.
   * @param {import('grammy').Context} ctx - Telegram context
   * @param {Object} formattedParams - Optional formatted parameter DTOs
   * @returns {Object} Service options
   */
  buildRideParamsOptions(ctx, formattedParams = {}) {
    const options = {};
    if (Object.keys(formattedParams).length > 0) options.formattedParams = formattedParams;
    if (ctx.lang) options.language = ctx.lang;
    return options;
  }

  /**
   * Format update result message
   * @param {Object} result - Update result from updateRideMessages
   * @param {string} successAction - Action performed (e.g., "cancelled", "resumed", "updated")
   * @returns {string} - Formatted message
   */
  formatUpdateResultMessage(ctx, result, successAction) {
    let reply = '';
    if (result.updatedCount > 0) {
      reply = this.translate(ctx, 'commands.common.rideActionUpdatedMessages', {
        action: successAction,
        count: result.updatedCount
      });
    } else {
      reply = this.translate(ctx, 'commands.common.rideActionNoMessagesUpdated', {
        action: successAction
      });
    }
    if (result.removedCount > 0) {
      reply += ` ${this.translate(ctx, 'commands.common.removedUnavailableMessages', {
        count: result.removedCount
      })}`;
    }
    return reply;
  }
}
