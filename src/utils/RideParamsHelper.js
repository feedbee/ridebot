import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { escapeHtml } from './html-escape.js';
import { TelegramRichText } from './telegram-rich-text.js';
import { FORMATTED_PARAM_FIELDS } from './ride-formatted-fields.js';
import { meetingPointsToInput } from './start-points.js';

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
      chat: translate('params.chat'),
      info: translate('params.info'),
      'settings.notifyParticipation': translate('params.settingsNotifyParticipation'),
      'settings.allowReposts': translate('params.settingsAllowReposts'),
      'settings.requireParticipationApproval': translate('params.settingsRequireParticipationApproval'),
      'settings.participantLimit': translate('params.settingsParticipantLimit'),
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
    const { params, unknownParams } = this.parseFormattedRideParams({ text });
    return { params, unknownParams };
  }

  /** Parse each command line once, keeping the value's exact UTF-16 range. */
  static parseFormattedRideParams(message) {
    const source = TelegramRichText.read(message);
    const params = {};
    const formattedParams = {};
    const meetingValues = [];
    const unknownParams = [];
    const [command, ...lines] = source.text.split('\n');
    let offset = command.length + 1;
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      const match = line.match(/^\s*([\w.]+)\s*:\s*(.+)$/);
      const key = match && this.normalizeParamKey(match[1]);
      if (!key) {
        unknownParams.push(match ? match[1] : line.trim());
      } else {
        const value = match[2].trim();
        if (key === 'route') (params.route ??= []).push(value);
        else if (['speed', 'cruisingSpeed', 'meet'].includes(key) && params[key] !== undefined) {
          params[key] = [...(Array.isArray(params[key]) ? params[key] : [params[key]]), value];
        } else params[key] = value;

        const field = FORMATTED_PARAM_FIELDS[key];
        if (field) {
          const start = offset + line.length - match[2].trimStart().length;
          const formatted = source.format(field, start, start + value.length);
          if (key === 'meet') meetingValues.push(formatted);
          delete formattedParams[key];
          if (formatted.html !== escapeHtml(value)) formattedParams[key] = formatted;
        }
      }
      offset += rawLine.length + 1;
    }
    if (meetingValues.length > 1) {
      delete formattedParams.meet;
      if (meetingValues.some(value => value.html !== escapeHtml(value.text))) {
        formattedParams.meet = {
          text: meetingPointsToInput(meetingValues.map(value => value.text)),
          html: meetingValues.map((value, index) => `S${index + 1}: ${value.html}`).join('<br>')
        };
      }
    }
    return { params, unknownParams, formattedParams, text: source.text };
  }
}
