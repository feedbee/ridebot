/**
 * @jest-environment node
 */

import { RideParamsHelper } from '../../utils/RideParamsHelper.js';
import { formatMeetingInput } from '../../utils/ride-formatted-fields.js';
import { TelegramRichText } from '../../utils/telegram-rich-text.js';

describe('RideParamsHelper', () => {
  it('keeps styles on points when they are renumbered and reordered', () => {
    const text = 's2: West\ns1: East';
    const source = TelegramRichText.read({
      text, entities: [{ type: 'bold', offset: 0, length: text.length }]
    });

    expect(formatMeetingInput(source, 0, text.length)).toEqual({
      text: 'S1: East\nS2: West', html: 'S1: <b>East</b><br>S2: <b>West</b>'
    });
  });

  describe('parseFormattedRideParams', () => {
    it('keeps multiline values and mixes list blocks with repeated parameters', () => {
      const text = [
        '/newride', 'title: <<', 'Saturday', 'morning', '>>',
        'meet: <<', 'Park', 'South entrance', '>>', 'meet: Station',
        'speed: <<', '20', '25-27', '>>', 'speed: 30',
        'info: <<', 'Bring lights', '', 'speed: 12', '>>'
      ].join('\r\n');
      const result = RideParamsHelper.parseFormattedRideParams({
        text, entities: [{ type: 'bold', offset: text.indexOf('South entrance'), length: 14 }]
      });

      expect(result.error).toBeUndefined();
      expect(result.unknownParams).toEqual([]);
      expect(result.params).toEqual({
        title: 'Saturday\r\nmorning', meet: ['Park\r\nSouth entrance', 'Station'],
        speed: ['20', '25-27', '30'], info: 'Bring lights\r\n\r\nspeed: 12'
      });
      expect(result.formattedParams.meet.html).toBe('S1: Park\r\n<b>South entrance</b><br>S2: Station');
    });

    it('treats a delimiter inside a Telegram code block as notes content', () => {
      const body = 'first\n>>\nlast';
      const text = `/updateride #abc\ninfo: <<\n${body}\n>>\ndist: 25`;
      const parsed = RideParamsHelper.parseFormattedRideParams({
        text, entities: [{ type: 'pre', offset: text.indexOf(body), length: body.length }]
      });

      expect(parsed.params).toEqual({ info: body, dist: '25' });
      expect(parsed.formattedParams.info.html).toBe('<pre><code>first\n&gt;&gt;\nlast</code></pre>');
    });

    it.each([
      ['info: <<\nLights', 'multilineUnclosed', 'info'],
      ['info: <<\n\n>>', 'multilineEmpty', 'info'],
      ['when: <<\ntomorrow\n>>', 'multilineUnsupported', 'when']
    ])('reports malformed multiline input %p', (input, key, parameter) => {
      const { error } = RideParamsHelper.parseFormattedRideParams({ text: `/newride\n${input}` });
      expect(error).toEqual({ key, parameter });
    });

    it('uses the UTC timestamp of a Telegram entity as when', () => {
      const text = '/newride\nwhen: Tomorrow evening';
      const iso = '2026-12-17T17:00:41.000Z';
      const result = RideParamsHelper.parseFormattedRideParams({
        text, entities: [{ type: 'date_time', offset: text.indexOf('Tomorrow'), length: 16, unix_time: Date.parse(iso) / 1000 }]
      });
      expect(result.params.when).toBe(iso);
    });

    it('uses the same inline formula and nested style rules as wizard input', () => {
      const { formattedParams } = RideParamsHelper.parseFormattedRideParams({ rich_message: { blocks: [
        { type: 'paragraph', text: '/dupride #abc' },
        { type: 'paragraph', text: ['info: ', { type: 'mathematical_expression', expression: 'a<b' }] },
        { type: 'paragraph', text: ['meet: ', { type: 'bold', text: { type: 'italic', text: '🚲 Gate' } }] }
      ] } });
      expect(formattedParams.info.html).toBe('<tg-math>a&lt;b</tg-math>');
      expect(formattedParams.meet.html).toBe('<b><i>🚲 Gate</i></b>');
    });
    it('preserves formatting only inside supported parameter values', () => {
      const text = '/newride\ntitle: Plain title\nmeet: Main gate\ninfo: Bring lights';
      const meetOffset = text.indexOf('Main gate');
      const lightsOffset = text.indexOf('lights');

      const result = RideParamsHelper.parseFormattedRideParams({
        text,
        entities: [
          { type: 'bold', offset: meetOffset, length: 'Main gate'.length },
          { type: 'italic', offset: lightsOffset, length: 'lights'.length },
          { type: 'underline', offset: text.indexOf('title'), length: 'title'.length }
        ]
      });

      expect(result.params).toMatchObject({
        title: 'Plain title',
        meet: 'Main gate',
        info: 'Bring lights'
      });
      expect(result.formattedParams).toEqual({
        meet: { text: 'Main gate', html: '<b>Main gate</b>' },
        info: { text: 'Bring lights', html: 'Bring <i>lights</i>' }
      });
    });

    it('trims text and formatting together', () => {
      const text = '/updateride #abc\norganizer:   Fast Club   ';
      const offset = text.indexOf('Fast Club');

      const result = RideParamsHelper.parseFormattedRideParams({
        text,
        entities: [{ type: 'bold', offset, length: 'Fast Club'.length }]
      });

      expect(result.params.organizer).toBe('Fast Club');
      expect(result.formattedParams.organizer).toEqual({
        text: 'Fast Club',
        html: '<b>Fast Club</b>'
      });
    });

    it('accepts a Rich Message command and preserves inline formatting', () => {
      const result = RideParamsHelper.parseFormattedRideParams({
        rich_message: {
          blocks: [
            { type: 'paragraph', text: { type: 'bot_command', bot_command: '/updateride', text: '/updateride #abc' } },
            { type: 'paragraph', text: ['meet: Central ', { type: 'underline', text: 'Station' }] },
            { type: 'paragraph', text: ['info: ', { type: 'spoiler', text: 'Secret route' }] }
          ]
        }
      });

      expect(result.params).toMatchObject({ meet: 'Central Station', info: 'Secret route' });
      expect(result.formattedParams).toEqual({
        meet: { text: 'Central Station', html: 'Central <u>Station</u>' },
        info: { text: 'Secret route', html: '<tg-spoiler>Secret route</tg-spoiler>' }
      });
    });

    it('omits HTML metadata for unformatted supported values', () => {
      const result = RideParamsHelper.parseFormattedRideParams({
        text: '/newride\nmeet: Main gate'
      });

      expect(result.formattedParams).toEqual({});
    });

    it('lets a repeated plain value replace both text and earlier formatting', () => {
      const text = '/updateride #abc\norganizer: Bold gate\norganizer: Plain gate';
      const result = RideParamsHelper.parseFormattedRideParams({
        text,
        entities: [{ type: 'bold', offset: text.indexOf('Bold gate'), length: 9 }]
      });

      expect(result.params.organizer).toBe('Plain gate');
      expect(result.formattedParams).toEqual({});
    });

    it('preserves formatting across multiple meeting points', () => {
      const text = '/newride\nmeet: River gate\nmeet: Main square';
      const result = RideParamsHelper.parseFormattedRideParams({
        text,
        entities: [{ type: 'bold', offset: text.indexOf('River gate'), length: 10 }]
      });
      expect(result.params.meet).toEqual(['River gate', 'Main square']);
      expect(result.formattedParams.meet).toEqual({
        text: 'S1: River gate\nS2: Main square',
        html: 'S1: <b>River gate</b><br>S2: Main square'
      });
    });
  });

  describe('VALID_PARAMS', () => {
    it('should define all required ride parameters', () => {
      expect(RideParamsHelper.VALID_PARAMS).toBeDefined();
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('title');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('when');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('meet');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('route');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('dist');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('duration');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('speed');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('chat');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('info');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('category');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('settings.notifyParticipation');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('settings.allowReposts');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('settings.requireParticipationApproval');
      expect(Object.keys(RideParamsHelper.VALID_PARAMS)).toContain('id');
    });

    it('should provide descriptions for all parameters', () => {
      Object.values(RideParamsHelper.VALID_PARAMS).forEach(description => {
        expect(typeof description).toBe('string');
        expect(description.length).toBeGreaterThan(0);
      });
    });
  });

  describe('parseRideParams', () => {
    it('should parse ride parameters from text', () => {
      const text = `/newride
title: Sunday Morning Ride
when: Sunday 9am
meet: Coffee Shop
route: https://example.com/route
speed: 25-28
chat: t.me/example_chat
info: Bring water and snacks`;
      
      const { params, unknownParams } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({
        title: 'Sunday Morning Ride',
        when: 'Sunday 9am',
        meet: 'Coffee Shop',
        route: ['https://example.com/route'],
        speed: '25-28',
        chat: 't.me/example_chat',
        info: 'Bring water and snacks'
      });
      expect(unknownParams).toHaveLength(0);
    });

    it('should handle malformed parameter lines', () => {
      const text = `/newride
title: Sunday Morning Ride
when: Sunday 9am
This line has no parameter
meet: Coffee Shop`;
      
      const { params, unknownParams } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({
        title: 'Sunday Morning Ride',
        when: 'Sunday 9am',
        meet: 'Coffee Shop'
      });
      expect(unknownParams).toEqual(['This line has no parameter']);
    });

    it('should identify unknown parameters', () => {
      const text = `/newride
title: Sunday Morning Ride
when: Sunday 9am
location: Coffee Shop
pace: fast
weather: sunny`;
      
      const { params, unknownParams } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({
        title: 'Sunday Morning Ride',
        when: 'Sunday 9am'
      });
      expect(unknownParams).toEqual(['location', 'pace', 'weather']);
    });

    it('should handle empty input', () => {
      const text = `/newride`;
      
      const { params, unknownParams } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({});
      expect(unknownParams).toHaveLength(0);
    });

    it('should trim parameter values', () => {
      const text = `/newride
title:    Ride with spaces    
when:  10am   
meet:   Coffee Shop   `;
      
      const { params } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({
        title: 'Ride with spaces',
        when: '10am',
        meet: 'Coffee Shop'
      });
    });

    it('should normalize parameter keys to lowercase', () => {
      const text = `/newride
TITLE: Test Ride
WHEN: 10am
Meet: Coffee Shop`;
      
      const { params } = RideParamsHelper.parseRideParams(text);
      
      expect(params).toEqual({
        title: 'Test Ride',
        when: '10am',
        meet: 'Coffee Shop'
      });
    });

    it('should parse dotted settings keys using their canonical casing', () => {
      const text = `/updateride
settings.notifyParticipation: no
settings.allowReposts: yes
settings.requireParticipationApproval: yes`;

      const { params, unknownParams } = RideParamsHelper.parseRideParams(text);

      expect(params).toEqual({
        'settings.notifyParticipation': 'no',
        'settings.allowReposts': 'yes',
        'settings.requireParticipationApproval': 'yes'
      });
      expect(unknownParams).toHaveLength(0);
    });
  });
});
