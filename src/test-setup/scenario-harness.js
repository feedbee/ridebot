import { jest } from '@jest/globals';

class MockInlineKeyboard {
  constructor() {
    this.inline_keyboard = [[]];
  }

  text(label, callbackData) {
    const lastRow = this.inline_keyboard[this.inline_keyboard.length - 1];
    lastRow.push({ text: label, callback_data: callbackData });
    return this;
  }

  url(label, url) {
    const lastRow = this.inline_keyboard[this.inline_keyboard.length - 1];
    lastRow.push({ text: label, url });
    return this;
  }

  row() {
    this.inline_keyboard.push([]);
    return this;
  }
}

class MockKeyboard {
  constructor() {
    this.keyboard = [[]];
  }

  text(label) {
    this.keyboard[this.keyboard.length - 1].push({ text: label });
    return this;
  }

  row() {
    this.keyboard.push([]);
    return this;
  }

  persistent(isEnabled = true) {
    this.is_persistent = isEnabled;
    return this;
  }

  resized(isEnabled = true) {
    this.resize_keyboard = isEnabled;
    return this;
  }

  placeholder(value) {
    this.input_field_placeholder = value;
    return this;
  }
}

class MockInputFile {
  constructor(data, filename) {
    this.data = data;
    this.filename = filename;
  }
}

function createMockGrammyRuntime() {
  const middlewares = [];
  const commands = new Map();
  const callbacks = [];
  const messageTextHandlers = [];
  const richMessageHandlers = [];

  const botApi = {
    setMyCommands: jest.fn().mockResolvedValue(true),
    getMe: jest.fn().mockResolvedValue({ username: 'testbot' }),
    deleteWebhook: jest.fn().mockResolvedValue(true),
    setWebhook: jest.fn().mockResolvedValue(true),
  };

  const botInstance = {
    api: botApi,
    start: jest.fn(),
    use: jest.fn((middleware) => {
      middlewares.push(middleware);
      return botInstance;
    }),
    command: jest.fn((command, handler) => {
      commands.set(command, handler);
      return botInstance;
    }),
    callbackQuery: jest.fn((pattern, handler) => {
      callbacks.push({ pattern, handler });
      return botInstance;
    }),
    on: jest.fn((eventName, handler) => {
      if (eventName === 'message:text') {
        messageTextHandlers.push(handler);
      } else if (eventName === 'message:rich_message') {
        richMessageHandlers.push(handler);
      }
      return botInstance;
    }),
  };

  return {
    middlewares,
    commands,
    callbacks,
    messageTextHandlers,
    richMessageHandlers,
    botApi,
    botInstance,
  };
}

function cloneRegex(regex) {
  return new RegExp(regex.source, regex.flags);
}

export async function createScenarioHarness() {
  process.env.BOT_TOKEN = process.env.BOT_TOKEN || 'test-token';
  jest.resetModules();

  const runtime = createMockGrammyRuntime();

  await jest.unstable_mockModule('grammy', async () => ({
    Bot: jest.fn().mockImplementation(() => runtime.botInstance),
    InlineKeyboard: MockInlineKeyboard,
    Keyboard: MockKeyboard,
    InputFile: MockInputFile,
    webhookCallback: jest.fn(),
  }));

  const { Bot } = await import('../core/Bot.js');
  const { MemoryStorage } = await import('../storage/memory.js');

  const storage = new MemoryStorage();
  const bot = new Bot(storage);

  const outbox = {
    replies: [],
    edits: [],
    callbackAnswers: [],
    deletes: [],
    documents: [],
  };

  let nextMessageId = 1000;

  const createCtx = ({
    chat = { id: 100, type: 'private' },
    from = { id: 200, first_name: 'Test', last_name: 'User', username: 'testuser' },
    text = '',
    callbackData = null,
    message = null,
  } = {}) => {
    const baseMessage = message || {
      message_id: nextMessageId++,
      text,
      chat,
      from,
    };

    const ctx = {
      chat,
      from,
      me: { id: 0, is_bot: true, username: 'testbot' },
      message: callbackData ? undefined : baseMessage,
      callbackQuery: callbackData ? {
        id: `cb-${nextMessageId++}`,
        data: callbackData,
        from,
        message: message || {
          message_id: nextMessageId++,
          text: '',
          chat,
          from,
        },
      } : undefined,
      match: null,
      reply: jest.fn(async (replyText, options = {}) => {
        const sentMessage = {
          message_id: nextMessageId++,
          text: replyText,
          chat,
          from: { id: 0, is_bot: true, username: 'testbot' },
          options,
        };
        outbox.replies.push({
          chatId: chat.id,
          messageId: sentMessage.message_id,
          text: replyText,
          options,
        });
        return sentMessage;
      }),
      replyWithHTML: jest.fn(async (replyText, options = {}) => ctx.reply(replyText, { ...options, parse_mode: 'HTML' })),
      replyWithRichMessage: jest.fn(async (richMessage, options = {}) => {
        const displayText = richMessage.html || richMessage.markdown || '';
        const sentMessage = {
          message_id: nextMessageId++,
          rich_message: richMessage,
          chat,
          from: { id: 0, is_bot: true, username: 'testbot' },
          options,
        };
        outbox.replies.push({
          chatId: chat.id,
          messageId: sentMessage.message_id,
          text: displayText,
          richMessage,
          options,
        });
        return sentMessage;
      }),
      editMessageText: jest.fn(async (replyText, options = {}) => {
        const richMessage = typeof replyText === 'object' ? replyText : null;
        outbox.edits.push({
          via: 'ctx.editMessageText',
          chatId: chat.id,
          messageId: ctx.callbackQuery?.message?.message_id,
          text: richMessage?.html || richMessage?.markdown || replyText,
          richMessage,
          options,
        });
        return {};
      }),
      editMessageReplyMarkup: jest.fn().mockResolvedValue({}),
      deleteMessage: jest.fn(async () => {
        outbox.deletes.push({
          chatId: chat.id,
          messageId: ctx.callbackQuery?.message?.message_id,
        });
        return {};
      }),
      answerCallbackQuery: jest.fn(async (textArg) => {
        outbox.callbackAnswers.push({ text: textArg ?? null });
        return {};
      }),
      api: {
        sendMessage: jest.fn(async (chatId, replyText, options = {}) => {
          const sentMessage = {
            message_id: nextMessageId++,
            text: replyText,
            chat: { id: chatId },
            options,
          };
          outbox.replies.push({
            chatId,
            messageId: sentMessage.message_id,
            text: replyText,
            options,
          });
          return sentMessage;
        }),
        sendRichMessage: jest.fn(async (chatId, richMessage, options = {}) => {
          const displayText = richMessage.html || richMessage.markdown || '';
          const sentMessage = {
            message_id: nextMessageId++,
            rich_message: richMessage,
            chat: { id: chatId },
            options,
          };
          outbox.replies.push({
            chatId,
            messageId: sentMessage.message_id,
            text: displayText,
            richMessage,
            options,
          });
          return sentMessage;
        }),
        getChat: jest.fn(async () => {
          throw new Error('Chat lookup unavailable in scenario harness');
        }),
        sendDocument: jest.fn(async (chatId, document, options = {}) => {
          outbox.documents.push({ chatId, document, options });
          return { message_id: nextMessageId++, chat: { id: chatId }, document };
        }),
        editMessageText: jest.fn(async (chatId, messageId, replyText, options = {}) => {
          const richMessage = typeof replyText === 'object' ? replyText : null;
          outbox.edits.push({
            via: 'api.editMessageText',
            chatId,
            messageId,
            text: richMessage?.html || richMessage?.markdown || replyText,
            richMessage,
            options,
          });
          return {};
        }),
        editMessageReplyMarkup: jest.fn().mockResolvedValue({}),
        deleteMessage: jest.fn(async (chatId, messageId) => {
          outbox.deletes.push({ chatId, messageId });
          return {};
        }),
      },
    };

    return ctx;
  };

  const runWithMiddlewares = async (ctx, terminalHandler) => {
    let index = -1;
    const dispatch = async (cursor) => {
      if (cursor <= index) {
        throw new Error('Middleware chain invoked next() multiple times');
      }
      index = cursor;

      if (cursor === runtime.middlewares.length) {
        return terminalHandler();
      }

      const middleware = runtime.middlewares[cursor];
      return middleware(ctx, () => dispatch(cursor + 1));
    };

    return dispatch(0);
  };

  const dispatchMessage = async ({ text, chat, from, messageThreadId, replyToMessage } = {}) => {
    const effectiveChat = chat || { id: 100, type: 'private' };
    const effectiveFrom = from || { id: 200, first_name: 'Test', last_name: 'User', username: 'testuser' };
    const message = {
      message_id: nextMessageId++,
      text,
      chat: effectiveChat,
      from: effectiveFrom,
    };

    if (messageThreadId) {
      message.message_thread_id = messageThreadId;
    }
    if (replyToMessage) message.reply_to_message = replyToMessage;

    const ctx = createCtx({
      chat: effectiveChat,
      from: effectiveFrom,
      text,
      message,
    });

    const commandMatch = text.match(/^\/(\w+)(?:@\w+)?/);
    const commandName = commandMatch?.[1];
    if (commandName) {
      ctx.match = text.match(/^\/\w+(?:@\w+)?(?:[ \t]+([^\n]+))?/i)?.[1] || '';
    }

    await runWithMiddlewares(ctx, async () => {
      if (commandName && runtime.commands.has(commandName)) {
        await runtime.commands.get(commandName)(ctx);
      }

      for (const handler of runtime.messageTextHandlers) {
        await handler(ctx);
      }
    });

    return ctx;
  };

  const dispatchRichMessage = async ({ richMessage, chat, from } = {}) => {
    const effectiveChat = chat || { id: 100, type: 'private' };
    const effectiveFrom = from || { id: 200, first_name: 'Test', last_name: 'User', username: 'testuser' };
    const message = {
      message_id: nextMessageId++,
      rich_message: richMessage,
      chat: effectiveChat,
      from: effectiveFrom
    };
    const ctx = createCtx({ chat: effectiveChat, from: effectiveFrom, message });

    await runWithMiddlewares(ctx, async () => {
      for (const handler of runtime.richMessageHandlers) {
        await handler(ctx);
      }
    });

    return ctx;
  };

  const dispatchCallback = async ({ data, chat, from, message } = {}) => {
    const effectiveChat = chat || { id: 100, type: 'private' };
    const effectiveFrom = from || { id: 200, first_name: 'Test', last_name: 'User', username: 'testuser' };
    const sourceMessage = message || {
      message_id: nextMessageId++,
      text: '',
      chat: effectiveChat,
      from: { id: 0, is_bot: true, username: 'testbot' },
    };

    const ctx = createCtx({
      chat: effectiveChat,
      from: effectiveFrom,
      callbackData: data,
      message: sourceMessage,
    });

    const callbackRegistration = runtime.callbacks.find(({ pattern }) => cloneRegex(pattern).test(data));
    if (!callbackRegistration) {
      throw new Error(`No callback handler registered for ${data}`);
    }

    ctx.match = data.match(cloneRegex(callbackRegistration.pattern));

    await runWithMiddlewares(ctx, async () => {
      await callbackRegistration.handler(ctx);
    });

    return ctx;
  };

  const listRides = () => Array.from(storage.rides.values());
  const getRide = (rideId) => storage.rides.get(rideId) || null;

  return {
    bot,
    storage,
    outbox,
    runtime,
    dispatchMessage,
    dispatchRichMessage,
    dispatchCallback,
    listRides,
    getRide,
  };
}
