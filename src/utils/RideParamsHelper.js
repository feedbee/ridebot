import { config } from '../config.js';
import { t } from '../i18n/index.js';
import { escapeHtml } from './html-escape.js';
import { TelegramRichText } from './telegram-rich-text.js';
import { FORMATTED_PARAM_FIELDS, formatMeetingInput, joinFormattedMeetingPoints } from './ride-formatted-fields.js';

const MULTILINE_FIELDS = new Set(['title', 'organizer', 'meet', 'info', 'route', 'speed', 'cruisingSpeed']);
const LINE_LIST_FIELDS = new Set(['route', 'speed', 'cruisingSpeed']);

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
    const { params, unknownParams, error } = this.parseFormattedRideParams({ text });
    return { params, unknownParams, ...(error ? { error } : {}) };
  }

  /** Parse parameters with UTF-16 ranges into the original Telegram content. */
  static parseFormattedRideParams(message) {
    const source = TelegramRichText.read(message);
    const params = {};
    const formattedParams = {};
    const meetingRanges = [];
    const unknownParams = [];
    let offset = 0;
    const lines = source.text.split('\n').map(raw => {
      const line = { text: raw.replace(/\r$/, ''), start: offset };
      offset += raw.length + 1;
      return line;
    });
    const result = () => ({ params, unknownParams, formattedParams, text: source.text });
    const failure = (key, parameter) => ({ ...result(), error: { key, parameter } });
    const isParameterLine = line => !source.blocks || source.blocks.some(block =>
      block.kind === 'paragraph' && block.start <= line.start && line.start < block.end
    );

    for (let index = 1; index < lines.length; index++) {
      const line = lines[index];
      const match = line.text.match(/^\s*([\w.]+)\s*:\s*(.+)$/);
      const key = match && this.normalizeParamKey(match[1]);
      if (!key) {
        unknownParams.push(match ? match[1] : line.text.trim());
        continue;
      }

      let value = match[2].trim();
      let start = line.start + line.text.length - match[2].trimStart().length;
      let end = start + value.length;
      const multiline = value === '<<' && isParameterLine(line);
      if (multiline) {
        if (!MULTILINE_FIELDS.has(key)) return failure('multilineUnsupported', key);
        const first = index + 1;
        const bodyStart = lines[first]?.start ?? source.text.length;
        const isClosingLine = candidate => {
          if (candidate.text.trim() !== '>>' || !isParameterLine(candidate)) return false;
          const markerStart = candidate.start + candidate.text.indexOf('>>');
          return !source.isInsideBlockEntity?.(markerStart, bodyStart);
        };
        index = first;
        while (index < lines.length && !isClosingLine(lines[index])) index++;
        if (index === lines.length) return failure('multilineUnclosed', key);
        if (index === first) return failure('multilineEmpty', key);
        start = lines[first].start;
        end = lines[index - 1].start + lines[index - 1].text.length;
        value = source.text.slice(start, end);
        if (!value.trim()) return failure('multilineEmpty', key);
      }

      if (LINE_LIST_FIELDS.has(key)) {
        const entries = multiline ? value.split('\n').map(entry => entry.trim()).filter(Boolean) : [value];
        const previous = params[key] ?? [];
        const values = [].concat(previous, entries);
        params[key] = key === 'route' || values.length > 1 ? values : values[0];
      } else if (key === 'meet') {
        meetingRanges.push({ start, end, value });
      } else {
        params[key] = key === 'when' ? source.dateInput(start, end) : value;
      }

      const field = FORMATTED_PARAM_FIELDS[key];
      if (field && key !== 'meet') {
        delete formattedParams[key];
        const formatted = source.format(field, start, end);
        if (formatted.html !== escapeHtml(value)) formattedParams[key] = formatted;
      }
    }

    if (meetingRanges.length === 1) {
      const [{ start, end, value }] = meetingRanges;
      params.meet = value;
      const formatted = formatMeetingInput(source, start, end);
      if (formatted.html !== escapeHtml(formatted.text)) formattedParams.meet = formatted;
    } else if (meetingRanges.length > 1) {
      params.meet = meetingRanges.map(({ value }) => value);
      const values = meetingRanges.map(({ start, value: text }) => {
        const first = start + text.length - text.trimStart().length;
        return source.format(FORMATTED_PARAM_FIELDS.meet, first, first + text.trim().length);
      });
      if (values.some(value => value.html !== escapeHtml(value.text))) {
        formattedParams.meet = joinFormattedMeetingPoints(values);
      }
    }
    return result();
  }
}
