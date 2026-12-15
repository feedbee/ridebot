import express from 'express';
import { config } from '../config.js';
import { TelegramGateway } from '../telegram/TelegramGateway.js';
import { RideWizard } from '../wizard/RideWizard.js';
import { RideService } from '../services/RideService.js';
import { RideMessagesService } from '../services/RideMessagesService.js';
import { MessageFormatter } from '../formatters/MessageFormatter.js';
import { threadMiddleware } from '../middleware/threadMiddleware.js';
import { i18nMiddleware } from '../middleware/i18nMiddleware.js';
import { HelpCommandHandler } from '../commands/HelpCommandHandler.js';
import { StartCommandHandler } from '../commands/StartCommandHandler.js';
import { NewRideCommandHandler } from '../commands/NewRideCommandHandler.js';
import { UpdateRideCommandHandler } from '../commands/UpdateRideCommandHandler.js';
import { CancelRideCommandHandler } from '../commands/CancelRideCommandHandler.js';
import { DeclineParticipantCommandHandler } from '../commands/DeclineParticipantCommandHandler.js';
import { DeleteRideCommandHandler } from '../commands/DeleteRideCommandHandler.js';
import { ListRidesCommandHandler } from '../commands/ListRidesCommandHandler.js';
import { PlannedRidesCommandHandler } from '../commands/PlannedRidesCommandHandler.js';
import { ListParticipantsCommandHandler } from '../commands/ListParticipantsCommandHandler.js';
import { DuplicateRideCommandHandler } from '../commands/DuplicateRideCommandHandler.js';
import { ShareRideCommandHandler } from '../commands/ShareRideCommandHandler.js';
import { UnshareRideCommandHandler } from '../commands/UnshareRideCommandHandler.js';
import { PublishRideCommandHandler } from '../commands/PublishRideCommandHandler.js';
import { ResumeRideCommandHandler } from '../commands/ResumeRideCommandHandler.js';
import { RideSettingsCommandHandler } from '../commands/RideSettingsCommandHandler.js';
import { ParticipationHandlers } from '../commands/ParticipationHandlers.js';
import { NotificationService } from '../services/NotificationService.js';
import { GroupCommandHandler } from '../commands/GroupCommandHandler.js';
import { GroupManagementService } from '../services/GroupManagementService.js';
import { AiRideCommandHandler } from '../commands/AiRideCommandHandler.js';
import { AiRideService } from '../services/AiRideService.js';
import { createAiProvider } from '../ai/createAiProvider.js';
import { FromStravaCommandHandler } from '../commands/FromStravaCommandHandler.js';
import { replaceBotUsername } from '../utils/botUtils.js';
import { t } from '../i18n/index.js';
import { RideParticipationService } from '../services/RideParticipationService.js';
import { SettingsService } from '../services/SettingsService.js';
import { TelegramConversationLogger } from '../telegram/TelegramConversationLogger.js';
import { resolveMainMenuAction } from '../telegram/MainMenuKeyboard.js';
import { CalendarEventService } from '../services/CalendarEventService.js';
import { CalendarCommandHandler } from '../commands/CalendarCommandHandler.js';
import { TelegramRichText } from '../utils/telegram-rich-text.js';

const RICH_MESSAGE_COMMANDS = new Set(['newride', 'updateride', 'dupride', 'airide']);

/**
 * Core Bot class that coordinates all components
 */
export class Bot {
  /**
   * @param {import('../storage/interface.js').StorageInterface} storage
   */
  constructor(storage, options = {}) {
    // Initialize services
    const settingsService = new SettingsService(storage);
    const rideService = new RideService(storage, settingsService);
    const messageFormatter = new MessageFormatter();
    const rideMessagesService = new RideMessagesService(rideService, messageFormatter);
    const notificationService = new NotificationService(settingsService, storage);
    this.wizard = new RideWizard(storage, rideService, messageFormatter, rideMessagesService);
    const aiRideService = new AiRideService(createAiProvider(config.aiRide));
    this.aiRideHandler = new AiRideCommandHandler(rideService, messageFormatter, rideMessagesService, aiRideService);
    this.fromStravaHandler = new FromStravaCommandHandler(rideService, messageFormatter, rideMessagesService, storage);
    this.botConfig = this.getBotConfig(
      rideService,
      settingsService,
      messageFormatter,
      rideMessagesService,
      notificationService
    );
    
    this.conversationLogger = options.conversationLogger || new TelegramConversationLogger({
      enabled: config.debugLogMessages
    });

    // Initialize Telegram boundary
    this.bot = options.telegramGateway || new TelegramGateway(config.bot.token, {
      conversationLogger: this.conversationLogger
    });
    if (this.conversationLogger.enabled && options.telegramGateway?.installConversationLogger) {
      this.bot.installConversationLogger(this.conversationLogger);
    }
    
    this.configureBot();
  }

  getBotConfig(rideService, settingsService, messageFormatter, rideMessagesService, notificationService) {
    const calendarEventService = new CalendarEventService();
    const calendarHandler = new CalendarCommandHandler(rideService, calendarEventService);
    const startHandler = new StartCommandHandler(
      rideService,
      messageFormatter,
      rideMessagesService,
      calendarHandler
    );
    const helpHandler = new HelpCommandHandler(rideService, messageFormatter, rideMessagesService);
    const newRideHandler = new NewRideCommandHandler(rideService, messageFormatter, this.wizard, rideMessagesService);
    const updateRideHandler = new UpdateRideCommandHandler(rideService, messageFormatter, this.wizard, rideMessagesService);
    const cancelRideHandler = new CancelRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const deleteRideHandler = new DeleteRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const listRidesHandler = new ListRidesCommandHandler(rideService, messageFormatter, rideMessagesService);
    const plannedRidesHandler = new PlannedRidesCommandHandler(rideService, messageFormatter, rideMessagesService);
    const listParticipantsHandler = new ListParticipantsCommandHandler(rideService, messageFormatter, rideMessagesService);
    const duplicateRideHandler = new DuplicateRideCommandHandler(rideService, messageFormatter, this.wizard, rideMessagesService);
    const resumeRideHandler = new ResumeRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const rideSettingsHandler = new RideSettingsCommandHandler(rideService, messageFormatter, rideMessagesService, settingsService);
    const groupManagementService = new GroupManagementService();
    const rideParticipationService = new RideParticipationService(rideService, notificationService, groupManagementService);
    const declineParticipantHandler = new DeclineParticipantCommandHandler(rideService, messageFormatter, rideMessagesService, rideParticipationService);
    const participationHandler = new ParticipationHandlers(rideService, messageFormatter, rideMessagesService, rideParticipationService);
    const shareRideHandler = new ShareRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const unshareRideHandler = new UnshareRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const publishRideHandler = new PublishRideCommandHandler(rideService, messageFormatter, rideMessagesService);
    const groupHandler = new GroupCommandHandler(rideService, messageFormatter, rideMessagesService, groupManagementService);
    
    return {
      commands: {
        privateOnly: [
          { command: 'start', descriptionKey: 'bot.commandDescriptions.start', handler: (ctx) => startHandler.handle(ctx) },
          { command: 'help', descriptionKey: 'bot.commandDescriptions.help', handler: (ctx) => helpHandler.handle(ctx) },
          { command: 'newride', descriptionKey: 'bot.commandDescriptions.newride', handler: (ctx) => {
            rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
            return newRideHandler.handle(ctx);
          } },
          { command: 'updateride', descriptionKey: 'bot.commandDescriptions.updateride', handler: (ctx) => {
            rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
            return updateRideHandler.handle(ctx);
          } },
          { command: 'cancelride', descriptionKey: 'bot.commandDescriptions.cancelride', handler: (ctx) => cancelRideHandler.handle(ctx) },
          { command: 'deleteride', descriptionKey: 'bot.commandDescriptions.deleteride', handler: (ctx) => deleteRideHandler.handle(ctx) },
          { command: 'listrides', descriptionKey: 'bot.commandDescriptions.listrides', handler: (ctx) => listRidesHandler.handle(ctx) },
          { command: 'planned', descriptionKey: 'bot.commandDescriptions.planned', handler: (ctx) => plannedRidesHandler.handle(ctx) },
          { command: 'listparticipants', descriptionKey: 'bot.commandDescriptions.listparticipants', handler: (ctx) => listParticipantsHandler.handle(ctx) },
          { command: 'dupride', descriptionKey: 'bot.commandDescriptions.dupride', handler: (ctx) => {
            rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
            return duplicateRideHandler.handle(ctx);
          } },
          { command: 'resumeride', descriptionKey: 'bot.commandDescriptions.resumeride', handler: (ctx) => resumeRideHandler.handle(ctx) },
          { command: 'settings', descriptionKey: 'bot.commandDescriptions.settings', handler: (ctx) => rideSettingsHandler.handle(ctx) },
          { command: 'airide', descriptionKey: 'bot.commandDescriptions.airide', handler: (ctx) => {
            rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
            return this.aiRideHandler.handle(ctx);
          } },
          { command: 'joinchat', descriptionKey: 'bot.commandDescriptions.joinchat', handler: (ctx) => groupHandler.handleJoinChat(ctx) },
          { command: 'fromstrava', descriptionKey: 'bot.commandDescriptions.fromstrava', handler: (ctx) => this.fromStravaHandler.handle(ctx) },
        ],
        publicOnly: [
          { command: 'attach', descriptionKey: 'bot.commandDescriptions.attach', handler: (ctx) => groupHandler.handleAttach(ctx) },
          { command: 'detach', descriptionKey: 'bot.commandDescriptions.detach', handler: (ctx) => groupHandler.handleDetach(ctx) },
        ],
        mixed: [
          { command: 'declineparticipant', descriptionKey: 'bot.commandDescriptions.declineparticipant', handler: (ctx) => declineParticipantHandler.handle(ctx) },
          { command: 'unshareride', descriptionKey: 'bot.commandDescriptions.unshareride', handler: (ctx) => unshareRideHandler.handle(ctx) },
          { command: 'shareride', descriptionKey: 'bot.commandDescriptions.shareride', handler: async (ctx) => {
            // If no parameters provided in group chat, show a helpful message
            if (ctx.chat?.type !== 'private' && !ctx.match) {
              const message = await replaceBotUsername(ctx.t('templates.shareRideHelp'), ctx);
              await ctx.reply(message, { parse_mode: 'HTML' });
              return;
            }
            
            // Process the shareride command normally
            await shareRideHandler.handle(ctx);
          }},
        ],
      },
      mainMenuActions: {
        buttons: (ctx) => startHandler.showButtons(ctx),
        newride: (ctx) => {
          rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
          return newRideHandler.handleMainMenu(ctx);
        },
        settings: (ctx) => rideSettingsHandler.handleMainMenu(ctx),
        help: (ctx) => helpHandler.handle(ctx)
      },
      settingsTextInput: (ctx) => rideSettingsHandler.handleTextInput(ctx),
      callbacks: [
        { pattern: /^decline:(user|page):(\w+):(\d+)(?::(\d+))?$/, handler: (ctx) => declineParticipantHandler.handleCallback(ctx) },
        { pattern: /^decline:(close|cancel):(\w+)$/, handler: (ctx) => declineParticipantHandler.handleCallback(ctx) },
        { pattern: /^main:newride$/, handler: (ctx) => {
          rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
          return newRideHandler.handleInlineMenu(ctx);
        } },
        { pattern: /^main:airide$/, handler: (ctx) => {
          rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
          return this.aiRideHandler.handleInlineMenu(ctx);
        } },
        { pattern: /^main:listrides$/, handler: (ctx) => listRidesHandler.handleInlineMenu(ctx) },
        { pattern: /^main:planned$/, handler: (ctx) => plannedRidesHandler.handleInlineMenu(ctx) },
        { pattern: /^main:settings$/, handler: (ctx) => rideSettingsHandler.handleInlineMenu(ctx) },
        { pattern: /^main:help$/, handler: (ctx) => helpHandler.handleInlineMenu(ctx) },
        { pattern: /^main:close$/, handler: (ctx) => startHandler.closeButtons(ctx) },
        { pattern: /^startpoint:(\w+):(S[1-5])$/, handler: (ctx) => participationHandler.handleStartPoint(ctx) },
        { pattern: /^pacegroup:(\w+):([A-E])$/, handler: (ctx) => participationHandler.handlePaceGroup(ctx) },
        { pattern: /^join:(\w+)$/, handler: (ctx) => participationHandler.handleJoinRide(ctx) },
        { pattern: /^apply:(\w+)$/, handler: (ctx) => participationHandler.handleApply(ctx) },
        { pattern: /^thinking:(\w+)$/, handler: (ctx) => participationHandler.handleThinkingRide(ctx) },
        { pattern: /^skip:(\w+)$/, handler: (ctx) => participationHandler.handleSkipRide(ctx) },
        { pattern: /^application:(accept|reject):(\w+):(\d+)$/, handler: (ctx) => participationHandler.handleApplicationDecision(ctx) },
        { pattern: /^calendar:menu:(\w+)$/, handler: (ctx) => calendarHandler.handleMenuCallback(ctx) },
        { pattern: /^calendar:ics:(\w+)$/, handler: (ctx) => calendarHandler.handleIcsCallback(ctx) },
        { pattern: /^calendar:close$/, handler: (ctx) => calendarHandler.handleCloseCallback(ctx) },
        { pattern: /^delete:(\w+):(\w+)(?::(message|callback))?$/, handler: (ctx) => deleteRideHandler.handleConfirmation(ctx) },
        { pattern: /^u:(c|x):(\w+):(a|s|m)(?::(-?\d+))?(?::(-?\d+))?$/, handler: (ctx) => unshareRideHandler.handleConfirmation(ctx) },
        { pattern: /^list:(\d+)$/, handler: (ctx) => listRidesHandler.handleCallback(ctx) },
        { pattern: /^list:close$/, handler: (ctx) => listRidesHandler.handleClose(ctx) },
        { pattern: /^planned:list:(\d+)$/, handler: (ctx) => plannedRidesHandler.handleCallback(ctx) },
        { pattern: /^planned:list:close$/, handler: (ctx) => plannedRidesHandler.handleClose(ctx) },
        { pattern: /^rideowner:update:(\w+)$/, handler: (ctx) => {
          rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
          return updateRideHandler.handleCallback(ctx);
        } },
        { pattern: /^rideowner:duplicate:(\w+)$/, handler: (ctx) => {
          rideSettingsHandler.cancelPendingParticipantLimitInput(ctx);
          return duplicateRideHandler.handleCallback(ctx);
        } },
        { pattern: /^rideowner:delete:(\w+)$/, handler: (ctx) => deleteRideHandler.handleCallback(ctx) },
        { pattern: /^rideowner:cancel:(\w+)$/, handler: (ctx) => cancelRideHandler.handleCallback(ctx) },
        { pattern: /^rideowner:resume:(\w+)$/, handler: (ctx) => resumeRideHandler.handleCallback(ctx) },
        { pattern: /^rideowner:participants:(\w+)$/, handler: (ctx) => listParticipantsHandler.handleCallback(ctx) },
        { pattern: /^rideowner:settings:(\w+)$/, handler: (ctx) => rideSettingsHandler.handleCallback(ctx) },
        { pattern: /^rideowner:publish:(\w+)$/, handler: (ctx) => publishRideHandler.handleMenu(ctx) },
        { pattern: /^ridepublish:(\w+):(-?\d+):(\d+|main)$/, handler: (ctx) => publishRideHandler.handlePublish(ctx) },
        { pattern: /^ridepublish:close$/, handler: (ctx) => publishRideHandler.handleClose(ctx) },
        { pattern: /^settings:user:bool:(\w+):(on|off)$/, handler: (ctx) => rideSettingsHandler.handleUserBooleanCallback(ctx) },
        { pattern: /^settings:user:notification-level:(\w+)$/, handler: (ctx) => rideSettingsHandler.handleUserNotificationLevelCallback(ctx) },
        { pattern: /^settings:ride:bool:(\w+):(on|off):(\w+)$/, handler: (ctx) => rideSettingsHandler.handleRideBooleanCallback(ctx) },
        { pattern: /^settings:user:participant-limit$/, handler: (ctx) => rideSettingsHandler.handleUserParticipantLimitCallback(ctx) },
        { pattern: /^settings:ride:participant-limit:(\w+)$/, handler: (ctx) => rideSettingsHandler.handleRideParticipantLimitCallback(ctx) },
        { pattern: /^settings:participant-limit:cancel:([0-9a-f]+)$/, handler: (ctx) => rideSettingsHandler.handleParticipantLimitCancel(ctx) },
        { pattern: /^settings:close$/, handler: (ctx) => rideSettingsHandler.handleClose(ctx) },
        { pattern: /^wizard:(\w+)(?::(.*))?$/, handler: (ctx) => this.wizard.handleWizardAction(ctx) },
        { pattern: /^airide:(confirm|cancel):(\d+:\d+)$/, handler: (ctx) => this.aiRideHandler.handleCallback(ctx) },
      ],
    };
  }

  /**
   * Set up all command and callback handlers
   */
  configureBot() {
    // Apply middleware for localization context
    this.bot.use(i18nMiddleware);

    // Apply middleware for handling message thread IDs in topics
    this.bot.use(threadMiddleware);

    // Correlate incoming updates with Telegram API operations.
    this.bot.use(this.conversationLogger.middleware);
    
    // Command handlers (private chat only, except /shareride)
    this.setupCommandHandlers();
    
    // Callback query handlers
    this.setupCallbackQueryHandlers();
    
    // Persistent menu actions take priority; other text continues active creation sessions.
    this.bot.on('message:text', async (ctx) => {
      const mainMenuAction = ctx.chat?.type === 'private'
        ? resolveMainMenuAction(ctx, ctx.message.text)
        : null;
      const mainMenuHandler = this.botConfig.mainMenuActions[mainMenuAction];
      if (mainMenuHandler) {
        await mainMenuHandler(ctx);
        return;
      }

      if (await this.botConfig.settingsTextInput(ctx)) return;

      await this.handleRideDialogInput(ctx);
    });

    this.bot.on('message:rich_message', async (ctx) => {
      const normalized = TelegramRichText.read(ctx.message);
      const commandMatch = normalized.text.match(/^\/(\w+)(?:@(\w+))?(?=\s|$)/);
      const commandName = commandMatch?.[1]?.toLowerCase();
      const target = commandMatch?.[2]?.toLowerCase();
      const isBotCommand = commandMatch && normalized.command === commandMatch[0];

      if (isBotCommand && (!target || target === ctx.me?.username?.toLowerCase())
          && ctx.chat?.type === 'private' && RICH_MESSAGE_COMMANDS.has(commandName)) {
        const command = this.botConfig.commands.privateOnly
          .find(item => item.command === commandName);
        if (command) {
          const normalizedCtx = Object.create(ctx);
          Object.defineProperty(normalizedCtx, 'message', {
            value: { ...ctx.message, text: normalized.text },
            enumerable: true
          });
          await command.handler(normalizedCtx);
          return;
        }
      }

      await this.handleRideDialogInput(ctx);
    });
  }

  async handleRideDialogInput(ctx) {
    const wizardActive = this.wizard.hasActiveSession(ctx);
    await this.wizard.handleWizardInput(ctx);
    if (!wizardActive) await this.aiRideHandler.handleTextInput(ctx);
  }

  translateCallbackError(ctx) {
    if (ctx?.t) {
      return ctx.t('errors.generic');
    }

    const language = ctx?.lang || config.i18n.defaultLanguage;
    return t(language, 'errors.generic', {}, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });
  }

  wrapCallbackHandler(handler) {
    return async (ctx) => {
      this.conversationLogger.markCallbackHandled();
      try {
        await handler(ctx);
      } catch (error) {
        console.error('Error handling callback query:', error);

        try {
          if (typeof ctx.answerCallbackQuery === 'function') {
            await ctx.answerCallbackQuery(this.translateCallbackError(ctx));
          }
        } catch (callbackError) {
          console.error('Error answering callback query:', callbackError);
        }
      }
    };
  }

  /**
   * Set up command handlers (most commands only in private chats)
   */
  setupCommandHandlers() {
    // Handle private commands - silently ignore in non-private chats
    const privateHandlerWrapper = (handler) => {
      return (ctx) => ctx.chat?.type === 'private' && handler(ctx);
    }
    this.botConfig.commands.privateOnly.forEach(({ command, description, handler }) => {
      this.bot.command(command, privateHandlerWrapper(handler));
    });

    // Handle mixed commands - work in both private and public chats
    this.botConfig.commands.mixed.forEach(({ command, description, handler }) => {
      this.bot.command(command, handler);
    });

    // Handle public commands - silently ignore in private chats
    const publicHandlerWrapper = (handler) => {
      return (ctx) => ctx.chat?.type !== 'private' && handler(ctx);
    }
    this.botConfig.commands.publicOnly.forEach(({ command, description, handler }) => {
      this.bot.command(command, publicHandlerWrapper(handler));
    });
  }

  /**
   * Set up callback query handlers
   */
  setupCallbackQueryHandlers() {
    this.botConfig.callbacks.forEach(({ pattern, handler }) => {
      this.bot.callbackQuery(pattern, this.wrapCallbackHandler(handler));
    });
  }

  /**
   * Set up bot commands in Telegram menu
   */
  async setupBotCommands() {
    try {
      const language = config.i18n.defaultLanguage;
      const translateMenuDescription = (descriptionKey) => t(language, descriptionKey, {}, {
        fallbackLanguage: config.i18n.fallbackLanguage,
        withMissingMarker: config.isDev
      });

      // Merge private and mixed commands for private chats
      const privateCommands = [
        ...this.botConfig.commands.privateOnly,
        ...this.botConfig.commands.mixed
      ].map(({ command, descriptionKey }) => ({
        command,
        description: translateMenuDescription(descriptionKey)
      }));
      await this.bot.api.setMyCommands(privateCommands, { scope: { type: 'all_private_chats' } });

      // Mixed commands for group chats
      const groupCommands = [
        ...this.botConfig.commands.publicOnly,
        ...this.botConfig.commands.mixed
      ].map(({ command, descriptionKey }) => ({ 
        command, 
        description: translateMenuDescription(descriptionKey)
      }));
      await this.bot.api.setMyCommands(groupCommands, { scope: { type: 'all_group_chats' } });
      
      console.log('Bot commands have been set up (private chat mode)');
    } catch (error) {
      console.error('Error setting up bot commands:', error);
    }
  }

  /**
   * Start the bot
   */
  async start() {
    // Set up bot commands
    await this.setupBotCommands();
    
    if (config.bot.useWebhook) {
      const app = express();
      app.use(express.json());

      const webhookPath = config.bot.webhookPath || '/';
      app.use(webhookPath, this.bot.createWebhookMiddleware());

      app.listen(config.bot.webhookPort, async () => {
        console.log(`Webhook server listening on port ${config.bot.webhookPort}`);
        const webhookUrl = `${config.bot.webhookDomain}${webhookPath}`;
        await this.bot.api.setWebhook(webhookUrl);
        console.log(`Bot webhook set to ${webhookUrl}`);
      });
    } else {
      console.log('Polling mode is enabled');
      await this.bot.api.deleteWebhook();
      this.bot.startPolling();
    }
  }
}
