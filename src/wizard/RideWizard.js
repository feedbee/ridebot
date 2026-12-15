import { toOutgoingMessage } from '../telegram/RichMessage.js';
import { MAX_RICH_MESSAGE_LENGTH, truncateRichHtml } from '../telegram/rich-message-length.js';
import { normalizeMeetingFields } from '../utils/start-points.js';
import { richListMessage } from '../utils/rich-lists.js';
import { InlineKeyboard } from 'grammy';
import { config } from '../config.js';
import { DEFAULT_CATEGORY, VALID_CATEGORIES, getCategoryLabel } from '../utils/category-utils.js';
import { escapeHtml } from '../utils/html-escape.js';
import { DateParser } from '../utils/date-parser.js';
import { getFieldConfig, FieldType, buildRideDataFromWizard } from './wizardFieldConfig.js';
import { t } from '../i18n/index.js';
import { UserProfile } from '../models/UserProfile.js';
import { TelegramRichText } from '../utils/telegram-rich-text.js';
import { formattedField, formatMeetingInput } from '../utils/ride-formatted-fields.js';
import { RIDE_ARCHIVE_AFTER_HOURS, isRideArchived } from '../services/ride-lifecycle.js';

export class RideWizard {
  /**
   * @param {import('../storage/interface.js').StorageInterface} storage
   * @param {import('../services/RideService.js').RideService} rideService
   * @param {import('../formatters/MessageFormatter.js').MessageFormatter} messageFormatter
   * @param {import('../services/RideMessagesService.js').RideMessagesService} rideMessagesService
   */
  constructor(storage, rideService, messageFormatter, rideMessagesService) {
    this.storage = storage;
    this.rideService = rideService;
    this.messageFormatter = messageFormatter;
    this.rideMessagesService = rideMessagesService;
    this.wizardStates = new Map();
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
   * Generate a unique key for wizard state based on user ID and chat ID
   * @param {number} userId - Telegram user ID
   * @param {number} chatId - Telegram chat ID
   * @returns {string} Composite key for wizard state
   */
  getWizardStateKey(userId, chatId) {
    return `${userId}:${chatId}`;
  }

  /**
   * Send wizard status using the transport selected for the flow origin.
   * Command-origin flows use chat replies; callback-origin flows use popup statuses.
   */
  async sendStatus(ctx, responseMode, message, acknowledgeCallback = false) {
    if (responseMode === 'callback') {
      await ctx.answerCallbackQuery(message);
      return;
    }

    await ctx.reply(message);

    if (acknowledgeCallback) {
      await ctx.answerCallbackQuery();
    }
  }

  async startWizard(ctx, prefillData = null, responseMode = 'message') {
    // Check if there's already an active wizard in this chat
    const stateKey = this.getWizardStateKey(ctx.from.id, ctx.chat.id);
    if (this.wizardStates.has(stateKey)) {
      await this.sendStatus(
        ctx,
        responseMode,
        this.translate(ctx, 'wizard.messages.completeOrCancelCurrent')
      );
      return false;
    }

    // Wizards are only allowed in private chats
    if (ctx.chat.type !== 'private') {
      await this.sendStatus(
        ctx,
        responseMode,
        this.translate(
          ctx,
          responseMode === 'callback'
            ? 'wizard.messages.privateChatOnlyCallback'
            : 'wizard.messages.privateChatOnlyReply'
        )
      );
      return false;
    }

    // Initialize wizard state with prefilled data if provided
    const state = {
      step: 'title',
      data: {
        chatId: ctx.chat.id,
        currentUser: ctx.from.id,
        // Store message thread ID if present
        messageThreadId: ctx.message?.message_thread_id,
        ...(prefillData || {})  // Merge prefilled data if provided
      },
      isUpdate: prefillData?.isUpdate || false,  // Flag to indicate if this is an update
      originalRideId: prefillData?.originalRideId, // Store original ride ID for updates
      requiresReschedule: Boolean(prefillData?.isUpdate && isRideArchived({ date: prefillData.datetime })),
      responseMode,
      errorMessageIds: [], // Track error message IDs
      primaryMessageId: null, // Track the primary wizard message ID
      previewMessageId: null // Track the live preview message ID
    };
    this.wizardStates.set(stateKey, state);

    // Send live preview FIRST so it appears above the wizard question.
    // If prefill data was provided (update/duplicate), render real content immediately.
    await this.updatePreviewMessage(ctx, state);

    // Send initial wizard message and store its ID
    const message = await this.sendWizardStep(ctx);
    if (message) {
      state.primaryMessageId = message.message_id;
    }

    return true;
  }

  async handleWizardAction(ctx) {
    const [action, param] = ctx.match.slice(1);
    const stateKey = this.getWizardStateKey(ctx.from.id, ctx.chat.id);
    const state = this.wizardStates.get(stateKey);

    if (!state) {
      await ctx.answerCallbackQuery(this.translate(ctx, 'wizard.messages.sessionExpired'));
      return;
    }
    
    // Wizards are only allowed in private chats
    if (ctx.chat.type !== 'private') {
      await ctx.answerCallbackQuery(this.translate(ctx, 'wizard.messages.privateChatOnlyCallback'));
      this.wizardStates.delete(stateKey);
      return;
    }
    try {
      switch (action) {
        case 'category':
          if (VALID_CATEGORIES.includes(param)) {
            state.data.category = param;
            const categoryConfig = getFieldConfig('category', ctx.lang);
            state.step = categoryConfig.nextStep;
            await this.sendWizardStep(ctx, true);
          } else {
            await ctx.answerCallbackQuery(this.translate(ctx, 'wizard.messages.invalidCategory'));
            return;
          }
          break;

        case 'back':
          // Navigate to previous step using field configuration
          const currentFieldConfig = getFieldConfig(state.step, ctx.lang);
          if (currentFieldConfig && currentFieldConfig.previousStep) {
            state.step = currentFieldConfig.previousStep;
            await this.sendWizardStep(ctx, true);
          } else if (state.step === 'confirm') {
            // Special case: confirm step goes back to the last content field.
            state.step = 'info';
            await this.sendWizardStep(ctx, true);
          }
          break;

        case 'keep':
          if (state.step === 'date' && state.requiresReschedule) {
            await ctx.answerCallbackQuery(this.translate(ctx, 'wizard.messages.archivedDateRequired', {
              hours: RIDE_ARCHIVE_AFTER_HOURS
            }));
            return;
          }
          // Move to the next step using field configuration
          const keepFieldConfig = getFieldConfig(state.step, ctx.lang);
          if (keepFieldConfig && keepFieldConfig.nextStep) {
            state.step = keepFieldConfig.nextStep;
            await this.sendWizardStep(ctx, true);
          }
          break;

        case 'skip':
          // Clear the current field value and move to next step using configuration
          const skipFieldConfig = getFieldConfig(state.step, ctx.lang);
          if (skipFieldConfig) {
            // Clear the field value(s)
            this.clearFieldValue(state, skipFieldConfig);
            // Move to next step
            if (skipFieldConfig.nextStep) {
              state.step = skipFieldConfig.nextStep;
              await this.sendWizardStep(ctx, true);
            }
          }
          break;

        case 'cancel':
          // Delete error messages first
          for (const messageId of state.errorMessageIds.reverse()) {
            try {
              await ctx.api.deleteMessage(ctx.chat.id, messageId);
            } catch (error) {
              console.error('Error deleting error message:', error);
            }
          }
          // Delete preview message
          await this._deletePreviewMessage(ctx, state);
          await ctx.deleteMessage();
          this.wizardStates.delete(stateKey);
          const cancellationMessageKey = state.isUpdate
            ? 'wizard.messages.updateCancelled'
            : state.data.originalRideId
              ? 'wizard.messages.duplicationCancelled'
              : 'wizard.messages.creationCancelled';
          await this.sendStatus(
            ctx,
            state.responseMode,
            this.translate(ctx, cancellationMessageKey),
            true
          );
          return;

        case 'confirm':
          // Build ride data from wizard state using configuration helper
          const rideData = buildRideDataFromWizard(state.data, {
            currentUser: state.data.currentUser,
            originalRideId: state.data.originalRideId,
            isUpdate: state.isUpdate
          });
          
          // Apply default category if not set
          if (!rideData.category) {
            rideData.category = DEFAULT_CATEGORY;
          }

          if (state.isUpdate) {
            // Update existing ride
            const { ride: updatedRide, error } = await this.rideService.updateRideContent(
              state.data.originalRideId,
              rideData,
              ctx.from.id,
              { language: this.getContextLanguage(ctx) }
            );
            if (error) {
              await this.sendStatus(ctx, state.responseMode, error, true);
              return;
            }
            await this.updateRideMessage(updatedRide, ctx);
            // Delete preview message
            await this._deletePreviewMessage(ctx, state);
            await ctx.deleteMessage();
            this.wizardStates.delete(stateKey);
            await this.sendStatus(
              ctx,
              state.responseMode,
              this.translate(ctx, 'wizard.messages.updatedSuccessfully'),
              true
            );
          } else {
            // Create new ride
            const creatorProfile = UserProfile.fromTelegramUser(ctx.from);
            const { ride, error } = await this.rideService.createRideContent(
              rideData,
              creatorProfile,
              { language: this.getContextLanguage(ctx) }
            );
            if (error) {
              await this.sendStatus(ctx, state.responseMode, error, true);
              return;
            }

            // Delete preview message and the wizard message before creating the ride message
            await this._deletePreviewMessage(ctx, state);
            await ctx.deleteMessage();
            
            // Create the ride message
            await this.rideMessagesService.createRideMessage(ride, ctx, state.data.messageThreadId);

            this.wizardStates.delete(stateKey);
            await this.sendStatus(
              ctx,
              state.responseMode,
              state.data.originalRideId
                ? this.translate(ctx, 'wizard.messages.duplicatedSuccessfully')
                : this.translate(ctx, 'wizard.messages.createdSuccessfully'),
              true
            );
          }
          return;
      }

      await ctx.answerCallbackQuery();
    } catch (error) {
      console.error('Error in handleWizardAction:', error);
      await this.sendStatus(
        ctx,
        state?.responseMode || 'message',
        this.translate(ctx, 'wizard.messages.errorWithMessage', { message: error.message }),
        true
      );
    }
  }

  hasActiveSession(ctx) {
    return this.wizardStates.has(this.getWizardStateKey(ctx.from?.id, ctx.chat?.id));
  }

  async handleWizardInput(ctx) {
    const stateKey = this.getWizardStateKey(ctx.from.id, ctx.chat.id);
    const state = this.wizardStates.get(stateKey);
    if (!state) return;

    const source = TelegramRichText.read(ctx.message);

    // Skip if it's a command
    if (source.text.startsWith('/')) return;
    
    // Wizards are only allowed in private chats
    if (ctx.chat.type !== 'private') {
      await ctx.reply(this.translate(ctx, 'wizard.messages.privateChatOnlyReply'));
      this.wizardStates.delete(stateKey);
      return;
    }

    try {
      let shouldProceed = true;
      state.errorMessageIds.push(ctx.message.message_id); // Always delete user's input

      // Get field configuration for current step
      const fieldConfig = getFieldConfig(state.step, ctx.lang);
      
      if (!fieldConfig) {
        console.error(`No field configuration found for step: ${state.step}`);
        return;
      }

      const richInput = source.format(formattedField(fieldConfig.dataKey));
      const inputText = richInput.text;
      if (ctx.message.rich_message && !inputText.trim()) {
        const reply = await ctx.reply(this.translate(ctx, 'wizard.validation.richTextEmpty'));
        if (reply?.message_id) state.errorMessageIds.push(reply.message_id);
        return;
      }

      // If the step has no text validator (e.g. button-only BOOLEAN steps),
      // silently delete the user's message and leave the prompt unchanged.
      if (typeof fieldConfig.validator !== 'function') {
        try {
          await ctx.api.deleteMessage(ctx.chat.id, ctx.message.message_id);
        } catch (e) { /* ignore if already deleted */ }
        state.errorMessageIds.pop(); // already handled above — remove from batch
        return;
      }

      // Handle dash (-) for clearable fields
      if (fieldConfig.clearable && inputText === '-') {
        this.clearFieldValue(state, fieldConfig);
        state.step = fieldConfig.nextStep;
      } else {
        // Validate input
        const validationResult = fieldConfig.validator(inputText);
        
        if (!validationResult.valid) {
          shouldProceed = false;
          const errorMsg = await ctx.reply(validationResult.error);
          state.errorMessageIds.push(errorMsg.message_id);
          return;
        }
        
        // Set the value(s)
        this.setFieldValue(state, fieldConfig, validationResult.value);
        const formatted = fieldConfig.dataKey === 'meetingPoint'
          ? formatMeetingInput(source, 0, inputText.length)
          : richInput;
        this.setFormattedFieldValue(state, fieldConfig, formatted);

        if (state.isUpdate && fieldConfig.dataKey === 'datetime') {
          state.requiresReschedule = false;
        }

        if (!state.isUpdate && fieldConfig.dataKey === 'organizer') {
          const submittedOrganizer = state.data.organizer;
          state.data.organizer = this.rideService.resolveCreateOrganizer(
            state.data.organizer,
            UserProfile.fromTelegramUser(ctx.from),
            { language: this.getContextLanguage(ctx) }
          );
          if (state.data.organizer !== submittedOrganizer) {
            state.data.organizerHtml = null;
          }
        }
        
        // Handle post-processing (e.g., route parsing)
        if (fieldConfig.postProcess) {
          state.step = await fieldConfig.postProcess(inputText, state);
        } else {
          state.step = fieldConfig.nextStep;
        }
      }

      // Delete error messages and user inputs in reverse order (newest first)
      for (const messageId of state.errorMessageIds.reverse()) {
        try {
          await ctx.api.deleteMessage(ctx.chat.id, messageId);
        } catch (error) {
          console.error('Error deleting message:', error);
        }
      }

      if (shouldProceed) {
        // Clear error message IDs when proceeding to next step
        state.errorMessageIds = [];
        await this.sendWizardStep(ctx, true);
      }
    } catch (error) {
      console.error('Error in handleWizardInput:', error);
    }
  }

  /**
   * Clear field value(s) based on configuration
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Field configuration
   */
  clearFieldValue(state, fieldConfig) {
    if (fieldConfig.dataKey === 'meetingPoint') state.data.meetingPoints = [];
    if (Array.isArray(fieldConfig.dataKey)) {
      // Multiple keys (e.g., speedMin, speedMax)
      fieldConfig.dataKey.forEach(key => {
        state.data[key] = fieldConfig.type === 'speed' ? (key.endsWith('Groups') ? [] : null) : undefined;
      });
    } else {
      // Updates must send an explicit empty note through the storage patch.
      state.data[fieldConfig.dataKey] = state.isUpdate && fieldConfig.dataKey === 'additionalInfo' ? '' : undefined;
      const htmlKey = formattedField(fieldConfig.dataKey)?.htmlKey;
      if (htmlKey) state.data[htmlKey] = null;
    }
  }

  /**
   * Keep a formatted field's HTML sibling synchronized with its plain value.
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Current field configuration
   * @param {{text: string, html: string}} richInput - Normalized Telegram input
   */
  setFormattedFieldValue(state, fieldConfig, richInput) {
    const htmlKey = formattedField(fieldConfig.dataKey)?.htmlKey;
    if (!htmlKey) return;

    const hasInlineFormatting = richInput.html !== escapeHtml(richInput.text);
    state.data[htmlKey] = hasInlineFormatting ? richInput.html : null;
  }

  /**
   * Set field value(s) based on configuration
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Field configuration
   * @param {*} value - Value to set
   */
  setFieldValue(state, fieldConfig, value) {
    if (fieldConfig.dataKey === 'meetingPoint') {
      Object.assign(state.data, normalizeMeetingFields({ meetingPoint: value }));
      return;
    }
    if (Array.isArray(fieldConfig.dataKey)) {
      // Multiple keys (e.g., speedMin, speedMax)
      Object.keys(value).forEach(key => {
        state.data[key] = value[key];
      });
    } else {
      // Single key
      state.data[fieldConfig.dataKey] = value;
    }
  }

  /**
   * Convert wizard state data into a ride-like object for preview rendering.
   * @param {Object} state - Wizard state
   * @returns {Object} - Ride-like object for formatRidePreview()
   */
  buildPreviewRideObject(state) {
    const d = state.data;
    return {
      title:          d.title          ?? null,
      category:       d.category       ?? null,
      date:           d.datetime       ?? null,  // wizard key is 'datetime', formatter uses 'date'
      organizer:      d.organizer      ?? null,
      organizerHtml:  d.organizerHtml  ?? null,
      meetingPoint:   d.meetingPoint   ?? null,
      meetingPointHtml: d.meetingPointHtml ?? null,
      meetingPoints: d.meetingPoints,
      routes:         d.routes         ?? null,
      distance:       d.distance       ?? null,
      duration:       d.duration       ?? null,
      speedGroups: d.speedGroups,
      cruisingSpeedGroups: d.cruisingSpeedGroups,
      speedMin:       d.speedMin       ?? null,
      speedMax:       d.speedMax       ?? null,
      cruisingSpeedMin: d.cruisingSpeedMin ?? null,
      cruisingSpeedMax: d.cruisingSpeedMax ?? null,
      chat:           d.chat           ?? null,
      additionalInfo: d.additionalInfo ?? null,
      additionalInfoHtml: d.additionalInfoHtml ?? null
    };
  }

  /**
   * Update the live preview message above the wizard question.
   * Edits the existing preview in-place; falls back to sending a new message if edit fails.
   * @param {Object} ctx - Grammy context
   * @param {Object} state - Wizard state
   */
  async updatePreviewMessage(ctx, state) {
    const language = this.getContextLanguage(ctx);
    const rideObj = this.buildPreviewRideObject(state);
    const hasAnyData = Object.values(rideObj).some(v => v != null && (!Array.isArray(v) || v.length > 0));
    const previewText = hasAnyData
      ? this.messageFormatter.formatRidePreview(rideObj, language)
      : this.translate(ctx, 'wizard.preview.placeholder');
    const preview = toOutgoingMessage(previewText);

    if (!state.previewMessageId) {
      try {
        const msg = await ctx.replyWithRichMessage(preview);
        state.previewMessageId = msg.message_id;
      } catch (err) {
        console.error('Error sending preview message:', err);
      }
      return;
    }

    try {
      await ctx.api.editMessageText(ctx.chat.id, state.previewMessageId, preview);
    } catch (err) {
      // Silently ignore "message is not modified" errors (content unchanged, e.g. back navigation)
      if (err.description?.includes('message is not modified') ||
          err.message?.includes('message is not modified')) {
        return;
      }
      console.error('Error editing preview message, re-sending:', err);
      try {
        const msg = await ctx.replyWithRichMessage(preview);
        await this._deletePreviewMessage(ctx, state);
        state.previewMessageId = msg.message_id;
      } catch (sendErr) {
        console.error('Error re-sending preview message:', sendErr);
      }
    }
  }

  async sendWizardStep(ctx, edit = false) {
    const stateKey = this.getWizardStateKey(ctx.from.id, ctx.chat.id);
    const state = this.wizardStates.get(stateKey);
    if (!state) return;

    // Update live preview when advancing through steps (edit=true means data changed).
    // Skipped on the initial send (edit=false) since startWizard already sent the correct preview.
    // Confirm step handles its own preview update after organizer auto-fill.
    if (edit && state.step !== 'confirm') {
      await this.updatePreviewMessage(ctx, state);
    }

    let message = '';
    let keyboard = new InlineKeyboard();

    if (state.step === 'confirm') {
      // Handle confirm step separately (special case)
      return this.sendConfirmStep(ctx, state, edit);
    }

    // Get field configuration
    const fieldConfig = getFieldConfig(state.step, ctx.lang);

    if (fieldConfig) {
      // Build message with current value
      message = fieldConfig.prompt;

      // Add current value if exists
      const currentValue = this.getCurrentValueDisplay(state, fieldConfig, ctx);
      if (currentValue) {
        const label = this.translate(ctx, 'wizard.messages.currentValue');
        const policy = formattedField(fieldConfig.dataKey);
        const html = policy && state.data[policy.htmlKey];
        if (html) {
          const value = TelegramRichText.renderField(html, state.data[fieldConfig.dataKey], policy);
          const prompt = message.replace(/\n/g, '<br>');
          message = toOutgoingMessage(truncateRichHtml(
            `<p>${prompt}<br><br>${escapeHtml(label)}:</p>${value}`,
            MAX_RICH_MESSAGE_LENGTH,
            this.translate(ctx, 'formatter.truncateMarker')
          ));
        } else {
          message += `\n\n${label}: ${currentValue}`;
        }
      }

      if (typeof message === 'string' && message.length > MAX_RICH_MESSAGE_LENGTH) {
        message = toOutgoingMessage(truncateRichHtml(
          richListMessage(message).html,
          MAX_RICH_MESSAGE_LENGTH,
          this.translate(ctx, 'formatter.truncateMarker')
        ));
      }

      // Build keyboard based on field type
      keyboard = this.buildFieldKeyboard(state, fieldConfig, ctx);
    } else {
      console.error(`Unknown wizard step: ${state.step}`);
      return;
    }

    // Send or edit the message
    await this.sendOrEditMessage(ctx, state, message, keyboard, edit);
  }

  /**
   * Get current value display for a field
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Field configuration
   * @returns {string} Formatted current value or empty string
   */
  getCurrentValueDisplay(state, fieldConfig, ctx = null) {
    // Use custom hasValue function if provided (e.g., for speed)
    const hasValue = fieldConfig.hasValue 
      ? fieldConfig.hasValue(state)
      : this.hasFieldValue(state, fieldConfig);
    
    if (!hasValue) return '';
    
    // Use custom formatter if provided
    if (fieldConfig.formatter) {
      const formatted = fieldConfig.formatter(state.data[fieldConfig.dataKey], state);
      // Speed formatters generate escaped Rich HTML lists; other fields remain plain text.
      return fieldConfig.type === FieldType.SPEED ? formatted : escapeHtml(formatted.toString());
    }

    if (fieldConfig.type === FieldType.CATEGORY) {
      return escapeHtml(getCategoryLabel(state.data[fieldConfig.dataKey], this.getContextLanguage(ctx)));
    }
    
    // Default formatting
    const value = state.data[fieldConfig.dataKey];
    return escapeHtml(value.toString());
  }

  getContextLanguage(ctx = null) {
    return ctx?.lang || config.i18n.defaultLanguage;
  }

  /**
   * Check if field has a value
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Field configuration
   * @returns {boolean} True if field has a value
   */
  hasFieldValue(state, fieldConfig) {
    if (Array.isArray(fieldConfig.dataKey)) {
      return fieldConfig.dataKey.some(key => {
        const value = state.data[key];
        return value !== undefined && value !== null;
      });
    }
    const value = state.data[fieldConfig.dataKey];
    return value !== undefined && value !== null;
  }

  /**
   * Build keyboard for a field
   * @param {Object} state - Wizard state
   * @param {Object} fieldConfig - Field configuration
   * @returns {InlineKeyboard} Keyboard for the field
   */
  buildFieldKeyboard(state, fieldConfig, ctx = null) {
    const keyboard = new InlineKeyboard();
    
    // Add field-specific buttons (e.g., category options)
    if (fieldConfig.type === FieldType.CATEGORY && fieldConfig.options) {
      fieldConfig.options.forEach((option, index) => {
        keyboard.text(option.label, `wizard:category:${option.value}`);
        // Add row break after every 2 options
        if (index % 2 === 1) keyboard.row();
      });
      // Add back button on a new row
      keyboard.text(this.translate(ctx, 'buttons.back'), 'wizard:back');
      
      // Add keep button if field has current value
      if (this.hasFieldValue(state, fieldConfig)) {
        keyboard.text(this.translate(ctx, 'buttons.keep'), 'wizard:keep');
      }
      
      // Add skip button if field is skippable
      if (fieldConfig.skippable) {
        keyboard.text(this.translate(ctx, 'buttons.skip'), 'wizard:skip');
      }
    } else {
      // Standard back button for text input fields
      if (state.step !== 'title') { // No back button on first step
        keyboard.text(this.translate(ctx, 'buttons.back'), 'wizard:back');
      }
      
      // Add keep button if field has current value
      if (this.hasFieldValue(state, fieldConfig)) {
        keyboard.text(this.translate(ctx, 'buttons.keep'), 'wizard:keep');
      }
      
      // Add skip button if field is skippable
      if (fieldConfig.skippable) {
        keyboard.text(this.translate(ctx, 'buttons.skip'), 'wizard:skip');
      }
    }
    
    // Add cancel button (always present)
    keyboard.row().text(this.translate(ctx, 'buttons.cancel'), 'wizard:cancel');
    
    return keyboard;
  }

  /**
   * Send confirm step
   * @param {Object} ctx - Grammy context
   * @param {Object} state - Wizard state
   * @param {boolean} edit - Whether to edit existing message
   */
  async sendConfirmStep(ctx, state, edit) {
    if (!state.isUpdate) {
      state.data.organizer = this.rideService.resolveCreateOrganizer(
        state.data.organizer,
        UserProfile.fromTelegramUser(ctx.from),
        { language: this.getContextLanguage(ctx) }
      );
    } else if (!state.data.organizer) {
      // Preserve the existing update-flow fallback for legacy wizard states.
      // Format organizer name in the same format as participant names but without the link
      let organizerName = '';
      if (ctx.from.first_name || ctx.from.last_name) {
        const fullName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
        if (ctx.from.username) {
          organizerName = `${fullName} (@${ctx.from.username})`;
        } else {
          organizerName = fullName;
        }
      } else if (ctx.from.username) {
        organizerName = ctx.from.username.includes(' ') ? ctx.from.username : `@${ctx.from.username}`;
      }
      state.data.organizer = organizerName;
    }
    
    // Update preview now that organizer is set (so preview shows auto-filled organizer)
    await this.updatePreviewMessage(ctx, state);

    // Simplified confirm prompt (preview above already shows all details)
    const message = this.translate(ctx, 'wizard.confirm.confirmPrompt');

    // Build keyboard
    const keyboard = new InlineKeyboard()
      .text(this.translate(ctx, 'buttons.back'), 'wizard:back')
      .text(state.isUpdate ? this.translate(ctx, 'buttons.update') : this.translate(ctx, 'buttons.create'), 'wizard:confirm')
      .row()
      .text(this.translate(ctx, 'buttons.cancel'), 'wizard:cancel');

    // Send or edit the message
    await this.sendOrEditMessage(ctx, state, message, keyboard, edit);
  }

  /**
   * Send or edit wizard message
   * @param {Object} ctx - Grammy context
   * @param {Object} state - Wizard state
   * @param {string|{html: string}} message - Message text or Rich Message
   * @param {InlineKeyboard} keyboard - Keyboard
   * @param {boolean} edit - Whether to edit existing message
   */
  async sendOrEditMessage(ctx, state, message, keyboard, edit) {
    const isRich = typeof message !== 'string' || message.includes('<ul>');
    const payload = typeof message !== 'string' ? message : (isRich ? richListMessage(message) : message);
    const options = { reply_markup: keyboard, ...(isRich ? {} : { parse_mode: 'HTML' }) };
    const send = () => isRich ? ctx.replyWithRichMessage(payload, options) : ctx.reply(payload, options);
    try {
      let sentMessage;
      if (edit && state.primaryMessageId) {
        // Update existing message
        try {
          sentMessage = await ctx.api.editMessageText(ctx.chat.id, state.primaryMessageId, payload, options);
        } catch (error) {
          if (error.description?.includes('message is not modified') ||
              error.message?.includes('message is not modified')) {
            return null;
          }
          console.error('Error updating wizard message:', error);
          
          // If update fails (e.g., message too old), send a new message
          const previousMessageId = state.primaryMessageId;
          sentMessage = await send();
          state.primaryMessageId = sentMessage.message_id;
          try {
            await ctx.api.deleteMessage(ctx.chat.id, previousMessageId);
          } catch (deleteError) {
            console.error('Error deleting replaced wizard message:', deleteError);
          }
        }
      } else {
        // Send new message
        sentMessage = await send();
        state.primaryMessageId = sentMessage.message_id;
      }
      return sentMessage;
    } catch (error) {
      console.error('Error sending wizard step:', error);
      return null;
    }
  }

  /**
   * Delete the live preview message. Swallows errors (e.g., message already deleted by user).
   * @param {Object} ctx - Grammy context
   * @param {Object} state - Wizard state
   */
  async _deletePreviewMessage(ctx, state) {
    if (!state.previewMessageId) return;
    try {
      await ctx.api.deleteMessage(ctx.chat.id, state.previewMessageId);
    } catch (error) {
      console.error('Error deleting preview message:', error);
    }
  }

  async updateRideMessage(ride, ctx) {
    // Use the centralized method in RideService
    const result = await this.rideMessagesService.updateRideMessages(ride, ctx);
    
    if (!result.success) {
      console.error('Error updating ride messages:', result.error);
    } else if (result.removedCount > 0) {
      console.info(`Removed ${result.removedCount} unavailable messages from tracking for ride ${ride.id}`);
    }
  }
}
