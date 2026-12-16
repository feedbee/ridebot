/**
 * @jest-environment node
 */

import { jest } from '@jest/globals';
import { createScenarioHarness } from '../../test-setup/scenario-harness.js';
import { t } from '../../i18n/index.js';

process.env.SUPPRESS_JEST_WARNINGS = '1';

const tr = (key, params = {}) => t('en', key, params, { fallbackLanguage: 'en' });

describe('Scenario Harness Integration', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2025-01-10T09:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('clears the coordination chat through an AI update and preserves omitted fields', async () => {
    const harness = await createScenarioHarness();
    const { AiRideService } = await import('../../services/AiRideService.js');
    const owner = { id: 42, first_name: 'Owner' };
    const chat = { id: owner.id, type: 'private' };
    const send = text => harness.dispatchMessage({ text, chat, from: owner });
    await send('/newride\ntitle: Gravel Loop\nwhen: tomorrow 11:00\ndist: 55\nchat: https://t.me/ride_test_chat');
    const [ride] = harness.listRides();
    expect(ride.chat).toBe('https://t.me/ride_test_chat');

    const parse = jest.spyOn(AiRideService.prototype, 'parseRideText').mockImplementation(async (_text, options) => ({
      params: options.isUpdate ? { chat: '-' } : {},
      error: null
    }));
    try {
      await send(`/airide #${ride.id}`);
      await send('Remove the coordination chat.');
      await harness.dispatchCallback({ data: 'airide:confirm:42:42', chat, from: owner });

      expect(harness.getRide(ride.id)).toMatchObject({
        title: ride.title, date: ride.date, distance: ride.distance, chat: ''
      });
    } finally {
      parse.mockRestore();
    }
  });

  it('preserves moderation and capacity when duplicating an own ride through commands', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Owner' };
    const guest = { id: 77, first_name: 'Guest' };
    const chat = { id: owner.id, type: 'private' };
    await harness.dispatchMessage({
      text: '/newride\ntitle: Moderated Ride\nwhen: tomorrow 11:00\nsettings.requireParticipationApproval: yes\nsettings.participantLimit: 2',
      chat, from: owner
    });
    const [original] = harness.listRides();
    await harness.dispatchMessage({
      text: `/dupride ${original.id}\nwhen: 2025-01-12T11:00:00Z`, chat, from: owner
    });
    const copy = harness.listRides().find(ride => ride.id !== original.id);
    expect(copy.settings).toMatchObject({ requireParticipationApproval: true, participantLimit: 2 });
    const announcement = harness.outbox.replies.find(reply => reply.messageId === copy.messages[0].messageId);
    expect(announcement.options.reply_markup.inline_keyboard.flat()).toContainEqual(
      expect.objectContaining({ callback_data: `apply:${copy.id}` })
    );
    await harness.dispatchCallback({
      data: `join:${copy.id}`, chat, from: guest,
      message: { message_id: announcement.messageId, chat, text: announcement.text,
        from: { id: 0, is_bot: true, username: 'testbot' } }
    });
    expect(harness.getRide(copy.id).participation.thinking).toContainEqual(
      expect.objectContaining({ userId: guest.id })
    );
    expect(harness.outbox.callbackAnswers.at(-1).text).toBe(tr('commands.participation.applicationSubmitted'));
  });

  it.each(['accept', 'reject'])('removes withdrawn and %s application messages and links the applicant', async (decision) => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Owner' };
    const guest = { id: 77, first_name: 'Guest <&>' };
    const chat = { id: 42, type: 'private' };
    await harness.dispatchMessage({ text: '/newride\ntitle: Moderated\nwhen: tomorrow 11:00\nsettings.requireParticipationApproval: yes', chat, from: owner });
    const [ride] = harness.listRides();
    const message = { message_id: ride.messages[0].messageId, chat, from: { id: 0, is_bot: true } };
    const act = (data, from = guest, callbackMessage = message) => harness.dispatchCallback({ data, from, chat, message: callbackMessage });
    await act(`apply:${ride.id}`);
    const request = harness.outbox.replies.at(-1);
    expect(request.text).toContain('<a href="tg://user?id=77">Guest &lt;&amp;&gt;</a>');
    await act(`skip:${ride.id}`);
    expect(harness.outbox.deletes).toContainEqual({ chatId: 42, messageId: request.messageId });
    await act(`apply:${ride.id}`);
    const newRequest = harness.outbox.replies.at(-1);
    expect(newRequest.messageId).not.toBe(request.messageId);
    await act(`application:${decision}:${ride.id}:77`, owner, { ...message, message_id: newRequest.messageId });
    expect(harness.outbox.deletes).toContainEqual({ chatId: 42, messageId: newRequest.messageId });
    expect(harness.getRide(ride.id).participation[decision === 'accept' ? 'joined' : 'skipped']).toContainEqual(expect.objectContaining({ userId: 77 }));
  });

  it('lists rides as a paginated Rich Message with ascending global numbering', async () => {
    const harness = await createScenarioHarness();
    const chat = { id: 42, type: 'private' };
    const user = { id: 42, first_name: 'List', username: 'listuser' };

    for (let index = 1; index <= 6; index++) {
      await harness.dispatchMessage({
        text: `/newride\ntitle: Ride ${index}\nwhen: tomorrow 1${index}:00`,
        chat,
        from: user
      });
    }

    await harness.dispatchMessage({ text: '/listrides', chat, from: user });

    const firstPage = harness.outbox.replies.at(-1);
    expect(firstPage.richMessage).toEqual(expect.objectContaining({
      html: expect.stringContaining('<ol start="1">')
    }));
    expect(firstPage.text).toContain('<h3>The Rides You Created</h3>\n<hr/>');
    expect(firstPage.text).not.toContain('<p><br></p>');
    expect(firstPage.text).toContain('<li value="1"><b>🚲 Ride 6</b>');
    expect(firstPage.text).toContain('<ul><li>📅 ');
    expect(firstPage.text).toContain('</ul><br></li>');
    expect(firstPage.text).toContain('</ul></li></ol>');
    expect(firstPage.options.reply_markup.inline_keyboard.at(-1)).toEqual([
      expect.objectContaining({ text: '✖️ Close', callback_data: 'list:close' })
    ]);

    await harness.dispatchCallback({
      data: 'list:2',
      chat,
      from: user,
      message: {
        message_id: firstPage.messageId,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    const secondPage = harness.outbox.edits.at(-1);
    expect(secondPage.richMessage).toEqual(expect.objectContaining({
      html: expect.stringContaining('<ol start="6">')
    }));
    expect(secondPage.text).toContain('<li value="6"><b>🚲 Ride 1</b>');
    expect(secondPage.text).toContain('<hr/>\n<footer>Page 2/2</footer>');

    await harness.dispatchCallback({
      data: 'list:close',
      chat,
      from: user,
      message: {
        message_id: firstPage.messageId,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    expect(harness.outbox.deletes).toContainEqual({
      chatId: chat.id,
      messageId: firstPage.messageId
    });
  });

  it('shows current planned status only when the list is requested or paged', async () => {
    const harness = await createScenarioHarness();
    const chat = { id: 43, type: 'private' };
    const user = { id: 43, first_name: 'Plan', username: 'planner' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Planned Ride\nwhen: tomorrow 10:00',
      chat,
      from: user
    });
    const [ride] = harness.listRides();

    await harness.dispatchMessage({ text: '/planned', chat, from: user });
    const joinedList = harness.outbox.replies.at(-1);
    expect(joinedList.text).toContain('Planned Ride');
    expect(joinedList.text).toContain('🙋 Joined');

    await harness.dispatchCallback({
      data: `thinking:${ride.id}`,
      chat,
      from: user,
      message: {
        message_id: ride.messages[0].messageId,
        text: 'Planned Ride',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    expect(harness.outbox.edits.some(edit => edit.messageId === joinedList.messageId)).toBe(false);

    await harness.dispatchMessage({ text: '/planned', chat, from: user });
    expect(harness.outbox.replies.at(-1).text).toContain('🤔 Thinking');

    await harness.dispatchCallback({
      data: `skip:${ride.id}`,
      chat,
      from: user,
      message: {
        message_id: ride.messages[0].messageId,
        text: 'Planned Ride',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    await harness.dispatchMessage({ text: '/planned', chat, from: user });
    expect(harness.outbox.replies.at(-1).text).toContain('You have no planned rides.');
  });

  it('sends /help as two Rich Messages with creation and management sections', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchMessage({
      text: '/help',
      chat: { id: 42, type: 'private' },
      from: { id: 42, first_name: 'Help', username: 'helpuser' }
    });

    expect(harness.outbox.replies).toHaveLength(2);
    expect(harness.outbox.replies[0].richMessage?.html).toContain('<h2>Ride Announcement Bot Help</h2>');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('</h3>\n<p>');
    expect(harness.outbox.replies[0].richMessage?.html).not.toContain('<br><br>');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('/newride');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('Ride announcement formatting');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('info: &lt;&lt;');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('&gt;&gt;');
    expect(harness.outbox.replies[1].richMessage?.html).toContain('<h2>Managing Rides</h2>');
    expect(harness.outbox.replies[1].richMessage?.html).not.toContain('<br><br>');
    expect(harness.outbox.replies[1].richMessage?.html).toContain('/settings');
    expect(harness.outbox.replies[1].richMessage?.html).toContain('<hr/>');
    expect(harness.outbox.replies.every(reply => reply.options.parse_mode == null)).toBe(true);
  });

  it('sends a persistent /start keyboard and handles its localized text actions', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchMessage({
      text: '/start',
      chat: { id: 42, type: 'private' },
      from: { id: 42, first_name: 'Start', username: 'startuser' }
    });

    expect(harness.outbox.replies).toHaveLength(1);
    const reply = harness.outbox.replies[0];
    expect(reply.richMessage?.html).toContain(
      '<img src="https://static.ridebot.valera.ws/ridebot/ride-announcement-teaser.jpg"/>'
    );
    expect(reply.richMessage?.html).toContain('<h2>Welcome to Ride Announcement Bot!</h2>');
    expect(reply.richMessage?.html).toContain('<h3>Key Features:</h3>');
    expect(reply.richMessage?.html).toContain('<h3>Quick Start:</h3>');
    expect(reply.options.reply_markup.keyboard).toEqual([
      [
        { text: '☰ Buttons' },
        { text: '➕ Create with wizard' },
        { text: '⚙️ Settings' },
        { text: '❓ Help' }
      ]
    ]);
    expect(reply.options.reply_markup).toEqual(expect.objectContaining({
      is_persistent: true,
      resize_keyboard: true
    }));

    await harness.dispatchMessage({ text: '☰ Buttons' });
    const expandedMenu = harness.outbox.replies.at(-1);
    expect(expandedMenu.text).toBe('Choose an action:');
    expect(expandedMenu.options.reply_markup.inline_keyboard).toEqual([
      [
        { text: '➕ Create with wizard', callback_data: 'main:newride' },
        { text: '🤖 Create with AI', callback_data: 'main:airide' },
        { text: '📋 Created rides', callback_data: 'main:listrides' }
      ],
      [
        { text: '🗓 Planned rides', callback_data: 'main:planned' },
        { text: '⚙️ Settings', callback_data: 'main:settings' },
        { text: '❓ Help', callback_data: 'main:help' }
      ],
      [
        { text: '✖️ Close', callback_data: 'main:close' }
      ]
    ]);

    await harness.dispatchCallback({ data: 'main:listrides' });
    expect(harness.outbox.replies.at(-1).text).toContain('You have not created any rides yet.');

    await harness.dispatchCallback({ data: 'main:planned' });
    expect(harness.outbox.replies.at(-1).text).toContain('You have no planned rides.');

    await harness.dispatchMessage({ text: '⚙️ Settings' });
    expect(harness.outbox.replies.at(-1).richMessage?.html).toContain(
      '<h3>Default settings for new rides</h3>'
    );

    const repliesBeforeHelp = harness.outbox.replies.length;
    await harness.dispatchCallback({ data: 'main:help' });
    expect(harness.outbox.replies).toHaveLength(repliesBeforeHelp + 2);

    await harness.dispatchCallback({ data: 'main:newride' });
    expect(harness.outbox.replies.at(-1).text).toContain('Please enter the ride title');
    expect(harness.outbox.replies.every(reply =>
      reply.options?.reply_markup?.remove_keyboard !== true
    )).toBe(true);

    await harness.dispatchCallback({ data: 'wizard:cancel' });
    expect(harness.outbox.replies.at(-1).options.reply_markup).toBeUndefined();

    await harness.dispatchCallback({ data: 'main:airide' });
    expect(harness.outbox.replies.at(-1).text).toContain('Describe the ride');
    await harness.dispatchCallback({ data: 'airide:cancel:200:100' });

    await harness.dispatchMessage({ text: '☰ Buttons' });
    const closeableMenu = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: 'main:close',
      message: {
        message_id: closeableMenu.messageId,
        chat: { id: 100, type: 'private' },
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    expect(harness.outbox.deletes).toContainEqual({
      chatId: 100,
      messageId: closeableMenu.messageId
    });
  });

  it('opens compact calendar options privately from an announcement link', async () => {
    const harness = await createScenarioHarness();
    const user = { id: 42, first_name: 'Calendar', username: 'calendaruser' };
    await harness.dispatchMessage({
      text: '/newride\ntitle: Calendar Ride\nwhen: tomorrow 10:00',
      chat: { id: 42, type: 'private' },
      from: user
    });
    const ride = harness.listRides()[0];
    const announcement = harness.outbox.replies[0];

    expect(announcement.text).toContain(
      `href="https://t.me/testbot?start=calendar_${ride.id}"`
    );
    expect(announcement.options.reply_markup.inline_keyboard.flat()).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `calendar:menu:${ride.id}` })
      ])
    );

    await harness.dispatchMessage({
      text: `/start calendar_${ride.id}`,
      chat: { id: 42, type: 'private' },
      from: user
    });

    const privateMenu = harness.outbox.replies.find(reply =>
      reply.chatId === 42 &&
      reply.options?.reply_markup?.inline_keyboard?.flat().some(button =>
        button.callback_data === `calendar:ics:${ride.id}`
      )
    );
    expect(privateMenu).toBeDefined();
    expect(privateMenu.options.reply_markup.inline_keyboard[0]).toHaveLength(3);
    expect(privateMenu.options.reply_markup.inline_keyboard[1]).toEqual([
      expect.objectContaining({ callback_data: 'calendar:close' })
    ]);
    expect(harness.outbox.documents).toHaveLength(0);

    await harness.dispatchCallback({
      data: `calendar:ics:${ride.id}`,
      chat: { id: 42, type: 'private' },
      from: user
    });

    expect(harness.outbox.documents).toEqual([
      expect.objectContaining({
        chatId: 42,
        document: expect.objectContaining({ filename: `ride-${ride.id}.ics` })
      })
    ]);
  });

  it('creates a ride from inline /newride params and posts the ride message', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchMessage({
      text: '/newride\ntitle: Sunrise Ride\nwhen: tomorrow 11:00\nmeet: River Park\nchat: telegram.me/sunrise_chat',
      chat: { id: 501, type: 'private' },
      from: { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' },
    });

    const rides = harness.listRides();
    expect(rides).toHaveLength(1);

    const [ride] = rides;
    expect(ride.title).toBe('Sunrise Ride');
    expect(ride.createdBy).toBe(42);
    expect(ride.meetingPoint).toBe('River Park');
    expect(ride.chat).toBe('https://t.me/sunrise_chat');
    expect(ride.messages).toHaveLength(1);
    expect(ride.participation.joined).toEqual([
      expect.objectContaining({
        userId: 42,
        username: 'alex',
        firstName: 'Alex',
        lastName: 'Rider',
      }),
    ]);

    expect(harness.outbox.replies).toHaveLength(1);
    expect(harness.outbox.replies[0].text).toContain('Sunrise Ride');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('<h3>🚲 Sunrise Ride</h3>');
    expect(harness.outbox.replies[0].richMessage?.html).toContain('<tg-time ');
    expect(harness.outbox.replies[0].richMessage?.html)
      .toContain('💬 Chat: <a href="https://t.me/sunrise_chat">Open chat</a>');
    expect(harness.outbox.replies[0].options.parse_mode).toBeUndefined();
    expect(harness.outbox.replies[0].options.reply_markup.inline_keyboard[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `join:${ride.id}` }),
        expect.objectContaining({ callback_data: `thinking:${ride.id}` }),
        expect.objectContaining({ callback_data: `skip:${ride.id}` }),
      ])
    );
    expect(harness.outbox.replies[0].options.reply_markup.inline_keyboard[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `rideowner:update:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:duplicate:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:delete:${ride.id}` }),
      ])
    );
    expect(harness.outbox.replies[0].options.reply_markup.inline_keyboard[2]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `rideowner:cancel:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:participants:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:settings:${ride.id}` }),
      ])
    );
  });

  it('creates and renders a ride from a formatted Rich Message command', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchRichMessage({
      richMessage: {
        blocks: [
          { type: 'paragraph', text: { type: 'bot_command', bot_command: '/newride', text: '/newride' } },
          { type: 'paragraph', text: 'title: Rich Ride' },
          { type: 'paragraph', text: 'when: tomorrow 11:00' },
          { type: 'paragraph', text: ['meet: River ', { type: 'bold', text: 'Gate' }] }
        ]
      },
      chat: { id: 502, type: 'private' },
      from: { id: 43, first_name: 'Rich', last_name: 'Rider', username: 'richrider' }
    });

    const [ride] = harness.listRides();
    expect(ride.meetingPoint).toBe('River Gate');
    expect(ride.meetingPointHtml).toBe('River <b>Gate</b>');
    expect(harness.outbox.replies[0].richMessage.html).toContain('River <b>Gate</b>');
  });

  it('publishes multiple starting points as a list with command formatting', async () => {
    const harness = await createScenarioHarness();
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bot_command', text: '/newride' } },
      { type: 'paragraph', text: 'title: Rich ride' },
      { type: 'paragraph', text: 'when: tomorrow 11:00' },
      { type: 'paragraph', text: ['meet: ', { type: 'bold', text: 'Park' }] },
      { type: 'paragraph', text: 'meet: Station' }
    ] } });

    expect(harness.listRides()[0]?.meetingPoints).toEqual(['Park', 'Station']);
    expect(harness.outbox.replies[0]?.richMessage?.html)
      .toContain('</p><ul><li>S1: <b>Park</b></li><li>S2: Station</li></ul>');
  });

  it('preserves formatting from a Rich Message sent during an AI ride dialog', async () => {
    const harness = await createScenarioHarness();
    const parseRideText = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({
        params: { title: 'AI Ride', when: 'tomorrow 11:00', meet: 'River Gate' },
        error: null
      });

    await harness.dispatchMessage({ text: '/airide' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: ['Meet at ', { type: 'bold', text: 'River Gate' }] }
    ] } });

    expect(parseRideText).toHaveBeenCalledTimes(1);
    expect(harness.outbox.replies.at(-1).richMessage?.html).toContain('<b>River Gate</b>');
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });

    expect(harness.listRides()).toHaveLength(1);
    expect(harness.listRides()[0]).toMatchObject({
      meetingPoint: 'River Gate', meetingPointHtml: '<b>River Gate</b>'
    });
    expect(harness.outbox.replies.some(reply =>
      reply.richMessage?.html.includes('<b>River Gate</b>') && reply.richMessage.html.includes('#Ride')
    )).toBe(true);
  });

  it('uses the exact Telegram start tag when AI omits its date', async () => {
    const harness = await createScenarioHarness();
    const date = '2025-01-11T17:00:41.000Z';
    const unixTime = Date.parse(date) / 1000;
    const parse = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({ params: { title: 'Tagged start' }, error: null });

    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bot_command', text: '/airide' } },
      { type: 'paragraph', text: 'Tagged start' },
      { type: 'paragraph', text: ['📅 Когда: ', { type: 'date_time', text: 'сб, 11 янв. в 18:00', unix_time: unixTime }] }
    ] } });

    expect(parse.mock.calls[0][1].telegramDates).toEqual([
      expect.objectContaining({ iso: date, explicit: true })
    ]);
    expect(harness.outbox.replies.at(-1).richMessage.html).toContain(`<tg-time unix="${unixTime}">`);
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0].date.toISOString()).toBe(date);
  });

  it.each(['quote', 'paragraph'])('keeps a tagged date in a selected notes %s separate from the requested start', async kind => {
    const harness = await createScenarioHarness();
    const start = '2025-01-11T17:00:00.000Z';
    const quotedTime = Date.parse('2025-01-12T19:00:00.000Z') / 1000;
    const parse = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({ params: {
        title: 'Ride', when: start, info: 'When: Sunday at 20:00',
        infoSource: { message: 1, first: 2, last: 2 }
      }, error: null });

    const paragraph = {
      type: 'paragraph', text: ['When: ', { type: 'date_time', text: 'Sunday at 20:00', unix_time: quotedTime }]
    };
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: [{ type: 'bot_command', text: '/airide' }, ' Start Saturday at 18:00. Keep the quote in the notes.'] },
      kind === 'quote' ? { type: 'blockquote', blocks: [paragraph] } : paragraph
    ] } });

    if (kind === 'quote') expect(parse.mock.calls[0][1].telegramDates).toBeUndefined();
    const preview = harness.outbox.replies.at(-1).richMessage.html;
    expect(preview).toContain(`<tg-time unix="${Date.parse(start) / 1000}">`);
    expect(preview).toContain(`<p>When: <tg-time unix="${quotedTime}">`);
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0].date.toISOString()).toBe(start);
  });

  it('retains the selected tag across edits and lets a later plain date replace it', async () => {
    const harness = await createScenarioHarness();
    const first = '2025-01-11T17:00:41.000Z';
    const corrected = '2025-01-12T17:00:42.000Z';
    const tag = iso => ({ type: 'date_time', text: 'Start time', unix_time: Date.parse(iso) / 1000 });
    jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValueOnce({ params: { title: 'Ride', when: '2025-01-11T17:00:00.000Z' }, error: null })
      .mockResolvedValueOnce({ params: { title: 'Ride', meet: 'Park' }, error: null })
      .mockResolvedValueOnce({ params: { title: 'Ride', when: first }, error: null })
      .mockResolvedValueOnce({ params: { title: 'Ride', when: '2025-01-13T17:00:00.000Z' }, error: null });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bot_command', text: '/airide' } },
      { type: 'paragraph', text: ['When: ', tag(first)] }
    ] } });
    const previewHas = iso => expect(
      (harness.outbox.edits.at(-1) || harness.outbox.replies.at(-1)).richMessage.html
    ).toContain(`<tg-time unix="${Date.parse(iso) / 1000}">`);
    previewHas(first);
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: ['Meet in the park. RSVP by ', tag('2025-01-10T17:00:00.000Z')] }
    ] } });
    previewHas(first);
    await harness.dispatchRichMessage({ richMessage: { blocks: [{ type: 'paragraph', text: tag(corrected) }] } });
    previewHas(corrected);
    await harness.dispatchMessage({ text: 'Move it to Monday at 18:00' });
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0].date.toISOString()).toBe('2025-01-13T17:00:00.000Z');
  });

  it('takes a standalone native date tag as the wizard start time', async () => {
    const harness = await createScenarioHarness();
    const date = '2025-01-11T17:00:41.000Z';
    await harness.dispatchMessage({ text: '/newride' });
    await harness.dispatchMessage({ text: 'Ride with a tagged date' });
    await harness.dispatchCallback({ data: 'wizard:skip' });
    await harness.dispatchCallback({ data: 'wizard:skip' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'date_time', text: 'Saturday', unix_time: Date.parse(date) / 1000 } }
    ] } });

    const state = harness.bot.wizard.wizardStates.get('200:100');
    expect(state.step).toBe('route');
    expect(state.data.datetime.toISOString()).toBe(date);
  });

  it('explains an invalid AI date before confirmation and accepts a correction', async () => {
    const harness = await createScenarioHarness();
    jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValueOnce({ params: { title: 'Ride', when: 'tomorrow' }, error: null })
      .mockResolvedValueOnce({ params: { title: 'Ride', when: 'tomorrow 11:00' }, error: null });
    await harness.dispatchMessage({ text: '/airide Ride tomorrow' });
    expect(harness.outbox.replies.at(-1).text).toContain("couldn't understand that date/time format");
    expect(harness.listRides()).toHaveLength(0);

    await harness.dispatchMessage({ text: 'At 11:00' });
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()).toHaveLength(1);
  });

  it('copies original Rich Text notes selected by AI, including blocks with no plain equivalent', async () => {
    const harness = await createScenarioHarness();
    const parse = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({
        params: {
          title: 'AI Ride', when: 'tomorrow 11:00', info: 'Paraphrased notes',
          infoSource: { message: 1, first: 2, last: 4 }
        },
        error: null
      });

    await harness.dispatchMessage({ text: '/airide' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: 'Create a ride tomorrow at 11:00 with these notes' },
      { type: 'blockquote', blocks: [{ type: 'paragraph', text: 'Ride safely' }] },
      { type: 'mathematical_expression', expression: 'v = x^2' },
      { type: 'photo', photo: [{ file_id: 'photo_file_123' }] }
    ] } });

    expect(parse.mock.calls[0][1].richSources.map(block => block.kind))
      .toEqual(['paragraph', 'blockquote', 'mathematical_expression', 'photo']);
    const preview = harness.outbox.replies.at(-1).richMessage;
    expect(preview.html).toContain('<blockquote><p>Ride safely</p></blockquote>');
    expect(preview.html).toContain('<tg-math-block>v = x^2</tg-math-block>');
    expect(preview.media[0].media.media).toBe('photo_file_123');
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0].additionalInfo).toBe('Ride safely\nv = x^2\n📷');
    expect(harness.outbox.replies.at(-1).richMessage.media).toEqual(preview.media);
  });

  it.each([undefined, { message: 20, first: 1, last: 1 }])(
    'does not attach a photo when AI extracts only the caption (%j)',
    async infoSource => {
      const harness = await createScenarioHarness();
      jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText').mockResolvedValue({
        params: { title: 'AI Ride', when: 'tomorrow 11:00', info: 'Meet at the bridge', infoSource },
        error: null
      });

      await harness.dispatchMessage({ text: '/airide' });
      await harness.dispatchRichMessage({ richMessage: { blocks: [
        { type: 'paragraph', text: 'Use only the photo caption.' },
        { type: 'photo', photo: [{ file_id: 'photo_file_123' }], caption: { text: 'Meet at the bridge' } }
      ] } });

      const preview = harness.outbox.replies.at(-1).richMessage;
      expect(preview.html).toContain('Meet at the bridge');
      expect(preview.media).toBeUndefined();
      await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
      expect(harness.outbox.replies.at(-1).richMessage.media).toBeUndefined();
    }
  );

  it('keeps the plain AI flow on its original request format and ignores invalid note references', async () => {
    const harness = await createScenarioHarness();
    const parse = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({
        params: {
          title: 'AI Ride', when: 'tomorrow 11:00', info: 'Bring lights',
          infoSource: { message: 1, first: 1, last: 2 }
        },
        error: null
      });

    await harness.dispatchMessage({ text: '/airide' });
    await harness.dispatchMessage({ text: 'Ride tomorrow at 11:00. Bring lights.' });
    expect(parse).toHaveBeenCalledWith('', {
      isUpdate: false, dialogMessages: ['Ride tomorrow at 11:00. Bring lights.']
    });
    expect(harness.outbox.replies.at(-1).richMessage.html).toContain('Bring lights');
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0].additionalInfo).toBe('Bring lights');
  });

  it('does not replace a newer AI preview with a late response from an earlier message', async () => {
    const harness = await createScenarioHarness();
    let finishEarlier;
    const earlier = new Promise(resolve => { finishEarlier = resolve; });
    let markStarted;
    const started = new Promise(resolve => { markStarted = resolve; });
    jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockImplementationOnce(() => {
        markStarted();
        return earlier;
      })
      .mockResolvedValueOnce({ params: { title: 'Newer ride', when: 'tomorrow 11:00' }, error: null });

    await harness.dispatchMessage({ text: '/airide' });
    const pending = harness.dispatchMessage({ text: 'Earlier ride' });
    await started;
    await harness.dispatchMessage({ text: 'Newer ride' });
    finishEarlier({ params: { title: 'Earlier ride', when: 'tomorrow 11:00' }, error: null });
    await pending;

    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.listRides()[0]?.title).toBe('Newer ride');
  });

  it('keeps a Rich Message in the wizard when an AI dialog is also open', async () => {
    const harness = await createScenarioHarness();
    const parseRideText = jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText');
    await harness.dispatchMessage({ text: '/airide' });
    await harness.dispatchMessage({ text: '/newride' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: 'Wizard title' }
    ] } });

    expect(harness.bot.wizard.wizardStates.get('200:100')?.data.title).toBe('Wizard title');
    expect(parseRideText).not.toHaveBeenCalled();
  });

  it('updates a ride from a Rich AI command and keeps formatting on untouched fields', async () => {
    const harness = await createScenarioHarness();
    const ride = await harness.storage.createRide({
      title: 'AI Ride', date: new Date('2025-01-11T11:00:00Z'), createdBy: 200,
      meetingPoint: 'Old gate', meetingPointHtml: '<i>Old gate</i>',
      additionalInfo: 'Bring lights', additionalInfoHtml: '<p><b>Bring lights</b></p>'
    });
    jest.spyOn(harness.bot.aiRideHandler.aiRideService, 'parseRideText')
      .mockResolvedValue({ params: { meet: 'South Gate' }, error: null });

    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: [
        { type: 'bot_command', text: '/airide' }, ` #${ride.id} Meet at `,
        { type: 'underline', text: 'South Gate' }
      ] }
    ] } });

    expect(harness.outbox.replies.at(-1).richMessage?.html).toContain('<u>South Gate</u>');
    expect(harness.outbox.replies.at(-1).richMessage?.html).toContain('<b>Bring lights</b>');
    await harness.dispatchCallback({ data: 'airide:confirm:200:100' });
    expect(harness.getRide(ride.id)).toMatchObject({
      meetingPoint: 'South Gate', meetingPointHtml: '<u>South Gate</u>',
      additionalInfoHtml: '<p><b>Bring lights</b></p>'
    });
  });

  it('truncates the wizard prompt when revisiting a long unformatted title', async () => {
    const harness = await createScenarioHarness();
    const title = 'T'.repeat(5000);
    await harness.dispatchMessage({ text: '/newride' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: title }
    ] } });
    await harness.dispatchCallback({ data: 'wizard:back' });

    const prompt = harness.outbox.edits.at(-1).richMessage.html;
    expect(prompt).not.toContain(title);
    expect(prompt).toContain('T'.repeat(3900));
    expect(harness.bot.wizard.wizardStates.get('200:100').data.title).toBe(title);
  });

  it('retains native blocks in a multiline parameter, including a delimiter inside code', async () => {
    const harness = await createScenarioHarness();
    const notes = [
      { type: 'pre', text: 'first\n>>\nlast' },
      { type: 'photo', photo: [{ file_id: 'photo_file_123' }] }
    ];
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bot_command', text: '/newride' } },
      { type: 'paragraph', text: 'title: Rich ride' },
      { type: 'paragraph', text: 'when: tomorrow 11:00' },
      { type: 'paragraph', text: 'info: <<' },
      ...notes,
      { type: 'paragraph', text: '>>' },
      { type: 'paragraph', text: 'dist: 35' }
    ] } });

    const [ride] = harness.listRides();
    expect(ride).toMatchObject({ additionalInfo: 'first\n>>\nlast\n📷', distance: 35 });
    expect(harness.outbox.replies.find(reply => reply.richMessage?.media)?.richMessage.media[0].media.media)
      .toBe('photo_file_123');

    await harness.dispatchMessage({ text: `/updateride #${ride.id}\ninfo: <<\nno closing marker` });
    expect(harness.outbox.replies.at(-1).text).toContain('Close the multiline value for info');
    expect(harness.getRide(ride.id).additionalInfo).toBe(ride.additionalInfo);

    await harness.dispatchMessage({ text: `/dupride #${ride.id}\ntitle: <<\nRide copy\nfor Sunday\n>>` });
    expect(harness.listRides()[1]).toMatchObject({ title: 'Ride copy\nfor Sunday', additionalInfo: ride.additionalInfo });

    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bot_command', text: '/updateride' } },
      { type: 'paragraph', text: 'info: <<' },
      { type: 'blockquote', blocks: [{ type: 'paragraph', text: 'New notes' }] },
      { type: 'paragraph', text: '>>' },
      { type: 'paragraph', text: `id: ${ride.id}` }
    ] } });
    expect(harness.getRide(ride.id)).toMatchObject({
      additionalInfo: 'New notes', additionalInfoHtml: '<blockquote><p>New notes</p></blockquote>'
    });
  });

  it('keeps the previous wizard value after an unsupported Rich Message without text', async () => {
    const harness = await createScenarioHarness();
    await harness.dispatchMessage({ text: '/newride' });
    await harness.dispatchMessage({ text: 'Wizard Ride' });
    await harness.dispatchCallback({ data: 'wizard:category:road' });
    await harness.dispatchCallback({ data: 'wizard:skip' });
    await harness.dispatchMessage({ text: 'tomorrow 11:00' });
    for (let step = 0; step < 7; step++) {
      await harness.dispatchCallback({ data: 'wizard:skip' });
    }

    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bold', text: 'Bring lights' } }
    ] } });
    await harness.dispatchCallback({ data: 'wizard:back' });
    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'video', video: { file_id: 'unsupported-video' } }
    ] } });

    const state = harness.bot.wizard.wizardStates.get('200:100');
    expect(state.step).toBe('info');
    expect(state.data).toMatchObject({
      additionalInfo: 'Bring lights', additionalInfoHtml: '<p><b>Bring lights</b></p>'
    });

    await harness.dispatchRichMessage({ richMessage: { blocks: [
      { type: 'paragraph', text: { type: 'bold', text: 'Bring lights' } },
      { type: 'blockquote', blocks: [
        { type: 'photo', photo: [{ file_id: 'photo_file_123' }] }
      ] }
    ] } });
    await harness.dispatchCallback({ data: 'wizard:confirm' });

    const [ride] = harness.listRides();
    const announcement = harness.outbox.replies.find(reply => reply.richMessage?.html.includes('#Ride'));
    expect(announcement?.richMessage.media).toEqual([
      expect.objectContaining({ media: { type: 'photo', media: 'photo_file_123' } })
    ]);

    await harness.dispatchCallback({ data: `join:${ride.id}`, from: { id: 201, first_name: 'Guest' } });
    const update = harness.outbox.edits.findLast(edit => edit.richMessage?.html.includes('#Ride'));
    expect(update?.richMessage.media).toEqual(announcement.richMessage.media);
  });

  it('creates and renders independent average and cruising speeds', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchMessage({
      text: '/newride\ntitle: Two Speeds\nwhen: tomorrow 11:00\nspeed: 24\ncruisingSpeed: 28-30',
      chat: { id: 501, type: 'private' },
      from: { id: 42, first_name: 'Alex', username: 'alex' }
    });

    const [ride] = harness.listRides();
    expect(ride).toMatchObject({
      speedMin: 24,
      speedMax: 24,
      cruisingSpeedMin: 28,
      cruisingSpeedMax: 30
    });
    const message = harness.outbox.replies[0].text;
    expect(message).toContain('⚡ Average moving speed: ~24 km/h');
    expect(message).toContain('🛣️ Cruising speed: 28-30 km/h');
    expect(message.indexOf('Average moving speed')).toBeLessThan(message.indexOf('Cruising speed'));
  });

  it('keeps repeated /shareride announcements bounded and synchronizes retained messages', async () => {
    const originalLimit = process.env.MAX_RIDE_MESSAGES_PER_CHAT_THREAD;
    process.env.MAX_RIDE_MESSAGES_PER_CHAT_THREAD = '2';

    try {
      const harness = await createScenarioHarness();
      const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
      const guest = { id: 43, first_name: 'Sam', last_name: 'Guest', username: 'sam' };
      const chat = { id: 501, type: 'private' };

      await harness.dispatchMessage({
        text: '/newride\ntitle: Repeat Ride\nwhen: tomorrow 11:00',
        chat,
        from: owner,
      });

      const [createdRide] = harness.listRides();
      const oldestMessageId = createdRide.messages[0].messageId;

      await harness.dispatchMessage({ text: `/shareride ${createdRide.id}`, chat, from: owner });
      expect(harness.getRide(createdRide.id).messages).toHaveLength(2);
      expect(harness.outbox.deletes).toEqual([]);

      await harness.dispatchMessage({ text: `/shareride ${createdRide.id}`, chat, from: owner });

      const retainedRide = harness.getRide(createdRide.id);
      const retainedMessageIds = retainedRide.messages.map(message => message.messageId);
      expect(harness.outbox.deletes).toEqual([{ chatId: chat.id, messageId: oldestMessageId }]);
      expect(retainedRide.messages).toHaveLength(2);
      expect(retainedMessageIds).not.toContain(oldestMessageId);

      await harness.dispatchCallback({
        data: `join:${createdRide.id}`,
        chat,
        from: guest,
        message: {
          message_id: retainedMessageIds[0],
          text: 'Repeat Ride',
          chat,
          from: { id: 0, is_bot: true, username: 'testbot' },
        },
      });

      const synchronizedMessageIds = harness.outbox.edits
        .filter(edit => edit.via === 'api.editMessageText')
        .map(edit => edit.messageId);
      expect(synchronizedMessageIds).toEqual(expect.arrayContaining(retainedMessageIds));
    } finally {
      if (originalLimit === undefined) {
        delete process.env.MAX_RIDE_MESSAGES_PER_CHAT_THREAD;
      } else {
        process.env.MAX_RIDE_MESSAGES_PER_CHAT_THREAD = originalLimit;
      }
    }
  });

  it('starts the update wizard from creator owner button callback', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
    const chat = { id: 501, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Sunrise Ride\nwhen: tomorrow 11:00',
      chat,
      from: owner,
    });

    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchCallback({
      data: `rideowner:update:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: harness.outbox.replies[0].text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.outbox.replies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chatId: chat.id,
          richMessage: expect.objectContaining({
            html: expect.stringContaining('<p>Current value: Sunrise Ride</p>')
          }),
        }),
      ])
    );
    expect(harness.outbox.callbackAnswers).toContainEqual({ text: null });
  });

  it('changes the matching list and numbered button from unpublished to published', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex' };
    const privateChat = { id: 42, type: 'private' };
    const groupChat = { id: -1001234567890, type: 'supergroup', title: 'Alex Chat', username: 'alex_chat' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Old Announcement\nwhen: tomorrow 11:00',
      chat: privateChat, from: owner,
    });
    const [oldRide] = harness.listRides();
    await harness.dispatchMessage({ text: `/shareride ${oldRide.id}`, chat: groupChat, from: owner });
    await harness.dispatchMessage({
      text: '/newride\ntitle: Fresh Announcement\nwhen: tomorrow 12:00',
      chat: privateChat, from: owner,
    });
    const freshRide = harness.listRides().find(ride => ride.id !== oldRide.id);
    const privateMessage = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: `rideowner:publish:${freshRide.id}`, chat: privateChat, from: owner,
      message: { message_id: privateMessage.messageId, text: privateMessage.text, chat: privateChat },
    });
    const menu = harness.outbox.replies.at(-1);
    expect(menu.text).toContain('<li>❌ <a href="https://t.me/alex_chat">Alex Chat</a></li>');
    const button = menu.options.reply_markup.inline_keyboard[0][0];
    expect(button.text).toBe('❌ 1');
    await harness.dispatchCallback({
      data: button.callback_data, chat: privateChat, from: owner,
      message: { message_id: menu.messageId, text: menu.text, chat: privateChat },
    });
    const updatedMenu = harness.outbox.edits.at(-1);
    expect(updatedMenu.text).toContain('<li>✅ <a href="https://t.me/alex_chat">Alex Chat</a></li>');
    expect(updatedMenu.text).toContain('<ul><li>✅ Alex Chat ');
    expect(updatedMenu.options.reply_markup.inline_keyboard[0][0].text).toBe('✅ 1');
    expect(harness.outbox.replies.at(-1).text).toContain('Fresh Announcement');
    expect(harness.getRide(freshRide.id).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ chatId: groupChat.id, isForCreator: false })
    ]));
  });

  it('publishes a creator ride from the numbered recent-destinations menu', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
    const privateChat = { id: 42, type: 'private' };
    const forumChat = {
      id: -1001234567890,
      type: 'supergroup',
      title: 'Cyclists Forum',
      username: 'cyclists_forum'
    };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Publish Me\nwhen: tomorrow 11:00',
      chat: privateChat,
      from: owner,
    });
    const [ride] = harness.listRides();
    const privateRideMessage = harness.outbox.replies[0];

    await harness.dispatchMessage({
      text: `/shareride ${ride.id}`,
      chat: forumChat,
      from: owner,
      messageThreadId: 77,
    });
    expect(harness.getRide(ride.id).messages).toEqual(expect.arrayContaining([
      expect.objectContaining({
        chatId: forumChat.id,
        messageThreadId: 77,
        chatTitle: forumChat.title,
        publishedBy: owner.id
      })
    ]));

    await harness.dispatchCallback({
      data: `rideowner:publish:${ride.id}`,
      chat: privateChat,
      from: owner,
      message: {
        message_id: privateRideMessage.messageId,
        text: privateRideMessage.text,
        chat: privateChat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    const destinationMenu = harness.outbox.replies.at(-1);
    expect(destinationMenu.text).toContain(
      '✅ <a href="https://t.me/cyclists_forum/77">Cyclists Forum / Thread #77</a>'
    );
    expect(destinationMenu.options.reply_markup.inline_keyboard).toEqual([
      [expect.objectContaining({
          text: '✅ 1',
          callback_data: `ridepublish:${ride.id}:${forumChat.id}:77`
      })],
      [expect.objectContaining({ callback_data: 'ridepublish:close' })]
    ]);

    await harness.dispatchCallback({
      data: `ridepublish:${ride.id}:${forumChat.id}:77`,
      chat: privateChat,
      from: owner,
      message: {
        message_id: destinationMenu.messageId,
        text: destinationMenu.text,
        chat: privateChat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    const forumAnnouncements = harness.outbox.replies.filter(reply => reply.chatId === forumChat.id);
    expect(forumAnnouncements).toHaveLength(2);
    expect(forumAnnouncements.at(-1).options.message_thread_id).toBe(77);
    expect(harness.outbox.deletes).not.toContainEqual({
      chatId: privateChat.id,
      messageId: destinationMenu.messageId
    });
    expect(harness.outbox.edits.at(-1)).toEqual(expect.objectContaining({
      chatId: privateChat.id,
      messageId: destinationMenu.messageId,
      text: expect.stringContaining('>[2]</a>')
    }));
  });

  it('shows participants list and swaps cancel button to resume after owner callback cancellation', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 88, first_name: 'Ira', last_name: 'Owner', username: 'ira' };
    const guest = { id: 99, first_name: 'Sam', last_name: 'Guest', username: 'sam' };
    const chat = { id: 1201, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Owner Ride\nwhen: tomorrow 08:00',
      chat,
      from: owner,
    });

    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchCallback({
      data: `join:${ride.id}`,
      chat,
      from: guest,
      message: {
        message_id: trackedMessage.messageId,
        text: harness.outbox.replies[0].text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    await harness.dispatchCallback({
      data: `rideowner:participants:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: harness.outbox.replies[0].text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.outbox.replies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chatId: chat.id,
          text: expect.stringContaining('Sam Guest (@sam)'),
        }),
      ])
    );

    await harness.dispatchCallback({
      data: `rideowner:cancel:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: harness.outbox.replies[0].text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    const latestEdit = harness.outbox.edits[harness.outbox.edits.length - 1];
    expect(latestEdit.options.reply_markup.inline_keyboard[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `rideowner:update:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:duplicate:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:delete:${ride.id}` }),
      ])
    );
    expect(latestEdit.options.reply_markup.inline_keyboard[1]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `rideowner:resume:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:participants:${ride.id}` }),
        expect.objectContaining({ callback_data: `rideowner:settings:${ride.id}` }),
      ])
    );
  });

  it('handles a join callback through real bot wiring and updates the stored ride message', async () => {
    const harness = await createScenarioHarness();

    await harness.dispatchMessage({
      text: '/newride\ntitle: Coffee Ride\nwhen: tomorrow 08:30',
      chat: { id: 777, type: 'private' },
      from: { id: 10, first_name: 'Mila', last_name: 'Owner', username: 'mila' },
    });

    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchCallback({
      data: `join:${ride.id}`,
      chat: { id: 777, type: 'private' },
      from: { id: 99, first_name: 'Sam', last_name: 'Guest', username: 'sam' },
      message: {
        message_id: trackedMessage.messageId,
        text: harness.outbox.replies[0].text,
        chat: { id: trackedMessage.chatId, type: 'private' },
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    const updatedRide = harness.getRide(ride.id);
    expect(updatedRide.participation.joined).toHaveLength(2);
    expect(updatedRide.participation.joined).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: 10,
          username: 'mila',
          firstName: 'Mila',
          lastName: 'Owner',
        }),
        expect.objectContaining({
          userId: 99,
          username: 'sam',
          firstName: 'Sam',
          lastName: 'Guest',
        }),
      ])
    );

    expect(harness.outbox.edits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          via: 'api.editMessageText',
          chatId: trackedMessage.chatId,
          messageId: trackedMessage.messageId,
          text: expect.stringContaining('Sam'),
        }),
      ])
    );
    expect(harness.outbox.callbackAnswers).toContainEqual({
      text: 'You have joined the ride!',
    });
  });

  it('supports create, update, cancel, and resume through real command wiring', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 55, first_name: 'Nina', last_name: 'Owner', username: 'nina' };
    const chat = { id: 808, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Tempo Ride\nwhen: tomorrow 07:30\nmeet: City Hall',
      chat,
      from: owner,
    });

    let [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchMessage({
      text: `/updateride #${ride.id}\ntitle: Tempo Ride Updated\nmeet: North Gate`,
      chat,
      from: owner,
    });

    ride = harness.getRide(ride.id);
    expect(ride.title).toBe('Tempo Ride Updated');
    expect(ride.meetingPoint).toBe('North Gate');
    expect(harness.outbox.edits).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          via: 'api.editMessageText',
          chatId: trackedMessage.chatId,
          messageId: trackedMessage.messageId,
          text: expect.stringContaining('Tempo Ride Updated'),
        }),
      ])
    );
    expect(harness.outbox.replies).toContainEqual(
      expect.objectContaining({
        chatId: chat.id,
        text: tr('commands.common.rideActionUpdatedMessages', {
          action: tr('commands.common.actions.updated'),
          count: 1,
        }),
      })
    );

    await harness.dispatchMessage({
      text: `/cancelride #${ride.id}`,
      chat,
      from: owner,
    });

    ride = harness.getRide(ride.id);
    expect(ride.cancelled).toBe(true);
    expect(harness.outbox.replies).toContainEqual(
      expect.objectContaining({
        chatId: chat.id,
        text: tr('commands.common.rideActionUpdatedMessages', {
          action: tr('commands.common.actions.cancelled'),
          count: 1,
        }),
      })
    );

    await harness.dispatchMessage({
      text: `/resumeride #${ride.id}`,
      chat,
      from: owner,
    });

    ride = harness.getRide(ride.id);
    expect(ride.cancelled).toBe(false);
    expect(harness.outbox.replies).toContainEqual(
      expect.objectContaining({
        chatId: chat.id,
        text: tr('commands.common.rideActionUpdatedMessages', {
          action: tr('commands.common.actions.resumed'),
          count: 1,
        }),
      })
    );
  });

  it('blocks a non-owner from updating another user ride', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 11, first_name: 'Owner', last_name: 'One', username: 'owner1' };
    const otherUser = { id: 22, first_name: 'Other', last_name: 'User', username: 'other' };
    const chat = { id: 909, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Private Ride\nwhen: tomorrow 09:15',
      chat,
      from: owner,
    });

    const [ride] = harness.listRides();

    await harness.dispatchMessage({
      text: `/updateride #${ride.id}\ntitle: Hijacked Ride`,
      chat,
      from: otherUser,
    });

    const unchangedRide = harness.getRide(ride.id);
    expect(unchangedRide.title).toBe('Private Ride');
    expect(harness.outbox.replies).toContainEqual(
      expect.objectContaining({
        chatId: chat.id,
        text: tr('commands.update.onlyCreator'),
      })
    );
  });

  it('deletes a ride after confirmation callback and removes tracked messages', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 77, first_name: 'Dana', last_name: 'Owner', username: 'dana' };
    const chat = { id: 1001, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Delete Me\nwhen: tomorrow 06:45',
      chat,
      from: owner,
    });

    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchMessage({
      text: `/deleteride #${ride.id}`,
      chat,
      from: owner,
    });

    const confirmationReply = harness.outbox.replies[harness.outbox.replies.length - 1];
    expect(confirmationReply.options.reply_markup.inline_keyboard[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ callback_data: `delete:confirm:${ride.id}:message` }),
        expect.objectContaining({ callback_data: `delete:cancel:${ride.id}:message` }),
      ])
    );

    await harness.dispatchCallback({
      data: `delete:confirm:${ride.id}:message`,
      chat,
      from: owner,
      message: {
        message_id: confirmationReply.messageId,
        text: confirmationReply.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.getRide(ride.id)).toBeNull();
    expect(harness.outbox.deletes).toContainEqual({
      chatId: trackedMessage.chatId,
      messageId: trackedMessage.messageId,
    });
    expect(harness.outbox.deletes).toContainEqual({
      chatId: chat.id,
      messageId: confirmationReply.messageId,
    });
    expect(harness.outbox.replies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chatId: chat.id,
          text: expect.stringContaining(tr('commands.delete.success')),
        }),
      ])
    );
    expect(harness.outbox.callbackAnswers).toContainEqual({
      text: null,
    });
  });

  it('removes ride announcements from the current topic after private confirmation', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 78, first_name: 'Ann', username: 'ann' };
    const privateChat = { id: owner.id, type: 'private' };
    const publicChat = { id: -10078, type: 'supergroup', title: 'Rides' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Unshare Me\nwhen: tomorrow 07:00',
      chat: privateChat,
      from: owner
    });
    const [ride] = harness.listRides();

    await harness.dispatchMessage({
      text: `/shareride ${ride.id}`,
      chat: publicChat,
      from: owner,
      message: {
        message_id: 500,
        message_thread_id: 9,
        text: `/shareride ${ride.id}`,
        chat: publicChat,
        from: owner
      }
    });
    const announcement = harness.getRide(ride.id).messages.find(message => !message.isForCreator);

    await harness.dispatchMessage({
      text: `/unshareride ${ride.id}`,
      chat: publicChat,
      from: owner,
      message: {
        message_id: 501,
        message_thread_id: 9,
        text: `/unshareride ${ride.id}`,
        chat: publicChat,
        from: owner
      }
    });
    const confirmation = harness.outbox.replies.at(-1);
    const confirmData = confirmation.options.reply_markup.inline_keyboard[0][0].callback_data;

    await harness.dispatchCallback({
      data: confirmData,
      chat: privateChat,
      from: owner,
      message: {
        message_id: confirmation.messageId,
        text: confirmation.text,
        chat: privateChat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    expect(harness.getRide(ride.id).messages).toHaveLength(1);
    expect(harness.outbox.deletes).toContainEqual({
      chatId: announcement.chatId,
      messageId: announcement.messageId
    });
    expect(harness.outbox.callbackAnswers).toContainEqual({
      text: tr('commands.unshare.success', { count: 1 })
    });
  });

  it('returns a user-facing error when joining a non-existent ride', async () => {
    const harness = await createScenarioHarness();
    const chat = { id: 1200, type: 'private' };
    const user = { id: 333, first_name: 'Kai', last_name: 'User', username: 'kai' };

    await harness.dispatchCallback({
      data: 'join:missingRideId',
      chat,
      from: user,
      message: {
        message_id: 9999,
        text: 'missing ride message',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.outbox.callbackAnswers).toContainEqual({
      text: tr('commands.participation.rideNotFound'),
    });
  });

  it('applies user defaults to new rides, allows ride-level override, and gates participation notifications', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
    const guestOne = { id: 77, first_name: 'Sam', last_name: 'Guest', username: 'sam' };
    const guestTwo = { id: 78, first_name: 'Mia', last_name: 'Guest', username: 'mia' };
    const chat = { id: 501, type: 'private' };

    await harness.dispatchMessage({
      text: '/settings',
      chat,
      from: owner,
    });

    expect(harness.storage.users.has(owner.id)).toBe(false);

    const userSettingsMessage = harness.outbox.replies[harness.outbox.replies.length - 1];
    expect(userSettingsMessage.richMessage?.html).toContain('<table bordered striped compact>');
    expect(userSettingsMessage.options.reply_markup.inline_keyboard.at(-1)[0].callback_data).toBe('settings:close');
    await harness.dispatchCallback({
      data: 'settings:user:bool:np:off',
      chat,
      from: owner,
      message: {
        message_id: userSettingsMessage.messageId,
        text: userSettingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.storage.users.get(owner.id).settings.rideDefaults.notifyParticipation).toBe(false);

    await harness.dispatchMessage({
      text: '/newride\ntitle: Quiet Ride\nwhen: tomorrow 11:00',
      chat,
      from: owner,
    });

    const [ride] = harness.listRides();
    expect(ride.settings.notifyParticipation).toBe(false);

    const trackedMessage = ride.messages[0];
    const trackedReply = harness.outbox.replies.find((msg) => msg.messageId === trackedMessage.messageId);
    const repliesBeforeFirstJoin = harness.outbox.replies.length;

    await harness.dispatchCallback({
      data: `join:${ride.id}`,
      chat,
      from: guestOne,
      message: {
        message_id: trackedMessage.messageId,
        text: trackedReply?.text || '',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });
    await jest.advanceTimersByTimeAsync(20_000);

    expect(harness.outbox.replies).toHaveLength(repliesBeforeFirstJoin);

    await harness.dispatchCallback({
      data: `rideowner:settings:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: trackedReply?.text || '',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    const rideSettingsMessage = harness.outbox.replies[harness.outbox.replies.length - 1];
    expect(rideSettingsMessage.richMessage?.html).toContain('<table bordered striped compact>');
    expect(rideSettingsMessage.richMessage?.html).toContain(tr('commands.settings.allowRepostsLabel'));
    expect(rideSettingsMessage.richMessage?.html).not.toContain(tr('commands.settings.notificationPreferencesTitle'));
    expect(rideSettingsMessage.richMessage?.html).not.toContain('<tg-button');
    await harness.dispatchCallback({
      data: `settings:ride:bool:np:on:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: rideSettingsMessage.messageId,
        text: rideSettingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });

    expect(harness.getRide(ride.id).settings.notifyParticipation).toBe(true);

    await harness.dispatchCallback({
      data: `join:${ride.id}`,
      chat,
      from: guestTwo,
      message: {
        message_id: trackedMessage.messageId,
        text: trackedReply?.text || '',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' },
      },
    });
    await jest.advanceTimersByTimeAsync(20_000);

    expect(harness.outbox.replies).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          chatId: owner.id,
          text: expect.stringContaining('joined your ride'),
        }),
      ])
    );
  });

  it('configures a participant limit, rejects overflow, and restores joining after an increase', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 142, first_name: 'Alex', username: 'alex_limit' };
    const guestOne = { id: 177, first_name: 'Sam', username: 'sam_limit' };
    const guestTwo = { id: 178, first_name: 'Mia', username: 'mia_limit' };
    const chat = { id: owner.id, type: 'private' };

    await harness.dispatchMessage({ text: '/settings', chat, from: owner });
    const settingsMessage = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: 'settings:user:participant-limit',
      chat,
      from: owner,
      message: {
        message_id: settingsMessage.messageId,
        text: settingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    await harness.dispatchMessage({ text: '2', chat, from: owner });

    expect(harness.storage.users.get(owner.id).settings.rideDefaults.participantLimit).toBe(2);

    await harness.dispatchMessage({
      text: '/newride\ntitle: Limited Ride\nwhen: tomorrow 11:00\nsettings.notifyParticipation: no',
      chat,
      from: owner
    });
    const [ride] = harness.listRides();
    expect(ride.settings.participantLimit).toBe(2);
    const trackedMessage = ride.messages[0];
    const trackedReply = harness.outbox.replies.find(message => message.messageId === trackedMessage.messageId);
    expect(trackedReply.richMessage?.html).toContain(`${tr('formatter.labels.participantLimit')}: 2<br>`);

    for (const guest of [guestOne, guestTwo]) {
      await harness.dispatchCallback({
        data: `join:${ride.id}`,
        chat,
        from: guest,
        message: {
          message_id: trackedMessage.messageId,
          text: trackedReply.text,
          chat,
          from: { id: 0, is_bot: true, username: 'testbot' }
        }
      });
    }

    expect(harness.getRide(ride.id).participation.joined).toHaveLength(2);
    expect(harness.outbox.callbackAnswers).toContainEqual({
      text: tr('commands.participation.participantLimitReached')
    });

    await harness.dispatchCallback({
      data: `settings:ride:participant-limit:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: trackedReply.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    await harness.dispatchMessage({ text: '3', chat, from: owner });

    expect(harness.getRide(ride.id).settings.participantLimit).toBe(3);
    expect(harness.outbox.edits.some(edit => edit.text.includes(
      `${tr('formatter.labels.participantLimit')}: 3<br>`
    ))).toBe(true);

    await harness.dispatchCallback({
      data: `join:${ride.id}`,
      chat,
      from: guestTwo,
      message: {
        message_id: trackedMessage.messageId,
        text: trackedReply.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    expect(harness.getRide(ride.id).participation.joined).toHaveLength(3);
  });

  it('cancels pending participant-limit input when starting the ride wizard', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 143, first_name: 'Alex', username: 'alex_wizard' };
    const chat = { id: owner.id, type: 'private' };

    await harness.dispatchMessage({ text: '/settings', chat, from: owner });
    const settingsMessage = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: 'settings:user:participant-limit',
      chat,
      from: owner,
      message: {
        message_id: settingsMessage.messageId,
        text: settingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    await harness.dispatchCallback({ data: 'main:newride', chat, from: owner });
    await harness.dispatchMessage({ text: '5', chat, from: owner });

    expect(harness.storage.users.has(owner.id)).toBe(false);
    expect(harness.outbox.replies.at(-1).text).toContain('Please enter the ride title');
  });

  it('cancels pending participant-limit input when starting the update wizard', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 144, first_name: 'Alex', username: 'alex_update' };
    const chat = { id: owner.id, type: 'private' };

    await harness.dispatchMessage({
      text: '/newride\ntitle: Update Me\nwhen: tomorrow 12:00',
      chat,
      from: owner
    });
    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];

    await harness.dispatchMessage({ text: '/settings', chat, from: owner });
    const settingsMessage = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: 'settings:user:participant-limit',
      chat,
      from: owner,
      message: {
        message_id: settingsMessage.messageId,
        text: settingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    await harness.dispatchCallback({
      data: `rideowner:update:${ride.id}`,
      chat,
      from: owner,
      message: {
        message_id: trackedMessage.messageId,
        text: 'Update Me',
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    await harness.dispatchMessage({ text: '5', chat, from: owner });

    expect(harness.storage.users.get(owner.id)?.settings?.rideDefaults?.participantLimit).not.toBe(5);
  });

  it('closes a settings message without changing settings', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
    const chat = { id: 501, type: 'private' };

    await harness.dispatchMessage({ text: '/settings', chat, from: owner });
    const settingsMessage = harness.outbox.replies.at(-1);

    await harness.dispatchCallback({
      data: 'settings:close',
      chat,
      from: owner,
      message: {
        message_id: settingsMessage.messageId,
        rich_message: settingsMessage.richMessage,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });

    expect(harness.outbox.deletes).toContainEqual({
      chatId: chat.id,
      messageId: settingsMessage.messageId
    });
    expect(harness.storage.users.has(owner.id)).toBe(false);
  });

  it('applies the live membership-only notification level across participation changes', async () => {
    const harness = await createScenarioHarness();
    const owner = { id: 42, first_name: 'Alex', last_name: 'Rider', username: 'alex' };
    const guest = { id: 77, first_name: 'Sam', last_name: 'Guest', username: 'sam' };
    const chat = { id: 501, type: 'private' };

    await harness.dispatchMessage({ text: '/settings', chat, from: owner });
    const settingsMessage = harness.outbox.replies.at(-1);
    await harness.dispatchCallback({
      data: 'settings:user:notification-level:membership',
      chat,
      from: owner,
      message: {
        message_id: settingsMessage.messageId,
        text: settingsMessage.text,
        chat,
        from: { id: 0, is_bot: true, username: 'testbot' }
      }
    });
    expect(harness.storage.users.get(owner.id).settings.participationNotificationLevel).toBe('membership');

    await harness.dispatchMessage({
      text: '/newride\ntitle: Membership Ride\nwhen: tomorrow 11:00',
      chat,
      from: owner
    });
    const [ride] = harness.listRides();
    const trackedMessage = ride.messages[0];
    const callbackMessage = {
      message_id: trackedMessage.messageId,
      text: 'Membership Ride',
      chat,
      from: { id: 0, is_bot: true, username: 'testbot' }
    };
    const ownerDmCount = () => harness.outbox.replies.filter(reply => reply.chatId === owner.id).length;

    const beforeThinking = ownerDmCount();
    await harness.dispatchCallback({ data: `thinking:${ride.id}`, chat, from: guest, message: callbackMessage });
    await jest.advanceTimersByTimeAsync(20_000);
    expect(ownerDmCount()).toBe(beforeThinking);

    await harness.dispatchCallback({ data: `join:${ride.id}`, chat, from: guest, message: callbackMessage });
    await jest.advanceTimersByTimeAsync(20_000);
    expect(harness.outbox.replies.filter(reply => reply.chatId === owner.id).at(-1).text)
      .toContain('joined your ride');

    await harness.dispatchCallback({ data: `thinking:${ride.id}`, chat, from: guest, message: callbackMessage });
    await harness.dispatchCallback({ data: `skip:${ride.id}`, chat, from: guest, message: callbackMessage });
    await jest.advanceTimersByTimeAsync(20_000);
    expect(harness.outbox.replies.filter(reply => reply.chatId === owner.id).at(-1).text)
      .toContain('declined your ride');
  });
});
