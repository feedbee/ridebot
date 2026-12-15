/**
 * @jest-environment node
 * 
 * Tests for Bot.js core functionality
 */

import { jest } from '@jest/globals';
import { MemoryStorage } from '../../storage/memory.js';
import { config } from '../../config.js';

// Mock Telegram gateway before importing Bot
const mockBotUse = jest.fn();
const mockBotCommand = jest.fn();
const mockBotCallbackQuery = jest.fn();
const mockBotOn = jest.fn();
const mockBotStart = jest.fn();
const mockApiSetMyCommands = jest.fn().mockResolvedValue(true);
const mockApiGetMe = jest.fn().mockResolvedValue({ username: 'testbot' });
const mockApiDeleteWebhook = jest.fn().mockResolvedValue(true);
const mockCreateWebhookMiddleware = jest.fn();

await jest.unstable_mockModule('../../telegram/TelegramGateway.js', () => ({
  TelegramGateway: jest.fn().mockImplementation(() => ({
    use: mockBotUse,
    command: mockBotCommand,
    callbackQuery: mockBotCallbackQuery,
    on: mockBotOn,
    startPolling: mockBotStart,
    createWebhookMiddleware: mockCreateWebhookMiddleware,
    api: {
      setMyCommands: mockApiSetMyCommands,
      getMe: mockApiGetMe,
      deleteWebhook: mockApiDeleteWebhook
    }
  })),
}));

const { Bot } = await import('../../core/Bot.js');

describe('Bot', () => {
  let bot;
  let storage;
  let originalDefaultLanguage;

  beforeEach(() => {
    storage = new MemoryStorage();
    originalDefaultLanguage = config.i18n.defaultLanguage;
    jest.clearAllMocks();
  });

  afterEach(() => {
    config.i18n.defaultLanguage = originalDefaultLanguage;
  });

  describe('constructor', () => {
    it('should initialize all services and handlers', () => {
      bot = new Bot(storage);

      // Check core components
      expect(bot.wizard).toBeDefined();
      expect(bot.bot).toBeDefined();
      expect(bot.botConfig).toBeDefined();
      
      // Check botConfig structure
      expect(bot.botConfig.commands).toBeDefined();
      expect(bot.botConfig.commands.privateOnly).toBeInstanceOf(Array);
      expect(bot.botConfig.commands.publicOnly).toBeInstanceOf(Array);
      expect(bot.botConfig.commands.mixed).toBeInstanceOf(Array);
      expect(bot.botConfig.callbacks).toBeInstanceOf(Array);
      
      // Check that key command and callback families are present
      expect(bot.botConfig.commands.privateOnly).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ command: 'start' }),
          expect.objectContaining({ command: 'newride' }),
          expect.objectContaining({ command: 'updateride' }),
          expect.objectContaining({ command: 'cancelride' }),
          expect.objectContaining({ command: 'resumeride' }),
          expect.objectContaining({ command: 'deleteride' }),
          expect.objectContaining({ command: 'planned' }),
          expect.objectContaining({ command: 'settings' }),
        ])
      );
      expect(bot.botConfig.commands.publicOnly).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ command: 'attach' }),
          expect.objectContaining({ command: 'detach' }),
        ])
      );
      expect(bot.botConfig.commands.mixed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ command: 'shareride' }),
          expect.objectContaining({ command: 'unshareride' }),
        ])
      );
      expect(bot.botConfig.callbacks).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ pattern: /^join:(\w+)$/ }),
          expect.objectContaining({ pattern: /^thinking:(\w+)$/ }),
          expect.objectContaining({ pattern: /^skip:(\w+)$/ }),
          expect.objectContaining({ pattern: /^calendar:menu:(\w+)$/ }),
          expect.objectContaining({ pattern: /^calendar:ics:(\w+)$/ }),
          expect.objectContaining({ pattern: /^calendar:close$/ }),
          expect.objectContaining({ pattern: /^delete:(\w+):(\w+)(?::(message|callback))?$/ }),
          expect.objectContaining({ pattern: /^u:(c|x):(\w+):(a|s|m)(?::(-?\d+))?(?::(-?\d+))?$/ }),
          expect.objectContaining({ pattern: /^rideowner:update:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:duplicate:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:delete:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:cancel:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:resume:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:participants:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:settings:(\w+)$/ }),
          expect.objectContaining({ pattern: /^rideowner:publish:(\w+)$/ }),
          expect.objectContaining({ pattern: /^ridepublish:(\w+):(-?\d+):(\d+|main)$/ }),
          expect.objectContaining({ pattern: /^ridepublish:close$/ }),
          expect.objectContaining({ pattern: /^settings:user:bool:(\w+):(on|off)$/ }),
          expect.objectContaining({ pattern: /^settings:ride:bool:(\w+):(on|off):(\w+)$/ }),
          expect.objectContaining({ pattern: /^settings:user:participant-limit$/ }),
          expect.objectContaining({ pattern: /^settings:ride:participant-limit:(\w+)$/ }),
          expect.objectContaining({ pattern: /^settings:participant-limit:cancel:([0-9a-f]+)$/ }),
          expect.objectContaining({ pattern: /^wizard:(\w+)(?::(.*))?$/ }),
        ])
      );
    });

    it('should call configureBot during construction', () => {
      bot = new Bot(storage);

      // Verify middleware was registered
      expect(mockBotUse).toHaveBeenCalled();
    });
  });

  describe('configureBot', () => {
    beforeEach(() => {
      bot = new Bot(storage);
    });

    it('should register i18n middleware that sets language and translator', async () => {
      const i18nMiddleware = mockBotUse.mock.calls[0][0];
      const next = jest.fn().mockResolvedValue(undefined);
      const ctx = {};

      await i18nMiddleware(ctx, next);

      expect(ctx.lang).toBe('en');
      expect(typeof ctx.t).toBe('function');
      expect(ctx.t('common.greeting', { name: 'Alex' })).toBe('Hello, Alex!');
      expect(next).toHaveBeenCalledTimes(1);
    });

    it('should register callback query handlers', () => {
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^join:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^thinking:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^skip:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^calendar:menu:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^calendar:ics:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^calendar:close$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^delete:(\w+):(\w+)(?::(message|callback))?$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^list:(\d+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^planned:list:(\d+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^planned:list:close$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:update:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:duplicate:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:delete:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:cancel:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:resume:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:participants:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:settings:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^rideowner:publish:(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^ridepublish:(\w+):(-?\d+):(\d+|main)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^ridepublish:close$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^settings:user:bool:(\w+):(on|off)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^settings:ride:bool:(\w+):(on|off):(\w+)$/,
        expect.any(Function)
      );
      expect(mockBotCallbackQuery).toHaveBeenCalledWith(
        /^wizard:(\w+)(?::(.*))?$/,
        expect.any(Function)
      );
    });

    it('should register wizard input handler', () => {
      expect(mockBotOn).toHaveBeenCalledWith(
        'message:text',
        expect.any(Function)
      );
      expect(mockBotOn).toHaveBeenCalledWith(
        'message:rich_message',
        expect.any(Function)
      );
    });

    it('dispatches supported commands received as Rich Messages', async () => {
      const richHandler = mockBotOn.mock.calls.find(([event]) => event === 'message:rich_message')[1];
      const command = bot.botConfig.commands.privateOnly.find(item => item.command === 'newride');
      command.handler = jest.fn().mockResolvedValue();
      const ctx = {
        chat: { id: 100, type: 'private' },
        from: { id: 200 },
        message: {
          message_id: 1,
          rich_message: {
            blocks: [{ type: 'paragraph', text: [
              { type: 'bot_command', text: '/newride' }, ' title: Morning ride'
            ] }]
          }
        }
      };

      await richHandler(ctx);

      expect(command.handler).toHaveBeenCalledTimes(1);
      expect(command.handler.mock.calls[0][0].message.text).toBe('/newride title: Morning ride');
    });

    it('falls through safely when a resolved main-menu action has no configured handler', async () => {
      const messageHandler = mockBotOn.mock.calls.find(([event]) => event === 'message:text')[1];
      const ctx = {
        chat: { id: 100, type: 'private' },
        from: { id: 200 },
        message: { text: '☰ Buttons' },
        t: jest.fn((key) => key === 'buttons.mainMenuButtons' ? '☰ Buttons' : key)
      };
      bot.botConfig.mainMenuActions.buttons = undefined;
      bot.wizard.handleWizardInput = jest.fn().mockResolvedValue();
      bot.aiRideHandler.handleTextInput = jest.fn().mockResolvedValue();

      await expect(messageHandler(ctx)).resolves.toBeUndefined();

      expect(bot.wizard.handleWizardInput).toHaveBeenCalledWith(ctx);
      expect(bot.aiRideHandler.handleTextInput).toHaveBeenCalledWith(ctx);
    });

    it('should answer callback query with a generic error when a callback handler throws', async () => {
      const failingHandler = jest.fn().mockRejectedValue(new Error('Boom'));
      const callbackCtx = {
        t: jest.fn((key) => key === 'errors.generic' ? 'Something went wrong' : key),
        answerCallbackQuery: jest.fn().mockResolvedValue({})
      };
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

      bot.botConfig.callbacks = [{ pattern: /^test$/, handler: failingHandler }];
      bot.setupCallbackQueryHandlers();

      const wrappedHandler = mockBotCallbackQuery.mock.calls.at(-1)[1];

      try {
        await wrappedHandler(callbackCtx);
      } finally {
        consoleErrorSpy.mockRestore();
      }

      expect(failingHandler).toHaveBeenCalledWith(callbackCtx);
      expect(callbackCtx.answerCallbackQuery).toHaveBeenCalledWith('Something went wrong');
    });
  });

  describe('setupCommandHandlers', () => {
    beforeEach(() => {
      bot = new Bot(storage);
    });

    it('should register all command handlers', () => {
      expect(mockBotCommand).toHaveBeenCalledWith('start', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('help', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('newride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('updateride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('cancelride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('resumeride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('deleteride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('listrides', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('planned', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('dupride', expect.any(Function));
      expect(mockBotCommand).toHaveBeenCalledWith('shareride', expect.any(Function));
    });

    it('should handle shareride in group chat without parameters', async () => {
      bot = new Bot(storage);

      // Find the shareride command handler
      const sharerideCall = mockBotCommand.mock.calls.find(call => call[0] === 'shareride');
      const sharerideHandler = sharerideCall[1];

      // Create mock context for group chat without match
      const mockCtx = {
        chat: { type: 'group' },
        match: null,
        t: jest.fn((key) => {
          if (key === 'templates.shareRideHelp') {
            return '<b>ℹ️ How to share a ride in this chat:</b>\n\nClick here to start a private chat: @botname';
          }
          return key;
        }),
        reply: jest.fn().mockResolvedValue({}),
        api: {
          getMe: jest.fn().mockResolvedValue({ username: 'testbot' })
        }
      };

      await sharerideHandler(mockCtx);

      expect(mockCtx.reply).toHaveBeenCalledWith(
        expect.stringContaining('How to share a ride in this chat'),
        { parse_mode: 'HTML' }
      );
      expect(mockCtx.reply).toHaveBeenCalledWith(
        expect.stringContaining('@testbot'),
        { parse_mode: 'HTML' }
      );
    });

    it('should process shareride normally in private chat', async () => {
      bot = new Bot(storage);

      // Verify the share ride handler is registered for all chats
      const sharerideCall = mockBotCommand.mock.calls.find(call => call[0] === 'shareride');
      expect(sharerideCall).toBeDefined();
    });

    it('should process shareride normally in group chat with parameters', async () => {
      bot = new Bot(storage);

      // Verify shareride command is registered (will work in any chat type)
      const sharerideCall = mockBotCommand.mock.calls.find(call => call[0] === 'shareride');
      expect(sharerideCall).toBeDefined();
      expect(sharerideCall[0]).toBe('shareride');
    });

    it('should only allow private chat commands in private chats', async () => {
      bot = new Bot(storage);

      // Test that commands return false/undefined in group chats
      const startCall = mockBotCommand.mock.calls.find(call => call[0] === 'start');
      const startHandler = startCall[1];

      const groupCtx = { chat: { type: 'group' } };
      const result = startHandler(groupCtx);

      expect(result).toBeFalsy();
    });

    it('should allow private chat commands in private chats', async () => {
      bot = new Bot(storage);

      // Test that commands are registered for private chats
      const startCall = mockBotCommand.mock.calls.find(call => call[0] === 'start');
      expect(startCall).toBeDefined();
      expect(startCall[0]).toBe('start');
    });

    it('should execute public command wrapper only for non-private chats', () => {
      bot = new Bot(storage);
      jest.clearAllMocks();

      const publicHandler = jest.fn();
      bot.botConfig.commands.publicOnly = [
        { command: 'pubcmd', description: 'Public test command', handler: publicHandler }
      ];

      bot.setupCommandHandlers();

      const publicCall = mockBotCommand.mock.calls.find(call => call[0] === 'pubcmd');
      expect(publicCall).toBeDefined();
      const wrappedHandler = publicCall[1];

      wrappedHandler({ chat: { type: 'private' } });
      expect(publicHandler).not.toHaveBeenCalled();

      wrappedHandler({ chat: { type: 'group' } });
      expect(publicHandler).toHaveBeenCalledTimes(1);
    });

  });

  describe('setupBotCommands', () => {
    beforeEach(() => {
      bot = new Bot(storage);
      jest.clearAllMocks();
    });

    it('should set up commands for private chats', async () => {
      await bot.setupBotCommands();

      expect(mockApiSetMyCommands).toHaveBeenCalledWith(
        expect.arrayContaining([
          { command: 'start', description: expect.any(String) },
          { command: 'help', description: expect.any(String) },
          { command: 'newride', description: expect.any(String) },
          { command: 'shareride', description: expect.any(String) }
        ]),
        { scope: { type: 'all_private_chats' } }
      );
    });

    it('should set up limited commands for group chats', async () => {
      await bot.setupBotCommands();

      expect(mockApiSetMyCommands).toHaveBeenCalledWith(
        expect.arrayContaining([
          { command: 'attach', description: expect.any(String) },
          { command: 'detach', description: expect.any(String) },
          { command: 'shareride', description: expect.any(String) }
        ]),
        { scope: { type: 'all_group_chats' } }
      );
    });

    it('should handle errors when setting up commands', async () => {
      const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const error = new Error('API error');
      mockApiSetMyCommands.mockRejectedValueOnce(error);

      await bot.setupBotCommands();

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Error setting up bot commands:',
        error
      );
      consoleErrorSpy.mockRestore();
    });

    it('should localize command descriptions using default language', async () => {
      config.i18n.defaultLanguage = 'ru';

      await bot.setupBotCommands();

      expect(mockApiSetMyCommands).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ command: 'start', description: 'Запустить бота и показать приветствие' }),
          expect.objectContaining({ command: 'shareride', description: 'Опубликовать поездку в чате' })
        ]),
        { scope: { type: 'all_private_chats' } }
      );
    });
  });

  describe('start', () => {
    let originalConfig;

    beforeEach(async () => {
      const { config } = await import('../../config.js');
      originalConfig = { ...config.bot };
      bot = new Bot(storage);
      jest.clearAllMocks();
    });

    afterEach(async () => {
      const { config } = await import('../../config.js');
      config.bot = originalConfig;
    });

    it('should start in polling mode when webhook is disabled', async () => {
      const { config } = await import('../../config.js');
      config.bot.useWebhook = false;

      await bot.start();

      expect(mockApiDeleteWebhook).toHaveBeenCalled();
      expect(mockBotStart).toHaveBeenCalled();
    });

    it('should configure bot commands before starting', async () => {
      const { config } = await import('../../config.js');
      config.bot.useWebhook = false;

      await bot.start();

      expect(mockApiSetMyCommands).toHaveBeenCalled();
      expect(mockBotStart).toHaveBeenCalled();
    });
  });
});
