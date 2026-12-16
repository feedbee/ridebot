import { toOutgoingMessage } from '../telegram/RichMessage.js';
import { RideParamsHelper } from '../utils/RideParamsHelper.js';
import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { CATEGORY_CODES } from '../utils/category-utils.js';

const RIDE_TEASER_BASE_URL = 'https://static.ridebot.valera.ws/ridebot';
const DEFAULT_RIDE_TEASER = 'ride-announcement-teaser.jpg';
const RIDE_TEASER_BY_CATEGORY = Object.freeze({
  [CATEGORY_CODES.ROAD]: 'ride-announcement-teaser-road-color.jpg',
  [CATEGORY_CODES.GRAVEL]: 'ride-announcement-teaser-gravel.jpg',
  [CATEGORY_CODES.MTB]: 'ride-announcement-teaser-downhill-color.jpg',
  [CATEGORY_CODES.MTB_XC]: 'ride-announcement-teaser-mtb-xc-color.jpg',
  [CATEGORY_CODES.E_BIKE]: 'ride-announcement-teaser-ebike-color.jpg',
  [CATEGORY_CODES.VIRTUAL]: 'ride-announcement-teaser-indoor-color.jpg'
});

/**
 * Service class for handling ride message operations
 */
export class RideMessagesService {
  /**
   * @param {import('../services/RideService.js').RideService} rideService
   * @param {import('../formatters/MessageFormatter.js').MessageFormatter} messageFormatter
   */
  constructor(rideService, messageFormatter) {
    this.rideService = rideService;
    this.messageFormatter = messageFormatter;
    /** @type {Map<string, Promise<Object>>} */
    this.rideUpdates = new Map();
  }

  translate(language, key, params = {}) {
    return t(language || config.i18n.defaultLanguage, key, params, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });
  }

  /**
   * Find the ride marker in the structured content returned for a Rich Message.
   * Telegram may omit the announcement keyboard, for example after cancellation.
   * @param {unknown} richMessage - Telegram Rich Message payload
   * @returns {string|null} - Ride ID, if present
   */
  extractRideIdFromRichMessage(richMessage) {
    const textParts = [];
    const collectText = value => {
      if (typeof value === 'string') {
        textParts.push(value);
      } else if (Array.isArray(value)) {
        value.forEach(collectText);
      } else if (value && typeof value === 'object') {
        Object.values(value).forEach(collectText);
      }
    };

    collectText(richMessage);
    return textParts.join('\n').match(/🎫\s*#Ride\s*#(\w+)/i)?.[1] || null;
  }

  /**
   * Add the hosted teaser image to a ride Rich Message.
   * @param {string} html - Formatted ride announcement
   * @param {string} [category] - Canonical ride category
   * @returns {Object} - InputRichMessage payload
   */
  buildRideRichMessage(html, category) {
    const teaserFilename = RIDE_TEASER_BY_CATEGORY[category] || DEFAULT_RIDE_TEASER;
    return toOutgoingMessage(
      `<img src="${RIDE_TEASER_BASE_URL}/${teaserFilename}"/>\n${html}`
    );
  }

  /**
   * Extract ride ID from message text or reply
   * @param {Object} message - Message object
   * @param {{language?: string}} options - Localization options
   * @returns {Object} - Ride ID or error
   */
  extractRideId(message, options = {}) {
    const language = options.language;
    // First check if ID is provided right after the command on the same line
    // Extract just the first line to ensure we don't match across newlines
    const firstLine = message.text.split('\n')[0];
    // Updated regex to match IDs with optional leading # symbol
    const commandMatch = firstLine.match(/^\/(\w+)(@\w+)?(\s+#?(\w+))?/i);
    const commandName = commandMatch && commandMatch[1] ? commandMatch[1] : 'command';
    if (commandMatch && commandMatch[4]) {
      return { rideId: commandMatch[4], error: null };
    }
    
    // Then check if ID is provided in parameters
    const { params: parsedParams, error } = RideParamsHelper.parseFormattedRideParams(message);
    if (error) {
      return { rideId: null, error: this.translate(language, `commands.common.${error.key}`, { parameter: error.parameter }) };
    }
    if (parsedParams && parsedParams.id) {
      // Remove any leading # from the ID parameter
      const cleanId = parsedParams.id.replace(/^#/, '');
      return { rideId: cleanId, error: null };
    }
    
    // Then check replied message
    if (message.reply_to_message) {
      const callbackData = message.reply_to_message.reply_markup?.inline_keyboard
        ?.flat()
        .map(button => button.callback_data)
        .find(data => /^(?:join|thinking|apply|skip|rideowner:\w+):\w+$/.test(data || ''));
      const callbackRideId = callbackData?.match(/:([A-Za-z0-9_]+)$/)?.[1];
      if (callbackRideId) {
        return { rideId: callbackRideId, error: null };
      }

      const richMessageRideId = this.extractRideIdFromRichMessage(
        message.reply_to_message.rich_message
      );
      if (richMessageRideId) {
        return { rideId: richMessageRideId, error: null };
      }

      const originalMessage = message.reply_to_message.text || '';
      const rideIdMatch = originalMessage.match(/🎫\s*#Ride\s*#(\w+)/i);
      
      if (!rideIdMatch) {
        return { 
          rideId: null, 
          error: this.translate(language, 'services.rideMessages.couldNotFindRideIdInMessage')
        };
      }
      // No need to strip # here as the regex already handles it
      return { rideId: rideIdMatch[1], error: null };
    }
    
    return { 
      rideId: null, 
      error: this.translate(language, 'services.rideMessages.provideRideIdAfterCommand', { commandName })
    };
  }

  /**
   * Delete selected announcements and remove deleted or already missing entries from tracking.
   * @param {Object} ride
   * @param {Object} api - Telegram API client
   * @param {Array<Object>} targets
   * @returns {Promise<{deletedCount: number, unavailableCount: number, failedCount: number}>}
   */
  async unshareRideMessages(ride, api, targets) {
    let deletedCount = 0;
    let unavailableCount = 0;
    const removed = [];

    for (const message of targets) {
      try {
        await api.deleteMessage(message.chatId, message.messageId);
        deletedCount++;
        removed.push(message);
      } catch (error) {
        if (error.description?.includes('message to delete not found')) {
          unavailableCount++;
          removed.push(message);
        } else {
          console.error(`Error unsharing ride message in chat ${message.chatId}:`, error);
        }
      }
    }

    if (removed.length > 0) {
      await this.rideService.removeRideMessages(ride.id, removed.map(message => ({
        chatId: message.chatId,
        messageId: message.messageId
      })));
    }

    return {
      deletedCount,
      unavailableCount,
      failedCount: targets.length - removed.length
    };
  }

  /**
   * Create and store a ride message in a chat
   * @param {Object} ride - Ride object
   * @param {import('grammy').Context} ctx - Grammy context
   * @param {number} messageThreadId - Message thread ID
   * @returns {Promise<Object>} - Object containing the sent message and updated ride
   */
  async createRideMessage(ride, ctx, messageThreadId) {
    try {
      // Message thread id
      const threadId = messageThreadId || ctx.message?.message_thread_id;
      const language = ctx?.lang || config.i18n.defaultLanguage;

      // Check if this message is for the ride creator in a private chat
      const isForCreator = ctx.chat?.type === 'private' && ctx.from?.id === ride.createdBy;

      // Get participants from the ride object and format the message
      const participation = ride.participation || { joined: [], thinking: [], skipped: [] };
      const { message, keyboard } = this.messageFormatter.formatRideWithKeyboard(
        ride,
        participation,
        { isForCreator, lang: language, botUsername: ctx.me?.username }
      );
      
      // Prepare reply options
      const replyOptions = {
        reply_markup: keyboard
      };
      
      // If the message is in a topic, include the message_thread_id
      if (threadId) {
        replyOptions.message_thread_id = threadId;
      }
      
      // Send the message
      const sentMessage = await ctx.replyWithRichMessage(
        this.buildRideRichMessage(message, ride.category),
        replyOptions
      );

      // Prepare the message data for storage
      const messageData = {
        chatId: ctx.chat.id,
        messageId: sentMessage.message_id,
        language,
        isForCreator
      };

      if (!isForCreator && ctx.chat?.type && ctx.chat.type !== 'private') {
        messageData.chatTitle = ctx.chat.title;
        messageData.chatUsername = ctx.chat.username;
        messageData.publishedBy = ctx.from?.id;
        messageData.publishedAt = new Date();
      }
      
      // Include message thread ID if present
      if (threadId) {
        messageData.messageThreadId = threadId;
      }

      // Update the ride with the message info in the messages array
      const updatedRide = await this.rideService.addRideMessage(ride.id, messageData);

      return {
        sentMessage,
        updatedRide
      };
    } catch (error) {
      console.error('Error creating ride message:', error);
      throw error;
    }
  }

  /**
   * Create and track a ride announcement in an explicit chat/topic destination.
   * @param {Object} ride
   * @param {import('grammy').Context} ctx
   * @param {Object} destination
   * @param {number} destination.chatId
   * @param {number} [destination.messageThreadId]
   * @param {string} [destination.chatTitle]
   * @param {string} [destination.chatUsername]
   * @param {number} destination.publishedBy - Publisher validated by the caller
   * @returns {Promise<{sentMessage: Object, updatedRide: Object}>}
   */
  async createRideMessageInTarget(ride, ctx, destination) {
    const language = ctx?.lang || config.i18n.defaultLanguage;
    const participation = ride.participation || { joined: [], thinking: [], skipped: [] };
    const { message, keyboard } = this.messageFormatter.formatRideWithKeyboard(
      ride,
      participation,
      { isForCreator: false, lang: language, botUsername: ctx.me?.username }
    );
    const options = { reply_markup: keyboard };
    if (destination.messageThreadId) {
      options.message_thread_id = destination.messageThreadId;
    }

    const sentMessage = await ctx.api.sendRichMessage(
      destination.chatId,
      this.buildRideRichMessage(message, ride.category),
      options
    );
    const messageData = {
      chatId: destination.chatId,
      messageId: sentMessage.message_id,
      language,
      isForCreator: false,
      chatTitle: destination.chatTitle,
      chatUsername: destination.chatUsername,
      publishedBy: destination.publishedBy,
      publishedAt: new Date()
    };
    if (destination.messageThreadId) {
      messageData.messageThreadId = destination.messageThreadId;
    }

    const updatedRide = await this.rideService.addRideMessage(ride.id, messageData);
    return { sentMessage, updatedRide };
  }

  /**
   * Delete the oldest tracked messages needed to make room in one chat/topic scope.
   * @param {Object} ride - Ride object
   * @param {import('grammy').Context} ctx - Grammy context
   * @param {number} chatId - Target chat ID
   * @param {number|null} messageThreadId - Target topic ID, or null for the main chat
   * @param {number} limit - Maximum tracked messages in the scope after publication
   * @returns {Promise<{success: boolean, cleanupNeeded: boolean, removedCount: number, updatedRide: Object, error?: unknown}>}
   */
  async cleanupRideMessagesForScope(ride, ctx, chatId, messageThreadId, limit) {
    const normalizedThreadId = messageThreadId ?? null;
    const scopedMessages = (ride.messages || []).filter(message =>
      message.chatId === chatId && (message.messageThreadId ?? null) === normalizedThreadId
    );
    const removalCount = Math.max(0, scopedMessages.length - limit + 1);

    if (removalCount === 0) {
      return { success: true, cleanupNeeded: false, removedCount: 0, updatedRide: ride };
    }

    let updatedRide = ride;
    let removedCount = 0;

    for (const message of scopedMessages.slice(0, removalCount)) {
      try {
        await ctx.api.deleteMessage(message.chatId, message.messageId);
      } catch (error) {
        if (!error.description?.includes('message to delete not found')) {
          return { success: false, cleanupNeeded: true, removedCount, updatedRide, error };
        }
      }

      updatedRide = await this.rideService.removeRideMessages(ride.id, [message]);
      removedCount++;
    }

    return { success: true, cleanupNeeded: true, removedCount, updatedRide };
  }

  /**
   * Update all messages for a ride across all chats
   * @param {Object} ride - Ride object
   * @param {import('grammy').Context} ctx - Grammy context
   * @returns {Promise<{success: boolean, updatedCount: number, removedCount: number, failedCount?: number, error?: string}>} - Transient failures retain tracking and report unsuccessful propagation.
   */
  async updateRideMessages(ride, ctx) {
    const previous = this.rideUpdates.get(ride.id) || Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      // Mutations and their Telegram side effects can finish out of order.
      // Read inside the queue so every caller renders the latest persisted ride.
      const currentRide = await this.rideService.getRide(ride.id);
      if (!currentRide) return { success: true, updatedCount: 0, removedCount: 0 };
      return this.performRideMessageUpdate(currentRide, ctx);
    });
    this.rideUpdates.set(ride.id, pending);
    try {
      return await pending;
    } catch (error) {
      console.error('Error loading ride for announcement update:', error);
      return { success: false, updatedCount: 0, removedCount: 0, error: error.message };
    } finally {
      if (this.rideUpdates.get(ride.id) === pending) this.rideUpdates.delete(ride.id);
    }
  }

  /** Render and propagate a current ride while its announcement queue is held.
   * @param {Object} ride - Fresh persisted snapshot
   * @param {import('grammy').Context} ctx
   * @returns {Promise<Object>} - Propagation outcome
   */
  async performRideMessageUpdate(ride, ctx) {
    // If no messages to update, return early
    if (!ride.messages || ride.messages.length === 0) {
      return { success: true, updatedCount: 0, removedCount: 0 };
    }

    let updatedCount = 0;
    let removedCount = 0;
    let failedCount = 0;
    let lastError;
    try {
      const participation = ride.participation || { joined: [], thinking: [], skipped: [] };
      const messagesToRemove = [];
      
      // Update all messages for this ride
      for (const messageInfo of ride.messages) {
        const language = messageInfo.language || ctx?.lang || config.i18n.defaultLanguage;
        const isForCreator = messageInfo.isForCreator ?? (messageInfo.chatId === ride.createdBy);
        const { message, keyboard } = this.messageFormatter.formatRideWithKeyboard(
          ride,
          participation,
          { isForCreator, lang: language, botUsername: ctx.me?.username }
        );

        try {
          // Prepare options for editing the message
          const editOptions = {
            reply_markup: keyboard
          };
          
          // Include message_thread_id if it exists in the message info
          if (messageInfo.messageThreadId) {
            editOptions.message_thread_id = messageInfo.messageThreadId;
          }
          
          const richMessage = this.buildRideRichMessage(message, ride.category);
          await ctx.api.editMessageText(
            messageInfo.chatId,
            messageInfo.messageId,
            richMessage,
            editOptions
          );
          updatedCount++;
        } catch (messageError) {
          // Silently ignore when content hasn't changed — not a real error
          if (messageError.description?.includes('message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message')) {
            continue;
          }

          console.warn(`Error updating message in chat ${messageInfo.chatId}:`, messageError);

          // Check if the message is no longer available (deleted or bot kicked)
          if (messageError.description && (
              messageError.description.includes('message to edit not found') ||
              messageError.description.includes('bot was blocked by the user') ||
              messageError.description.includes('chat not found') ||
              messageError.description.includes('user is deactivated')
          )) {
            // Mark this message for removal from the tracking array
            messagesToRemove.push(messageInfo);
            removedCount++;
          } else {
            failedCount++;
            lastError = messageError.description || messageError.message || 'Unknown error';
          }
        }
      }
      
      // Remove messages that couldn't be updated from the tracking array
      if (messagesToRemove.length > 0) {
        await this.rideService.removeRideMessages(ride.id, messagesToRemove);
      }
      
      return { 
        success: failedCount === 0,
        updatedCount, 
        removedCount,
        ...(failedCount > 0 ? { failedCount, error: lastError } : {})
      };
    } catch (error) {
      console.error('Error updating ride messages:', error);
      return { 
        success: false, 
        updatedCount,
        removedCount,
        error: error.message || 'Unknown error' 
      };
    }
  }
} 
