/**
 * @jest-environment node
 */

import { jest } from '@jest/globals';
import { MessageFormatter } from '../../formatters/MessageFormatter.js';
import { config } from '../../config.js';
import { DateParser } from '../../utils/date-parser.js';
import { t } from '../../i18n/index.js';

// Mock the grammy module
jest.mock('grammy', () => {
  return {
    InlineKeyboard: jest.fn().mockImplementation(() => {
      const keyboard = {
        inline_keyboard: [[]],
        text: jest.fn((label, callbackData) => {
          keyboard.inline_keyboard[keyboard.inline_keyboard.length - 1].push({
            text: label,
            callback_data: callbackData
          });
          return keyboard;
        }),
        row: jest.fn(() => {
          keyboard.inline_keyboard.push([]);
          return keyboard;
        })
      };

      return keyboard;
    })
  };
});

describe('MessageFormatter', () => {
  let messageFormatter;
  let originalMaxParticipantsDisplay;
  let originalDefaultLanguage;
  const tr = (language, key, params = {}) => t(language, key, params, { fallbackLanguage: 'en' });

  it.each(['formatRideMessage', 'formatRidePreview'])('formats only Google Maps links in additional info with %s', method => {
    const ride = { title: 'Ride', date: new Date('2025-03-30T10:00:00Z'),
      additionalInfo: '<Gate> https://maps.app.goo.gl/BvBKw3nji6VmDuLa7\nhttps://www.google.com/maps/@50.890537,15.331147,17z?entry=ttu&g_ep=abc https://example.com/info' };
    const result = messageFormatter[method](ride);
    expect(result).toContain('&lt;Gate&gt; <a href="https://maps.app.goo.gl/BvBKw3nji6VmDuLa7">[Google Maps]</a>');
    expect(result).toContain('<a href="https://www.google.com/maps/@50.890537,15.331147,17z?entry=ttu&amp;g_ep=abc">[Google Maps]</a> https://example.com/info');
  });

  beforeEach(() => {
    messageFormatter = new MessageFormatter();
    // Save original config value
    originalMaxParticipantsDisplay = config.maxParticipantsDisplay;
    originalDefaultLanguage = config.i18n.defaultLanguage;
  });

  afterEach(() => {
    // Restore original config value
    config.maxParticipantsDisplay = originalMaxParticipantsDisplay;
    config.i18n.defaultLanguage = originalDefaultLanguage;
  });
  
  describe('formatRideWithKeyboard', () => {
    it('should return formatted message with keyboard', () => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        meetingPoint: 'Test Location'
      };
      
      const participants = [
        { userId: 456, firstName: 'Test', lastName: 'User', username: 'testuser' }
      ];
      
      // Mock the formatRideMessage and getRideKeyboard methods
      messageFormatter.formatRideMessage = jest.fn().mockReturnValue('Formatted message');
      messageFormatter.getRideKeyboard = jest.fn().mockReturnValue({ inline_keyboard: [] });
      
      // Execute
      const result = messageFormatter.formatRideWithKeyboard(ride, participants);
      
      // Verify
      expect(messageFormatter.formatRideMessage).toHaveBeenCalledWith(ride, participants, {});
      expect(messageFormatter.getRideKeyboard).toHaveBeenCalledWith(ride, 'en', false);
      expect(result).toEqual({
        message: 'Formatted message',
        keyboard: { inline_keyboard: [] },
        parseMode: 'HTML'
      });
    });
  });
  
  describe('getRideKeyboard', () => {
    it('should return an InlineKeyboard instance', () => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        cancelled: false
      };
      
      // Execute
      const result = messageFormatter.getRideKeyboard(ride);
      
      // Verify
      expect(result).toBeDefined();
    });
    
    it('should handle cancelled rides', () => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        cancelled: true
      };
      
      // Execute
      const result = messageFormatter.getRideKeyboard(ride);
      
      // Verify
      expect(result).toBeDefined();
      expect(result.inline_keyboard.flat()).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ callback_data: 'calendar:menu:123' })])
      );
    });

    it('does not use a large calendar button in active ride announcements', () => {
      const ride = {
        id: '123',
        title: 'Test Ride',
        cancelled: false
      };

      const result = messageFormatter.getRideKeyboard(ride, 'en', false);

      expect(result.inline_keyboard.flat()).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ callback_data: 'calendar:menu:123' })])
      );
    });

    it('shows only apply and not-participating actions for moderated rides', () => {
      const ride = {
        id: '123',
        cancelled: false,
        settings: { requireParticipationApproval: true }
      };

      const result = messageFormatter.getRideKeyboard(ride, 'en', false);

      expect(result.inline_keyboard.flat()).toEqual([
        expect.objectContaining({ callback_data: 'apply:123' }),
        expect.objectContaining({ callback_data: 'skip:123' })
      ]);
      expect(result.inline_keyboard.flat()).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ callback_data: 'join:123' })])
      );
    });

    it('adds owner-only management rows for creator private messages', () => {
      const ride = {
        id: '123',
        title: 'Test Ride',
        cancelled: false
      };

      const result = messageFormatter.getRideKeyboard(ride, 'en', true);

      expect(result.inline_keyboard[0]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ callback_data: 'join:123' }),
          expect.objectContaining({ callback_data: 'thinking:123' }),
          expect.objectContaining({ callback_data: 'skip:123' }),
        ])
      );
      expect(result.inline_keyboard[1]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ callback_data: 'rideowner:update:123' }),
          expect.objectContaining({ callback_data: 'rideowner:duplicate:123' }),
          expect.objectContaining({ callback_data: 'rideowner:delete:123' }),
        ])
      );
      expect(result.inline_keyboard[2]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ callback_data: 'rideowner:cancel:123' }),
          expect.objectContaining({ callback_data: 'rideowner:participants:123' }),
          expect.objectContaining({ callback_data: 'rideowner:settings:123' }),
        ])
      );
      expect(result.inline_keyboard[3]).toEqual([
        expect.objectContaining({
          text: 'Publication',
          callback_data: 'rideowner:publish:123'
        })
      ]);
      expect(result.inline_keyboard).toHaveLength(4);
    });

    it('uses the localized publication label for the Russian owner keyboard', () => {
      const ride = { id: '123', title: 'Тестовый райд', cancelled: false };

      const result = messageFormatter.getRideKeyboard(ride, 'ru', true);

      expect(result.inline_keyboard[3]).toEqual([
        expect.objectContaining({
          text: 'Публикация',
          callback_data: 'rideowner:publish:123'
        })
      ]);
    });

    it('shows resume action for cancelled creator ride keyboard', () => {
      const ride = {
        id: '123',
        title: 'Test Ride',
        cancelled: true
      };

      const result = messageFormatter.getRideKeyboard(ride, 'en', true);

      expect(result.inline_keyboard).toHaveLength(3);
      expect(result.inline_keyboard[0]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ callback_data: 'rideowner:update:123' }),
          expect.objectContaining({ callback_data: 'rideowner:duplicate:123' }),
          expect.objectContaining({ callback_data: 'rideowner:delete:123' }),
        ])
      );
      expect(result.inline_keyboard[1]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ callback_data: 'rideowner:resume:123' }),
          expect.objectContaining({ callback_data: 'rideowner:participants:123' }),
          expect.objectContaining({ callback_data: 'rideowner:settings:123' }),
        ])
      );
      expect(result.inline_keyboard[2]).toEqual([
        expect.objectContaining({ callback_data: 'rideowner:publish:123' })
      ]);
    });
  });
  
  describe('formatRideMessage', () => {
    it('keeps multiline formatted starting points in a native list in previews and announcements', () => {
      const ride = {
        id: 'abc', title: 'Ride', date: new Date(),
        meetingPoint: 'S1: River gate\nNorth side\nS2: Main square',
        meetingPoints: ['River gate\nNorth side', 'Main square'],
        meetingPointHtml: 'S1: <b>River gate</b>\nNorth side<br>S2: <i>Main square</i>'
      };
      const outputs = [
        messageFormatter.formatRidePreview(ride, 'en'),
        messageFormatter.formatRideMessage(ride, null, { lang: 'en' })
      ];
      for (const html of outputs) {
        expect(html).toContain('</p><ul><li>S1: <b>River gate</b><br>North side</li><li>S2: <i>Main square</i></li></ul>');
        expect(html).not.toMatch(/<p>(?:(?!<\/p>)[\s\S])*<ul>/);
      }
    });
    it('does not interpret template placeholders inside ride fields', () => {
      const result = messageFormatter.formatRideMessage({
        id: 'abc', title: 'Route {id} $&', date: new Date(),
        additionalInfo: 'Meet at {footerBlock}'
      }, null, { lang: 'en' });
      expect(result).toContain('Route {id} $&amp;');
      expect(result).toContain('Meet at {footerBlock}');
      expect(result).toContain('🎫 #Ride #abc');
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('renders a compact calendar deep link for active rides', () => {
      const ride = {
        id: 'abc123',
        title: 'Test Ride',
        date: new Date('2099-03-30T10:00:00Z'),
        cancelled: false
      };

      const result = messageFormatter.formatRideMessage(
        ride,
        { joined: [], thinking: [], skipped: [] },
        { lang: 'en', botUsername: 'testbot' }
      );

      expect(result).toContain(
        '<a href="https://t.me/testbot?start=calendar_abc123">📅 Add to calendar</a><br>🎫 #Ride #abc123'
      );
      expect(result).not.toContain('📅 Add to calendar</a><br><br>🎫 #Ride #abc123');
    });

    it('does not render the calendar deep link for cancelled rides', () => {
      const ride = {
        id: 'abc123',
        title: 'Test Ride',
        date: new Date('2099-03-30T10:00:00Z'),
        cancelled: true
      };

      const result = messageFormatter.formatRideMessage(
        ride,
        { joined: [], thinking: [], skipped: [] },
        { lang: 'en', botUsername: 'testbot' }
      );

      expect(result).not.toContain('start=calendar_abc123');
    });

    it('should format ride message with all fields', () => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        category: 'mixed',
        organizer: 'Test Organizer',
        meetingPoint: 'Test Location',
        routeLink: 'https://example.com/route',
        distance: 50,
        duration: 120,
        speedMin: 25,
        speedMax: 30,
        cancelled: false,
        chat: 'https://t.me/+invite_Hash-1',
        additionalInfo: 'Bring lights and a jacket'
      };
      
      const participants = [
        { userId: 456, firstName: 'Test', lastName: 'User', username: 'testuser' }
      ];
      
      // Mock the formatDuration and formatSpeedRange methods
      messageFormatter.formatDuration = jest.fn().mockReturnValue('2 h');
      messageFormatter.formatSpeedRange = jest.fn().mockReturnValue('25-30 km/h');
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participants);
      
      // Verify
      expect(result).toContain('<h3>🚲 Test Ride</h3>');
      expect(result).toContain('<tg-time unix="1743328800">');
      expect(result).not.toContain('format="wDt"');
      expect(result).toContain('</h3>\n<p><br>📅 When: <tg-time ');
      expect(result).toContain('<br>🚵 Category:');
      expect(result).toContain('<br><br>👤 Organizer:');
      expect(result).toContain('<br>📍 Meeting point: Test Location');
      expect(result).toContain('<br><br>📏 Distance:');
      expect(result).toContain('<br><br>ℹ️ Additional info:');
      expect(result).toContain('💬 Chat: <a href="https://t.me/+invite_Hash-1">Open chat</a>');
      expect(result.indexOf('💬 Chat:')).toBeLessThan(result.indexOf('ℹ️ Additional info:'));
      expect(result).toContain('<br><br>🚴 Joined');
      expect(result).toContain('<br><br>🎫 #Ride #123</p>');
      expect(result).toContain('Test Location');
      expect(result).toContain('https://example.com/route');
      expect(result).toContain('50 km');
      expect(result).toContain('Ride #123');
      expect(result).toContain('Bring lights and a jacket');
      expect(messageFormatter.formatDuration).toHaveBeenCalledWith(120, 'en');
      expect(result).toContain('25-30 km/h');
    });

    it('renders sanitized rich text siblings instead of escaping them', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123',
        title: 'Formatted ride',
        date: new Date('2025-03-30T10:00:00Z'),
        organizer: 'Fast Club',
        organizerHtml: '<b>Fast Club</b>',
        meetingPoint: 'Main gate',
        meetingPointHtml: '<a href="https://example.com">Main gate</a>',
        additionalInfo: 'Bring lights\nRain or shine',
        additionalInfoHtml: '<p>Bring <i>lights</i></p><blockquote>Rain or shine</blockquote>'
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('Organizer: <b>Fast Club</b>');
      expect(result).toContain('Meeting point: <a href="https://example.com">Main gate</a>');
      expect(result).toContain('<p>Bring <i>lights</i></p>');
      expect(result).toContain('<blockquote>Rain or shine</blockquote>');
    });

    it.each([
      ['📷', '<figure><img src="tg://photo?id=file_123"><figcaption>📷</figcaption></figure>'],
      ['Lights', '<ul><li><p>Lights</p></li></ul>'],
      ['Lights', '<table><tr><td>Lights</td></tr></table>'],
      ['Lights', '<blockquote>Lights</blockquote>'],
      ['Lights', '<p>Lights</p>']
    ])('separates participants from the last rich notes block (%p, %s)', (additionalInfo, additionalInfoHtml) => {
      const result = messageFormatter.formatRideMessage({
        id: '123', title: 'Ride', additionalInfo, additionalInfoHtml,
        speedGroups: [{ min: 20, max: 22 }, { min: 24, max: 26 }]
      }, { joined: [{ userId: 1, firstName: 'Alex' }], thinking: [], skipped: [] }, { lang: 'en' });

      expect(result).toContain(`${additionalInfoHtml}\n<p>&#8288;<br>🚴 `);
    });

    it.each([
      ['Lights\n\n', 'Lights<br><b><br></b>'],
      ['Lights\n\u00a0', 'Lights<br>\u00a0']
    ])('uses the normal section gap after trailing whitespace in inline notes', (additionalInfo, additionalInfoHtml) => {
      const result = messageFormatter.formatRideMessage({
        id: '123', title: 'Ride', additionalInfo, additionalInfoHtml
      }, null, { lang: 'en' });

      expect(result).toContain('Additional info: Lights<br><br>🚴 ');
    });

    it('removes trailing empty rich paragraphs while keeping newlines in code', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123', title: 'Ride', additionalInfo: 'Lights\ncode\n\n\n ',
        additionalInfoHtml: '<p>Lights</p><pre><code>code\n\n</code></pre><p> </p>'
      }, null, { lang: 'en' });

      expect(result).toContain('<pre><code>code\n\n</code></pre>\n<p>&#8288;<br>🚴 ');
    });

    it('does not nest a block appearing after inline additional text inside a paragraph', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123',
        title: 'Formatted ride',
        date: new Date('2025-03-30T10:00:00Z'),
        additionalInfo: 'Intro\nQuoted',
        additionalInfoHtml: 'Intro\n<blockquote>Quoted</blockquote>'
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('Additional info:</p>\nIntro<br><blockquote>Quoted</blockquote>');
      expect(result).not.toContain('<p>ℹ️ Additional info: Intro');
    });

    it('falls back to escaped plain text when stored rich HTML is unsafe', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123',
        title: 'Safe ride',
        date: new Date('2025-03-30T10:00:00Z'),
        meetingPoint: '<Main gate>',
        meetingPointHtml: '<script>alert(1)</script>'
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('&lt;Main gate&gt;');
      expect(result).not.toContain('<script>');
    });

    it('escapes the ride identifier in the footer', () => {
      const result = messageFormatter.formatRideMessage({
        id: '<unsafe>',
        title: 'Safe ride',
        date: new Date('2025-03-30T10:00:00Z')
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('#Ride #&lt;unsafe&gt;');
      expect(result).not.toContain('#Ride #<unsafe>');
    });
    
    it.each(['en', 'ru'])('should format ride message with cancelled status (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        cancelled: true
      };
      
      const participants = [];
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participants, { lang: language });
      
      // Verify
      expect(result).toContain(tr(language, 'templates.cancelled'));
      expect(result).toContain(tr(language, 'formatter.noOneJoinedYet'));
      expect(result).toContain(tr(language, 'templates.cancelledMessage'));
    });
    
    it.each(['en', 'ru'])('should handle empty optional fields (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        cancelled: false,
        additionalInfo: null
      };
      
      const participants = [];
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participants, { lang: language });
      
      // Verify
      expect(result).not.toContain(tr(language, 'formatter.labels.meetingPoint'));
      expect(result).not.toContain(tr(language, 'formatter.labels.route'));
      expect(result).not.toContain(tr(language, 'formatter.labels.distance'));
      expect(result).not.toContain(tr(language, 'formatter.labels.duration'));
      expect(result).not.toContain(tr(language, 'formatter.labels.speed'));
    });
    
    it('should format participants correctly', () => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [
          { userId: 456, firstName: 'Test1', lastName: 'User1', username: 'testuser1' },
          { userId: 789, firstName: 'Test2', lastName: 'User2' }, // No username
          { userId: 101112, username: 'testuser3' } // Legacy format
        ],
        thinking: [],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation);
      
      // Verify
      expect(result).toContain('<a href="tg://user?id=456">Test1 User1 (@testuser1)</a>');
      expect(result).toContain('<a href="tg://user?id=789">Test2 User2</a>');
      expect(result).toContain('<a href="tg://user?id=101112">@testuser3</a>');
    });

    it.each([['ru', 'Отклонены/отказались', 'Не интересно'], ['en', 'Rejected/declined', 'Not interested']])('uses the declined label only for moderated rides in %s', (lang, moderated, ordinary) => {
      const ride = { id: '123', title: 'Ride', date: new Date('2025-03-30T10:00:00Z'), settings: { requireParticipationApproval: true } };
      const participation = { joined: [], thinking: [], skipped: [{ userId: 77, firstName: 'Guest' }] };
      expect(messageFormatter.formatRideMessage(ride, participation, { lang })).toContain(`${moderated}: 1`);
      ride.settings.requireParticipationApproval = false;
      expect(messageFormatter.formatRideMessage(ride, participation, { lang })).toContain(`${ordinary}: 1`);
    });

    it('escapes the ride title inside the Rich Message heading', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123',
        title: '<Night & Ride>',
        date: new Date('2025-03-30T10:00:00Z')
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('<h3>🚲 &lt;Night &amp; Ride&gt;</h3>');
      expect(result).not.toContain('<Night & Ride>');
    });

    it('preserves line breaks in user-entered text fields in Rich Messages', () => {
      const result = messageFormatter.formatRideMessage({
        id: '123',
        title: 'Night\nRide',
        date: new Date('2025-03-30T10:00:00Z'),
        organizer: 'John & Jane\r\nBike Club',
        meetingPoint: 'Main square\rNear the fountain',
        additionalInfo: 'Bring lights\nTake warm clothes'
      }, { joined: [], thinking: [], skipped: [] });

      expect(result).toContain('<h3>🚲 Night<br>Ride</h3>');
      expect(result).toContain('👤 Organizer: John &amp; Jane<br>Bike Club');
      expect(result).toContain('📍 Meeting point: Main square<br>Near the fountain');
      expect(result).toContain('ℹ️ Additional info: Bring lights<br>Take warm clothes');
    });

    it('should format date using the selected message language', () => {
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };

      const formatSpy = jest.spyOn(DateParser, 'formatDateTime');
      messageFormatter.formatRideMessage(ride, { joined: [], thinking: [], skipped: [] }, { lang: 'ru' });

      expect(formatSpy).toHaveBeenCalledWith(ride.date, 'ru');
    });

    it('keeps the exact localized date text inside the native date entity', () => {
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2026-08-29T11:56:00Z')
      };
      jest.spyOn(DateParser, 'formatDateTime').mockReturnValue({
        date: 'сб, 29 авг. 2026 г.',
        time: '13:56'
      });

      const result = messageFormatter.formatRideMessage(
        ride,
        { joined: [], thinking: [], skipped: [] },
        { lang: 'ru' }
      );

      expect(result).toContain(
        '<tg-time unix="1788004560">сб, 29 авг. 2026 г. в 13:56</tg-time>'
      );
    });

    it.each(['en', 'ru'])('should truncate participants when there are more than MAX_PARTICIPANTS_DISPLAY (%s)', (language) => {
      // Setup
      config.maxParticipantsDisplay = 3; // Set a specific limit for this test
      
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [
          { userId: 1, firstName: 'User1', lastName: 'One', username: 'user1' },
          { userId: 2, firstName: 'User2', lastName: 'Two', username: 'user2' },
          { userId: 3, firstName: 'User3', lastName: 'Three', username: 'user3' },
          { userId: 4, firstName: 'User4', lastName: 'Four', username: 'user4' },
          { userId: 5, firstName: 'User5', lastName: 'Five', username: 'user5' }
        ],
        thinking: [],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should show first 3 participants and "and 2 more"
      expect(result).toContain('<a href="tg://user?id=1">User1 One (@user1)</a>');
      expect(result).toContain('<a href="tg://user?id=2">User2 Two (@user2)</a>');
      expect(result).toContain('<a href="tg://user?id=3">User3 Three (@user3)</a>');
      expect(result).toContain(tr(language, 'formatter.andMoreParticipants', { displayedList: '', count: 2 }).trim());
      
      // Should not contain the 4th and 5th participants
      expect(result).not.toContain('User4 Four');
      expect(result).not.toContain('User5 Five');
    });

    it('should show all participants when count is exactly MAX_PARTICIPANTS_DISPLAY', () => {
      // Setup
      config.maxParticipantsDisplay = 3; // Set a specific limit for this test
      
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [
          { userId: 1, firstName: 'User1', lastName: 'One', username: 'user1' },
          { userId: 2, firstName: 'User2', lastName: 'Two', username: 'user2' },
          { userId: 3, firstName: 'User3', lastName: 'Three', username: 'user3' }
        ],
        thinking: [],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation);
      
      // Verify - should show all 3 participants without truncation
      expect(result).toContain('<a href="tg://user?id=1">User1 One (@user1)</a>');
      expect(result).toContain('<a href="tg://user?id=2">User2 Two (@user2)</a>');
      expect(result).toContain('<a href="tg://user?id=3">User3 Three (@user3)</a>');
      expect(result).not.toContain('and');
      expect(result).not.toContain('more');
    });

    it.each(['en', 'ru'])('should respect the configured maxParticipantsDisplay value (%s)', (language) => {
      // Setup - test with different limit values
      config.maxParticipantsDisplay = 2;
      
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [
          { userId: 1, firstName: 'User1', lastName: 'One', username: 'user1' },
          { userId: 2, firstName: 'User2', lastName: 'Two', username: 'user2' },
          { userId: 3, firstName: 'User3', lastName: 'Three', username: 'user3' },
          { userId: 4, firstName: 'User4', lastName: 'Four', username: 'user4' }
        ],
        thinking: [],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should show first 2 participants and "and 2 more"
      expect(result).toContain('<a href="tg://user?id=1">User1 One (@user1)</a>');
      expect(result).toContain('<a href="tg://user?id=2">User2 Two (@user2)</a>');
      expect(result).toContain(tr(language, 'formatter.andMoreParticipants', { displayedList: '', count: 2 }).trim());
      
      // Should not contain the 3rd and 4th participants
      expect(result).not.toContain('User3 Three');
      expect(result).not.toContain('User4 Four');
    });

    it.each(['en', 'ru'])('should always show Joined section even with no participants (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [],
        thinking: [],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should always show Joined section
      expect(result).toContain(`🚴 ${tr(language, 'formatter.participation.joined')} (0): ${tr(language, 'formatter.noOneJoinedYet')}`);
      expect(result).not.toContain(`🤔 ${tr(language, 'formatter.participation.thinking')}`);
      expect(result).not.toContain(`🙅 ${tr(language, 'formatter.participation.notInterested')}`);
    });

    it.each(['en', 'ru'])('shows a positive participant limit directly above Joined (%s)', language => {
      const ride = {
        id: '123',
        title: 'Limited Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        settings: { participantLimit: 5 }
      };

      const result = messageFormatter.formatRideMessage(
        ride,
        { joined: [], thinking: [], skipped: [] },
        { lang: language }
      );

      expect(result).toContain(
        `${tr(language, 'formatter.labels.participantLimit')}: 5<br>🚴 ${tr(language, 'formatter.participation.joined')}`
      );
    });

    it.each(['en', 'ru'])('omits the participant-limit line for unlimited rides (%s)', language => {
      const ride = {
        id: '123',
        title: 'Unlimited Ride',
        date: new Date('2025-03-30T10:00:00Z'),
        settings: { participantLimit: 0 }
      };

      const result = messageFormatter.formatRideMessage(
        ride,
        { joined: [], thinking: [], skipped: [] },
        { lang: language }
      );

      expect(result).not.toContain(tr(language, 'formatter.labels.participantLimit'));
    });

    it.each(['en', 'ru'])('should show Thinking section only when there are thinking participants (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [],
        thinking: [
          { userId: 1, firstName: 'Thinker', lastName: 'One', username: 'thinker1' }
        ],
        skipped: []
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should show Thinking section
      expect(result).toContain(`🚴 ${tr(language, 'formatter.participation.joined')} (0): ${tr(language, 'formatter.noOneJoinedYet')}`);
      expect(result).toContain(`🤔 ${tr(language, 'formatter.participation.thinking')} (1): <a href="tg://user?id=1">Thinker One (@thinker1)</a>`);
      expect(result).not.toContain(`🙅 ${tr(language, 'formatter.participation.notInterested')}`);
    });

    it.each(['en', 'ru'])('should show Not interested section only when there are skipped participants (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [],
        thinking: [],
        skipped: [
          { userId: 1, firstName: 'Skipper', lastName: 'One', username: 'skipper1' },
          { userId: 2, firstName: 'Skipper', lastName: 'Two', username: 'skipper2' }
        ]
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should show Not interested section with count only
      expect(result).toContain(`🚴 ${tr(language, 'formatter.participation.joined')} (0): ${tr(language, 'formatter.noOneJoinedYet')}`);
      expect(result).not.toContain(`🤔 ${tr(language, 'formatter.participation.thinking')}`);
      expect(result).toContain(`🙅 ${tr(language, 'formatter.participation.notInterested')}: 2`);
      // Should not show individual names for not interested
      expect(result).not.toContain('Skipper One');
      expect(result).not.toContain('Skipper Two');
    });

    it.each(['en', 'ru'])('should show all sections when all categories have participants (%s)', (language) => {
      // Setup
      const ride = {
        id: '123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = {
        joined: [
          { userId: 1, firstName: 'Joiner', lastName: 'One', username: 'joiner1' }
        ],
        thinking: [
          { userId: 2, firstName: 'Thinker', lastName: 'One', username: 'thinker1' }
        ],
        skipped: [
          { userId: 3, firstName: 'Skipper', lastName: 'One', username: 'skipper1' }
        ]
      };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { lang: language });
      
      // Verify - should show all sections
      expect(result).toContain(`🚴 ${tr(language, 'formatter.participation.joined')} (1): <a href="tg://user?id=1">Joiner One (@joiner1)</a>`);
      expect(result).toContain(`🤔 ${tr(language, 'formatter.participation.thinking')} (1): <a href="tg://user?id=2">Thinker One (@thinker1)</a>`);
      expect(result).toContain(`🙅 ${tr(language, 'formatter.participation.notInterested')}: 1`);
    });

    it.each(['en', 'ru'])('should include share line for ride creator (%s)', (language) => {
      // Setup
      const ride = {
        id: 'abc123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = { joined: [], thinking: [], skipped: [] };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { isForCreator: true, lang: language });
      
      // Verify - should include share line with correct spacing
      expect(result).toContain(tr(language, 'formatter.shareLine', { id: 'abc123' }));
      expect(result).toContain('🎫 #Ride #abc123');
      expect(result).toContain(
        `<br><br>${tr(language, 'formatter.shareLine', { id: 'abc123' })}<br><br>🎫 #Ride #abc123</p>`
      );
    });

    it.each(['en', 'ru'])('should not include share line for non-creator (%s)', (language) => {
      // Setup
      const ride = {
        id: 'abc123',
        title: 'Test Ride',
        date: new Date('2025-03-30T10:00:00Z')
      };
      
      const participation = { joined: [], thinking: [], skipped: [] };
      
      // Execute
      const result = messageFormatter.formatRideMessage(ride, participation, { isForCreator: false, lang: language });
      
      // Verify - should not include share line and have correct spacing
      expect(result).not.toContain(tr(language, 'formatter.shareLine', { id: 'abc123' }));
      expect(result).toContain('🎫 #Ride #abc123');
      expect(result).toContain('<br><br>🎫 #Ride #abc123</p>');
    });
  });
  
  describe('formatRidesList', () => {
    it.each(['en', 'ru'])('should format a list of rides (%s)', (language) => {
      config.i18n.defaultLanguage = language;
      // Setup
      const rides = [
        {
          id: '123',
          title: 'Test Ride 1',
          date: new Date('2025-03-30T10:00:00Z'),
          meetingPoint: 'Location 1'
        },
        {
          id: '456',
          title: 'Test Ride 2',
          date: new Date('2025-03-31T11:00:00Z'),
          cancelled: true
        }
      ];
      
      // Execute
      const result = messageFormatter.formatRidesList(rides, 1, 1, 1);
      
      // Verify
      expect(result).toContain(tr(language, 'formatter.yourRidesTitle'));
      expect(result).toContain('Test Ride 1');
      expect(result).toContain('Location 1');
      expect(result).toContain('Test Ride 2');
      expect(result).toContain(tr(language, 'templates.cancelled').replace('❌ ', ''));
      expect(result).toContain('Ride #123');
      expect(result).toContain('Ride #456');
      expect(result).toContain(`<h3>${tr(language, 'formatter.yourRidesTitle')}</h3>`);
      expect(result).not.toContain('<h3>🚲');
      expect(result).toContain('</h3>\n<hr/>\n<ol start="1">');
      expect(result).not.toContain('<p><br></p>');
      expect(result).toContain('<li value="1"><b>🚲 Test Ride 1</b>');
      expect(result).toContain('<li value="2"><b>🚲 Test Ride 2</b>');
      expect(result).toContain('<ul><li>📅 ');
      expect(result).toContain('<tg-time unix="');
      expect(result.match(/<\/ul><br><\/li>/g)).toHaveLength(1);
      expect(result).toContain('</ul></li></ol>');
    });
    
    it.each(['en', 'ru'])('should handle empty rides list (%s)', (language) => {
      config.i18n.defaultLanguage = language;
      // Execute
      const result = messageFormatter.formatRidesList([], 1, 1, 0);
      
      // Verify
      expect(result).toBe(`<p>${tr(language, 'formatter.noCreatedRides')}</p>`);
    });
    
    it.each(['en', 'ru'])('should include pagination info when there are multiple pages (%s)', (language) => {
      config.i18n.defaultLanguage = language;
      // Setup
      const rides = [
        {
          id: '123',
          title: 'Test Ride',
          date: new Date('2025-03-30T10:00:00Z')
        }
      ];
      
      // Execute
      const result = messageFormatter.formatRidesList(rides, 2, 3, 6);
      
      // Verify
      expect(result).toContain(tr(language, 'formatter.pageLabel', { page: 2, totalPages: 3 }));
      expect(result).toContain('<ol start="6">');
      expect(result).toContain('<li value="6"><b>🚲 Test Ride</b>');
      expect(result).toContain(`<hr/>\n<footer>${tr(language, 'formatter.pageLabel', { page: 2, totalPages: 3 })}</footer>`);
    });
  });

  describe('formatPlannedRidesList', () => {
    it.each(['en', 'ru'])('shows the requester status instead of announcement metadata (%s)', (language) => {
      const rides = [
        {
          id: 'joined1',
          title: '<Joined Ride>',
          date: new Date('2026-09-01T08:00:00.000Z'),
          meetingPoint: '<Park>',
          messages: [{ chatId: 1, messageId: 2 }],
          participation: {
            joined: [{ userId: 123 }],
            thinking: [],
            skipped: []
          }
        },
        {
          id: 'thinking1',
          title: 'Thinking Ride',
          date: new Date('2026-09-02T08:00:00.000Z'),
          cancelled: true,
          participation: {
            joined: [],
            thinking: [{ userId: 123 }],
            skipped: []
          }
        }
      ];

      const result = messageFormatter.formatPlannedRidesList(rides, 123, 1, 2, 1, language);

      expect(result).toContain(`<h3>${tr(language, 'formatter.plannedRidesTitle')}</h3>`);
      expect(result).toContain(tr(language, 'formatter.participationStatus.joined'));
      expect(result).toContain(tr(language, 'formatter.participationStatus.thinking'));
      expect(result).toContain(tr(language, 'templates.cancelled'));
      expect(result).toContain('&lt;Joined Ride&gt;');
      expect(result).toContain('&lt;Park&gt;');
      expect(result).toContain('🎫 #Ride #joined1');
      expect(result).toContain(tr(language, 'formatter.pageLabel', { page: 1, totalPages: 2 }));
      expect(result).not.toContain(tr(language, 'formatter.postedInSingleChat', { count: 1 }));
    });

    it.each(['en', 'ru'])('shows a localized empty state (%s)', (language) => {
      expect(messageFormatter.formatPlannedRidesList([], 123, 1, 1, 0, language))
        .toBe(`<p>${tr(language, 'formatter.noPlannedRides')}</p>`);
    });
  });
  
  describe('formatDuration', () => {
    it.each(['en', 'ru'])('should format duration less than an hour (%s)', (language) => {
      expect(messageFormatter.formatDuration(45, language)).toBe(`45 ${tr(language, 'formatter.units.min')}`);
    });
    
    it.each(['en', 'ru'])('should format duration of exact hours (%s)', (language) => {
      expect(messageFormatter.formatDuration(120, language)).toBe(`2 ${tr(language, 'formatter.units.hour')}`);
    });
    
    it.each(['en', 'ru'])('should format duration with hours and minutes (%s)', (language) => {
      expect(messageFormatter.formatDuration(125, language)).toBe(`2 ${tr(language, 'formatter.units.hour')} 5 ${tr(language, 'formatter.units.min')}`);
    });
  });
  
  describe('formatSpeedRange', () => {
    it.each(['en', 'ru'])('should format speed range with min and max (%s)', (language) => {
      expect(messageFormatter.formatSpeedRange(25, 30, language)).toBe(`25-30 ${tr(language, 'formatter.units.kmh')}`);
    });

    it.each(['en', 'ru'])('should format average speed (min === max) (%s)', (language) => {
      expect(messageFormatter.formatSpeedRange(25, 25, language)).toBe(`~25 ${tr(language, 'formatter.units.kmh')}`);
    });

    it.each(['en', 'ru'])('should format speed range with only min (%s)', (language) => {
      expect(messageFormatter.formatSpeedRange(25, null, language)).toBe(`25+ ${tr(language, 'formatter.units.kmh')}`);
    });

    it.each(['en', 'ru'])('should format speed range with only max (%s)', (language) => {
      expect(messageFormatter.formatSpeedRange(null, 30, language)).toBe(tr(language, 'formatter.upToSpeed', { max: 30 }));
    });
  });

  describe('formatRidePreview', () => {
    it('compacts automatic Maps links and keeps custom labels in formatted fields', () => {
      const url = 'https://maps.app.goo.gl/example';
      const result = messageFormatter.formatRidePreview({
        title: 'Ride',
        meetingPoint: url,
        meetingPointHtml: `<a href="${url}">${url}</a>`,
        additionalInfo: `Alternate gate "${url}"`,
        additionalInfoHtml: `<a href="${url}">Alternate gate</a> <b>&quot;${url}&quot;</b>`
      }, 'en');

      expect(result).toContain(`<a href="${url}">[Google Maps]</a>`);
      expect(result).toContain(`<a href="${url}">Alternate gate</a>`);
      expect(result).toContain(`<b>&quot;<a href="${url}">[Google Maps]</a>&quot;</b>`);
    });

    it('preserves line breaks in rich text while leaving preformatted code intact', () => {
      const result = messageFormatter.formatRidePreview({
        title: 'Ride',
        additionalInfo: 'First\n\nSecond\n09:45\n10:00',
        additionalInfoHtml: '<p><b>First</b>\n\nSecond</p><pre><code>09:45\n10:00</code></pre>'
      }, 'en');

      expect(result).toContain('<p><b>First</b><br><br>Second</p><pre><code>09:45\n10:00</code></pre>');
    });
    it('uses the announcement layout and preserves native lists in the Rich Message preview', () => {
      const ride = {
        id: '123',
        title: 'Sunday ride',
        date: new Date('2025-03-30T10:00:00Z'),
        additionalInfo: 'Lights\nWater',
        additionalInfoHtml: '<ul><li><p>Lights</p></li><li><p>Water</p></li></ul>'
      };
      const preview = messageFormatter.formatRidePreview(ride, 'en');
      const announcement = messageFormatter.formatRideMessage(ride, null, { lang: 'en' });
      expect(preview).toContain(ride.additionalInfoHtml);
      expect(preview).toContain('<tg-time ');
      expect(preview.startsWith('<aside>Preview</aside>\n')).toBe(true);
      expect(announcement.startsWith(preview.slice('<aside>Preview</aside>\n'.length))).toBe(true);
    });

    it.each(['en', 'ru'])('returns placeholder when title is null (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: null }, language);
      expect(result).toBe(`<aside>${tr(language, 'wizard.preview.heading')}</aside>\n${tr(language, 'wizard.preview.placeholder')}`);
    });

    it.each(['en', 'ru'])('renders title-only header when other fields are null (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Evening Ride' }, language);
      expect(result).toContain('Evening Ride');
      expect(result).not.toContain(tr(language, 'formatter.participation.joined'));
      expect(result).not.toContain(tr(language, 'formatter.participation.thinking'));
    });

    it.each(['en', 'ru'])('renders title, date and category when set (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({
        title: 'Morning Ride',
        date: new Date('2026-07-21T10:00:00Z'),
        category: 'road'
      }, language);
      expect(result).toContain('Morning Ride');
      expect(result).toContain(tr(language, 'formatter.labels.when'));
      expect(result).toContain(tr(language, 'formatter.labels.category'));
    });

    it.each(['en', 'ru'])('skips optional fields when null (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', organizer: null, meetingPoint: null }, language);
      expect(result).not.toContain(tr(language, 'formatter.labels.organizer'));
      expect(result).not.toContain(tr(language, 'formatter.labels.meetingPoint'));
    });

    it.each(['en', 'ru'])('renders route as HTML anchor link (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({
        title: 'Test',
        routeLink: 'https://strava.com/routes/123'
      }, language);
      expect(result).toContain('<a href="https://strava.com/routes/123">');
    });

    it.each(['en', 'ru'])('HTML-escapes routeLink special characters in href (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({
        title: 'Test',
        routeLink: 'https://example.com/route?foo=1&bar=2'
      }, language);
      expect(result).toContain('href="https://example.com/route?foo=1&amp;bar=2"');
      expect(result).not.toContain('href="https://example.com/route?foo=1&bar=2"');
    });

    it.each(['en', 'ru'])('renders distance with km unit (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', distance: 45 }, language);
      expect(result).toContain('45');
      expect(result).toContain(tr(language, 'formatter.units.km'));
    });

    it.each(['en', 'ru'])('renders duration via formatDuration (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', duration: 90 }, language);
      expect(result).toContain(tr(language, 'formatter.labels.duration'));
    });

    it.each(['en', 'ru'])('renders speed range when speedMin and speedMax are set (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', speedMin: 25, speedMax: 28 }, language);
      expect(result).toContain(tr(language, 'formatter.labels.speed'));
    });

    it.each(['en', 'ru'])('renders average before cruising speed (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({
        title: 'Test', speedMin: 24, speedMax: 24, cruisingSpeedMin: 28, cruisingSpeedMax: 30
      }, language);
      const averageLabel = tr(language, 'formatter.labels.speed');
      const cruisingLabel = tr(language, 'formatter.labels.cruisingSpeed');
      expect(result).toContain(`⚡ ${averageLabel}: ~24`);
      expect(result).toContain(`🛣️ ${cruisingLabel}: 28-30`);
      expect(result.indexOf(averageLabel)).toBeLessThan(result.indexOf(cruisingLabel));
    });

    it.each(['en', 'ru'])('HTML-escapes title with special characters (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: '<script>alert("XSS")</script>' }, language);
      expect(result).not.toContain('<script>');
      expect(result).toContain('&lt;script&gt;');
    });

    it.each(['en', 'ru'])('HTML-escapes organizer name (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', organizer: 'John & Jane' }, language);
      expect(result).toContain('John &amp; Jane');
    });

    it.each(['en', 'ru'])('renders additionalInfo when set (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', additionalInfo: 'Bring lights' }, language);
      expect(result).toContain('Bring lights');
      expect(result).toContain(tr(language, 'formatter.labels.additionalInfo'));
    });

    it.each(['en', 'ru'])('does not include participation section (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Full Ride', date: new Date(), category: 'road', distance: 50 }, language);
      expect(result).not.toContain(tr(language, 'formatter.participation.joined'));
      expect(result).not.toContain(tr(language, 'formatter.participation.thinking'));
      expect(result).not.toContain(tr(language, 'formatter.participation.notInterested'));
    });

    it.each(['en', 'ru'])('does not include #Ride ID footer (%s)', (language) => {
      const result = messageFormatter.formatRidePreview({ title: 'Test', id: 'abc123' }, language);
      expect(result).not.toContain('#Ride');
      expect(result).not.toContain('abc123');
    });
  });
});
