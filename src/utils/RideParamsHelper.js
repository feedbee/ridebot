import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { escapeHtml } from './html-escape.js';
import { TelegramRichText } from './telegram-rich-text.js';

const FORMATTED_PARAMS = new Set(['organizer', 'meet', 'info']);

export class RideParamsHelper {
  /**
   * Valid ride parameters and their descriptions
   * @type {Object.<string, string>}
   */
  static VALID_PARAMS = RideParamsHelper.getValidParams();

  static getValidParams(language = config.i18n.defaultLanguage) {
    const translate = (key) => t(language, key, {}, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });

    return {
      title: translate('params.title'),
      category: translate('params.category'),
      organizer: translate('params.organizer'),
      when: translate('params.when'),
      meet: translate('params.meet'),
      route: translate('params.route'),
      dist: translate('params.dist'),
      duration: translate('params.duration'),
      speed: translate('params.speed'),
      cruisingSpeed: translate('params.cruisingSpeed'),
      info: translate('params.info'),
      'settings.notifyParticipation': translate('params.settingsNotifyParticipation'),
      'settings.allowReposts': translate('params.settingsAllowReposts'),
      id: translate('params.id')
    };
  }

  static normalizeParamKey(rawKey) {
    const normalizedKey = rawKey.trim().toLowerCase();
    return Object.keys(RideParamsHelper.VALID_PARAMS).find(
      key => key.toLowerCase() === normalizedKey
    ) || null;
  }

  /**
   * Parse ride parameters from text
   * @param {string} text - Text to parse
   * @returns {{params: Object, unknownParams: Array<string>}} - Parsed parameters and any unknown parameters
   */
  static parseRideParams(text) {
    const lines = text.split('\n').slice(1); // Skip command line
    const params = {};
    const unknownParams = [];

    for (const line of lines) {
      const match = line.match(/^\s*([\w.]+)\s*:\s*(.+)$/);
      if (match) {
        const [_, key, value] = match;
        const canonicalKey = RideParamsHelper.normalizeParamKey(key);
        
        if (canonicalKey) {
          const trimmedValue = value.trim();
          if (canonicalKey === 'route') {
            if (!params.route) {
              params.route = [];
            }
            params.route.push(trimmedValue);
          } else {
            params[canonicalKey] = trimmedValue;
          }
        } else {
          unknownParams.push(key.trim());
        }
      } else {
        unknownParams.push(line.trim());
      }
    }

    return { params, unknownParams };
  }

  /**
   * Parse command parameters and preserve formatting for supported value spans.
   * The existing plain parser result remains unchanged.
   * @param {Object} message - Telegram text or Rich Message payload
   * @returns {{params: Object, unknownParams: string[], formattedParams: Object, text: string}}
   */
  static parseFormattedRideParams(message) {
    const source = TelegramRichText.toTextMessage(message);
    const parsed = this.parseRideParams(source.text);
    const formattedParams = {};
    const lines = source.text.split('\n');
    let lineOffset = (lines[0]?.length || 0) + 1;

    for (const line of lines.slice(1)) {
      const match = line.match(/^\s*([\w.]+)\s*:\s*(.+)$/);
      const canonicalKey = match ? this.normalizeParamKey(match[1]) : null;
      if (canonicalKey && FORMATTED_PARAMS.has(canonicalKey)) {
        delete formattedParams[canonicalKey];
        const rawValue = match[2];
        const leadingWhitespace = rawValue.length - rawValue.trimStart().length;
        const value = rawValue.trim();
        const valueStartInLine = line.lastIndexOf(rawValue) + leadingWhitespace;
        const start = lineOffset + valueStartInLine;
        const end = start + value.length;
        const entities = source.entities.flatMap(entity => {
          const entityStart = entity.offset;
          const entityEnd = entity.offset + entity.length;
          const clippedStart = Math.max(start, entityStart);
          const clippedEnd = Math.min(end, entityEnd);
          if (clippedStart >= clippedEnd) return [];
          return [{
            ...entity,
            offset: clippedStart - start,
            length: clippedEnd - clippedStart
          }];
        });
        const formatted = TelegramRichText.fromText(value, entities, {
          allowBlocks: canonicalKey === 'info'
        });
        if (formatted.html !== escapeHtml(value)) formattedParams[canonicalKey] = formatted;
      }
      lineOffset += line.length + 1;
    }

    return { ...parsed, formattedParams, text: source.text };
  }
} 
