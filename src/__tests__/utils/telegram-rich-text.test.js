/**
 * @jest-environment node
 */

import { TelegramRichText } from '../../utils/telegram-rich-text.js';

describe('TelegramRichText', () => {
  it('preserves formatting around blank lines', () => {
    expect(TelegramRichText.renderStoredHtml('<b>One\n\nTwo\n</b>', 'One\n\nTwo\n'))
      .toBe('<b>One\n\nTwo\n</b>');
  });
  describe('regular message entities', () => {
    it('converts nested entities and escapes unformatted text', () => {
      const result = TelegramRichText.fromText(
        'Meet <here> now',
        [
          { type: 'bold', offset: 5, length: 6 },
          { type: 'italic', offset: 6, length: 4 }
        ]
      );

      expect(result).toEqual({
        text: 'Meet <here> now',
        html: 'Meet <b>&lt;<i>here</i>&gt;</b> now'
      });
    });

    it('uses Telegram UTF-16 offsets around emoji', () => {
      const result = TelegramRichText.fromText(
        '🚲 Start',
        [{ type: 'bold', offset: 3, length: 5 }]
      );

      expect(result.html).toBe('🚲 <b>Start</b>');
    });

    it('renders safe links, text mentions, custom emoji, and date-time entities', () => {
      const result = TelegramRichText.fromText(
        'map user 🚲 tomorrow',
        [
          { type: 'text_link', offset: 0, length: 3, url: 'https://example.com/?a=1&b=2' },
          { type: 'text_mention', offset: 4, length: 4, user: { id: 42 } },
          { type: 'custom_emoji', offset: 9, length: 2, custom_emoji_id: '123456' },
          { type: 'date_time', offset: 12, length: 8, unix_time: 1790000000, date_time_format: 'dt' }
        ]
      );

      expect(result.html).toBe(
        '<a href="https://example.com/?a=1&amp;b=2">map</a> ' +
        '<a href="tg://user?id=42">user</a> ' +
        '<tg-emoji emoji-id="123456">🚲</tg-emoji> ' +
        '<tg-time unix="1790000000" format="dt">tomorrow</tg-time>'
      );
    });

    it('drops unsafe link behavior but preserves escaped link text', () => {
      const result = TelegramRichText.fromText(
        'click <me>',
        [{ type: 'text_link', offset: 0, length: 10, url: 'javascript:alert(1)' }]
      );

      expect(result.html).toBe('click &lt;me&gt;');
    });

    it('falls back to escaped plain text for crossing or invalid ranges', () => {
      expect(TelegramRichText.fromText('abcdefgh', [
        { type: 'bold', offset: 0, length: 5 },
        { type: 'italic', offset: 3, length: 5 }
      ]).html).toBe('abcdefgh');

      expect(TelegramRichText.fromText('<unsafe>', [
        { type: 'bold', offset: 20, length: 1 }
      ]).html).toBe('&lt;unsafe&gt;');
    });
  });

  describe('Rich Messages', () => {
    const richMessage = {
      blocks: [
        {
          type: 'paragraph',
          text: ['Meet at ', { type: 'bold', text: 'noon' }]
        },
        {
          type: 'blockquote',
          blocks: [{ type: 'paragraph', text: { type: 'spoiler', text: 'Secret route' } }]
        },
        {
          type: 'list',
          items: [
            { label: '•', blocks: [{ type: 'paragraph', text: 'Bring lights' }] },
            { label: '•', blocks: [{ type: 'paragraph', text: { type: 'italic', text: 'Bring water' } }] }
          ]
        }
      ]
    };

    it('preserves supported blocks for additional information', () => {
      const result = TelegramRichText.fromRichMessage(richMessage, { allowBlocks: true });

      expect(result.text).toBe('Meet at noon\nSecret route\nBring lights\nBring water');
      expect(result.html).toBe(
        '<p>Meet at <b>noon</b></p>' +
        '<blockquote><p><tg-spoiler>Secret route</tg-spoiler></p></blockquote>' +
        '<ul><li><p>Bring lights</p></li><li><p><i>Bring water</i></p></li></ul>'
      );
    });

    it('flattens blocks while retaining inline formatting for inline fields', () => {
      const result = TelegramRichText.fromRichMessage(richMessage, { allowBlocks: false });

      expect(result.text).toBe('Meet at noon\nSecret route\nBring lights\nBring water');
      expect(result.html).toBe(
        'Meet at <b>noon</b><br>' +
        '<tg-spoiler>Secret route</tg-spoiler><br>' +
        'Bring lights<br><i>Bring water</i>'
      );
    });

    it('downgrades active and unsupported blocks to their textual captions', () => {
      const result = TelegramRichText.fromRichMessage({
        blocks: [
          { type: 'heading', size: 2, text: 'Heading' },
          { type: 'photo', photo: { file_id: 'secret' }, caption: { text: 'Photo caption' } },
          { type: 'buttons', buttons: [{ type: 'url', text: 'Open', url: 'https://example.com' }] }
        ]
      }, { allowBlocks: true });

      expect(result.text).toBe('Heading\nPhoto caption');
      expect(result.html).toBe('<p>Heading</p><p>Photo caption</p>');
      expect(result.html).not.toContain('secret');
      expect(result.html).not.toContain('https://example.com');
    });

    it('keeps textual content while downgrading unsupported structured blocks', () => {
      const result = TelegramRichText.fromRichMessage({
        blocks: [
          { type: 'mathematical_expression', expression: 'x < y' },
          { type: 'pullquote', text: 'Centered quote', credit: 'Rider' },
          {
            type: 'table',
            cells: [[{ text: 'A' }, { text: { type: 'bold', text: 'B' } }]],
            caption: 'Table caption'
          },
          {
            type: 'details',
            summary: 'More',
            blocks: [{ type: 'paragraph', text: 'Hidden details' }]
          }
        ]
      }, { allowBlocks: true });

      expect(result.text).toContain('x < y');
      expect(result.text).toContain('Centered quote');
      expect(result.text).toContain('Table caption');
      expect(result.text).toContain('A');
      expect(result.text).toContain('B');
      expect(result.text).toContain('More');
      expect(result.text).toContain('Hidden details');
      expect(result.html).not.toContain('<table');
      expect(result.html).not.toContain('<details');
    });

    it('supports safe nested RichText links and date-time values', () => {
      const result = TelegramRichText.fromRichMessage({
        blocks: [{
          type: 'paragraph',
          text: [
            { type: 'url', url: 'https://example.com', text: { type: 'underline', text: 'map' } },
            ' ',
            { type: 'date_time', unix_time: 1790000000, date_time_format: 'dt', text: 'tomorrow' }
          ]
        }]
      }, { allowBlocks: true });

      expect(result.html).toBe(
        '<p><a href="https://example.com"><u>map</u></a> ' +
        '<tg-time unix="1790000000" format="dt">tomorrow</tg-time></p>'
      );
    });

    it('keeps quotation credits paired with their plain text', () => {
      const result = TelegramRichText.fromRichMessage({
        blocks: [{
          type: 'blockquote',
          blocks: [{ type: 'paragraph', text: { type: 'italic', text: 'Ride safely' } }],
          credit: 'Organizer'
        }]
      }, { allowBlocks: true });

      expect(result.text).toBe('Ride safely\nOrganizer');
      expect(result.html).toBe(
        '<blockquote><p><i>Ride safely</i></p><cite>Organizer</cite></blockquote>'
      );
      expect(TelegramRichText.renderStoredHtml(result.html, result.text, { allowBlocks: true }))
        .toBe(result.html);
    });

    it('falls back to escaped text when the structure exceeds the depth limit', () => {
      let text = 'deep';
      for (let index = 0; index < 20; index += 1) {
        text = { type: 'bold', text };
      }

      const result = TelegramRichText.fromRichMessage({
        blocks: [{ type: 'paragraph', text }]
      }, { allowBlocks: true });

      expect(result).toEqual({ text: 'deep', html: '<p>deep</p>' });
    });
  });

  describe('message normalization', () => {
    it('normalizes both Telegram message representations', () => {
      expect(TelegramRichText.fromMessage({
        text: 'bold',
        entities: [{ type: 'bold', offset: 0, length: 4 }]
      })).toEqual({ text: 'bold', html: '<b>bold</b>' });

      expect(TelegramRichText.fromMessage({
        rich_message: { blocks: [{ type: 'paragraph', text: 'plain' }] }
      }, { allowBlocks: true })).toEqual({ text: 'plain', html: '<p>plain</p>' });
    });
  });

  describe('stored HTML validation', () => {
    it('accepts flattened line breaks and verifies the paired plain text', () => {
      expect(TelegramRichText.renderStoredHtml(
        '<b>First</b><br><i>Second</i>',
        'First\nSecond'
      )).toBe('<b>First</b><br><i>Second</i>');

      expect(TelegramRichText.renderStoredHtml(
        '<b>Different</b>',
        'Authoritative text'
      )).toBe('Authoritative text');
    });

    it('rejects decoded control characters and unsupported attributes in stored links', () => {
      expect(TelegramRichText.renderStoredHtml(
        '<a href="https://example.com&#10;javascript:alert(1)">Map</a>',
        'Map'
      )).toBe('Map');

      expect(TelegramRichText.renderStoredHtml(
        '<a href="https://example.com" onclick="alert(1)">Map</a>',
        'Map'
      )).toBe('Map');
    });
  });
});
