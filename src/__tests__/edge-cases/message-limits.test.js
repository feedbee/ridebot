/**
 * @jest-environment node
 * 
 * Edge case tests for Telegram message length limits.
 * Telegram has a 4096 character limit for text messages.
 */

import { jest } from '@jest/globals';
import { MessageFormatter } from '../../formatters/MessageFormatter.js';
import { config } from '../../config.js';
import { t } from '../../i18n/index.js';
import * as cheerio from 'cheerio';

describe('Message Limits Edge Cases', () => {
  it('omits a disclosure that cannot fit instead of sending an empty shell', () => {
    const formatter = new MessageFormatter();
    const body = 'y'.repeat(MessageFormatter.MAX_MESSAGE_LENGTH);
    const html = formatter.formatRidePreview({
      title: 'Ride',
      additionalInfo: `More\n${body}`,
      additionalInfoHtml: `<details open><summary>More</summary><p>${body}</p></details>`
    }, 'en');

    expect(html).not.toContain('<details');
    expect(html).toContain(tr('en', 'formatter.truncateMarker').trim());
  });
  it('does not split a custom emoji at the preview length limit', () => {
    const formatter = new MessageFormatter();
    const prefix = 'a'.repeat(4027);
    const suffix = 'z'.repeat(100);
    const html = formatter.formatRidePreview({
      title: 'Ride',
      additionalInfo: `${prefix}🚲${suffix}`,
      additionalInfoHtml: `${prefix}<tg-emoji emoji-id="5350000010000000000">🚲</tg-emoji>${suffix}`
    }, 'en');

    expect(html).toContain(tr('en', 'formatter.truncateMarker').trim());
    expect(html).not.toContain('<tg-emoji emoji-id="5350000010000000000"></tg-emoji>');
  });

  it.each([false, true])('preserves the ride ID with calendar links or cancellation (%s)', cancelled => {
    const formatter = new MessageFormatter();
    const { message } = formatter.formatRideWithKeyboard({
      id: 'longride', title: 'Ride', date: new Date(), cancelled,
      additionalInfo: 'A'.repeat(5000)
    }, null, { lang: 'en', botUsername: 'testbot' });
    expect(message).toContain('<p>🎫 #Ride #longride</p>');
  });
  let messageFormatter;
  let originalDefaultLanguage;
  const tr = (language, key, params = {}) => t(language, key, params, { fallbackLanguage: 'en' });

  beforeEach(() => {
    messageFormatter = new MessageFormatter();
    originalDefaultLanguage = config.i18n.defaultLanguage;
  });

  afterEach(() => {
    config.i18n.defaultLanguage = originalDefaultLanguage;
  });

  it.each(['en', 'ru'])('should truncate messages that would exceed Telegram limit of 4096 chars (%s)', (language) => {
    config.i18n.defaultLanguage = language;
    // Create a ride that will generate a very long message
    const longText = 'A'.repeat(2000);
    const ride = {
      id: 'test123',
      title: longText,
      date: new Date('2025-10-10T10:00:00Z'),
      organizer: 'Test User',
      meetingPoint: longText,
      additionalInfo: longText,
      cancelled: false
    };

    const participants = Array.from({ length: 50 }, (_, i) => ({
      userId: i,
      username: `user${i}`,
      firstName: `First${i}`,
      lastName: `Last${i}`
    }));

    const result = messageFormatter.formatRideWithKeyboard(ride, participants);
    
    // Telegram's limit is 4096 characters for text messages
    // The formatter should truncate and add a marker
    expect(cheerio.load(result.message, {}, false).root().text().length).toBeLessThanOrEqual(4096);
    expect(result.message).toContain(tr(language, 'formatter.truncateMarker').trim());
    expect(result.message).toContain('🎫 #Ride #test123');
    expect(result.message.match(/<b>/g)?.length || 0).toBe(result.message.match(/<\/b>/g)?.length || 0);
  });

  it('should handle normal-sized messages within Telegram limits', () => {
    const ride = {
      id: 'test123',
      title: 'Evening Ride',
      date: new Date('2025-10-10T18:00:00Z'),
      organizer: 'John Doe',
      meetingPoint: 'Central Park',
      distance: 35,
      additionalInfo: 'Bring lights',
      cancelled: false
    };

    const participants = Array.from({ length: 10 }, (_, i) => ({
      userId: i,
      username: `user${i}`,
      firstName: `First${i}`,
      lastName: `Last${i}`
    }));

    const result = messageFormatter.formatRideWithKeyboard(ride, participants);
    
    // Normal messages should be well under the limit
    expect(result.message.length).toBeLessThan(4096);
    expect(result.message).toContain('Evening Ride');
  });
});
