/**
 * @jest-environment node
 */

import { jest } from '@jest/globals';

import { AiRideService } from '../../services/AiRideService.js';

describe('AiRideService', () => {
  let service;
  let mockGenerateJson;
  let warn;
  let logError;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    logError = jest.spyOn(console, 'error').mockImplementation(() => {});
    mockGenerateJson = jest.fn();
    service = new AiRideService({ name: 'gemini', model: 'test-model', generateJson: mockGenerateJson });
  });

  afterEach(() => {
    warn.mockRestore();
    logError.mockRestore();
  });

  describe('parseRideText', () => {
    it('returns service_unavailable when no provider is configured', async () => {
      expect(await new AiRideService().parseRideText('Tomorrow at 6pm')).toEqual({
        params: null, error: 'service_unavailable'
      });
    });

    it('returns parsed params when AI returns valid JSON', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Evening Ride","when":"tomorrow at 6pm","category":"road","dist":"50","chat":"https://t.me/evening_chat"}'
      );

      const { params, error } = await service.parseRideText('Evening road ride tomorrow 6pm 50km');

      expect(error).toBeNull();
      expect(params).toMatchObject({
        title: 'Evening Ride',
        when: 'tomorrow at 6pm',
        category: 'road',
        dist: '50',
        chat: 'https://t.me/evening_chat'
      });
    });

    it('strips markdown fences from AI response', async () => {
      mockGenerateJson.mockResolvedValue(
        '```json\n{"title":"Morning Ride","when":"Saturday 9am"}\n```'
      );

      const { params, error } = await service.parseRideText('Morning ride Saturday 9am');

      expect(error).toBeNull();
      expect(params.title).toBe('Morning Ride');
    });

    it('returns error when AI returns invalid JSON', async () => {
      mockGenerateJson.mockResolvedValue(
        'Sorry, I cannot help with that.'
      );

      const { params, error } = await service.parseRideText('some text');

      expect(params).toBeNull();
      expect(error).toBe('invalid_response');
    });

    it.each([
      ['Error', 503, false],
      ['TimeoutError', null, true]
    ])('logs safe metadata for provider failures (%s)', async (name, httpStatus, timedOut) => {
      mockGenerateJson.mockRejectedValue(Object.assign(new Error('Sensitive SDK details'), {
        name, status: httpStatus
      }));

      const { params, error } = await service.parseRideText('some text');

      expect(params).toBeNull();
      expect(error).toBe('service_unavailable');
      expect(warn).not.toHaveBeenCalled();
      expect(logError.mock.calls).toEqual([['/airide AI request failed', {
        provider: 'gemini', model: 'test-model', durationMs: expect.any(Number), httpStatus, timedOut
      }]]);
    });

    it.each([
      '{"title":"Gravel ride","duration":90}',
      '{"title":["Gravel ride"]}',
      '{"chat":{"url":"https://t.me/coordination"}}',
      '{"dist":{"toString":"bad"}}',
      '{"dist":1e999}'
    ])('rejects JSON with unsupported field values (%s)', async (text) => {
      mockGenerateJson.mockResolvedValue(text);

      expect(await service.parseRideText('Gravel ride tomorrow')).toEqual({
        params: null, error: 'invalid_response'
      });
    });

    it('accepts a finite numeric distance from the model', async () => {
      mockGenerateJson.mockResolvedValue('{"dist":55}');

      expect(await service.parseRideText('55 km')).toEqual({
        params: { dist: 55 }, error: null
      });
    });

    it('omits empty string fields from returned params', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Ride","when":"tomorrow","organizer":"","dist":""}'
      );

      const { params } = await service.parseRideText('Ride tomorrow');

      expect(params).not.toHaveProperty('organizer');
      expect(params).not.toHaveProperty('dist');
    });

    it('omits null fields from returned params', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Ride","when":"tomorrow","meet":null}'
      );

      const { params } = await service.parseRideText('Ride tomorrow');

      expect(params).not.toHaveProperty('meet');
    });

    it('preserves nested settings from AI output', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Ride","when":"tomorrow","settings":{"notifyParticipation":false}}'
      );

      const { params, error } = await service.parseRideText('Ride tomorrow without participation notifications');

      expect(error).toBeNull();
      expect(params).toMatchObject({
        title: 'Ride',
        when: 'tomorrow',
        settings: {
          notifyParticipation: false
        }
      });
    });

    it('truncates input longer than 2000 chars before sending to API', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Ride","when":"tomorrow"}'
      );

      const longText = 'a'.repeat(3000);
      await service.parseRideText(longText);

      const calledUserMessage = mockGenerateJson.mock.calls[0][0].userMessage;
      expect(calledUserMessage.length).toBeLessThanOrEqual(2000);
    });

    it('includes UPDATE MODE context when isUpdate is true', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"when":"next Sunday","dist":"80"}'
      );

      await service.parseRideText('change date to next Sunday', { isUpdate: true });

      const { systemPrompt } = mockGenerateJson.mock.calls[0][0];
      expect(systemPrompt).toContain('UPDATE MODE');
    });

    it('combines originalText and followUpText for re-parse', async () => {
      mockGenerateJson.mockResolvedValue(
        '{"title":"Road Ride","when":"tomorrow 9am"}'
      );

      await service.parseRideText('Road ride tomorrow', {
        originalText: 'Road ride 50km',
        followUpText: '9am tomorrow'
      });

      const calledUserMessage = mockGenerateJson.mock.calls[0][0].userMessage;
      expect(calledUserMessage).toContain('Road ride 50km');
      expect(calledUserMessage).toContain('9am tomorrow');
    });

    it('instructs AI to distinguish coordination chat from other links', async () => {
      mockGenerateJson.mockResolvedValue('{"title":"Ride","when":"tomorrow"}');

      await service.parseRideText('ride tomorrow');

      const calledSystem = mockGenerateJson.mock.calls[0][0].systemPrompt;
      expect(calledSystem).toContain('coordination chat');
      expect(calledSystem).toContain('Do not map route links');
      expect(calledSystem).toContain('arbitrary URLs');
    });

    describe('dialog mode (dialogMessages option)', () => {
      it('sends numbered messages as combined user message', async () => {
        mockGenerateJson.mockResolvedValue(
          '{"title":"Ride","when":"tomorrow 9am","speed":"25-28"}'
        );

        await service.parseRideText('', {
          dialogMessages: ['road ride tomorrow 9am', 'speed 25-28']
        });

        const calledUserMessage = mockGenerateJson.mock.calls[0][0].userMessage;
        expect(calledUserMessage).toContain('[1] road ride tomorrow 9am');
        expect(calledUserMessage).toContain('[2] speed 25-28');
      });

      it('includes multi-turn context in system prompt', async () => {
        mockGenerateJson.mockResolvedValue('{"title":"Ride","when":"tomorrow"}');

        await service.parseRideText('', {
          dialogMessages: ['ride tomorrow']
        });

        const calledSystem = mockGenerateJson.mock.calls[0][0].systemPrompt;
        expect(calledSystem).toContain('multi-turn');
      });

      it('does NOT include UPDATE MODE when only dialogMessages provided', async () => {
        mockGenerateJson.mockResolvedValue('{"title":"Ride","when":"tomorrow"}');

        await service.parseRideText('', {
          dialogMessages: ['change speed']
        });

        const { systemPrompt } = mockGenerateJson.mock.calls[0][0];
        expect(systemPrompt).toContain('CREATE MODE');
      });

      it('provides clear-field instructions in the update dialog', async () => {
        mockGenerateJson.mockResolvedValue('{"chat":"-"}');

        const result = await service.parseRideText('', {
          isUpdate: true,
          dialogMessages: ['Удали ссылку на чат из существующей поездки.']
        });

        const { systemPrompt, userMessage } = mockGenerateJson.mock.calls[0][0];
        expect(systemPrompt).toContain('Omit unchanged fields');
        expect(systemPrompt).toContain('{"chat":"-"}');
        expect(userMessage).toBe('[1] Удали ссылку на чат из существующей поездки.');
        expect(result).toEqual({ params: { chat: '-' }, error: null });
      });

      it.each(['title', 'when'])('rejects attempts to clear the required %s field', async (field) => {
        mockGenerateJson.mockResolvedValue(JSON.stringify({ [field]: ' - ' }));

        const result = await service.parseRideText('', {
          isUpdate: true,
          dialogMessages: [`Remove the ${field}.`]
        });

        expect(result).toEqual({ params: null, error: 'invalid_response' });
      });

      it('truncates individual messages exceeding 2000 chars', async () => {
        mockGenerateJson.mockResolvedValue('{"title":"Ride","when":"tomorrow"}');

        const longMsg = 'x'.repeat(3000);
        await service.parseRideText('', { dialogMessages: [longMsg] });

        const calledUserMessage = mockGenerateJson.mock.calls[0][0].userMessage;
        // [1] prefix + 2000 chars of x
        expect(calledUserMessage.replace('[1] ', '').length).toBeLessThanOrEqual(2000);
      });
    });
  });
});
