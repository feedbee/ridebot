import { formatGoogleMapsLinks } from '../utils/google-maps-links.js';
import { getMeetingPoints, getStartPoints, formatMeetingPoints } from '../utils/start-points.js';
import { normalizeRichLists } from '../utils/rich-lists.js';
import { formatSpeedField, getPaceGroups, groupParticipants } from '../utils/pace-groups.js';
import { config } from '../config.js';
import { escapeHtml } from '../utils/html-escape.js';
import { InlineKeyboard } from 'grammy';
import { DateParser } from '../utils/date-parser.js';
import { getCategoryLabel } from '../utils/category-utils.js';
import { t } from '../i18n/index.js';
import { formatSpeed } from '../utils/speed-utils.js';
import { getDerivedRouteLabel, getRideRoutes } from '../utils/route-links.js';
import { TelegramRichText } from '../utils/telegram-rich-text.js';
import * as cheerio from 'cheerio';

function compactRideParagraphs(html) {
  return html.replace('</h3>\n<p>', '</h3>\n<p><br>').replace(/<\/p>\s*<p>/g, '<br><br>');
}

function renderRideMeetingPoints(ride) {
  if (!ride.meetingPointHtml) return formatMeetingPoints(ride);

  const points = getMeetingPoints(ride);
  const html = TelegramRichText.renderField(ride.meetingPointHtml, ride.meetingPoint);
  if (points.length <= 1) return html;

  // Match HTML lines to the canonical S1/S2 text, including multiline points.
  const lines = html.split('<br>');
  let offset = 0;
  const items = points.map((point, index) => {
    const lineCount = point.split(/\r\n?|\n/).length;
    const item = lines.slice(offset, offset + lineCount).join('<br>');
    offset += lineCount;
    const plain = `S${index + 1}: ${point}`;
    const checked = TelegramRichText.renderStoredHtml(item, plain);
    return `<li>${checked === item ? item : formatGoogleMapsLinks(plain).replace(/\r\n?|\n/g, '<br>')}</li>`;
  });
  return offset === lines.length ? `<ul>${items.join('')}</ul>` : formatMeetingPoints(ride);
}

function* truncationTokens(html) {
  const tokens = html.match(/<(table|figure|tg-math-block|tg-math)>[\s\S]*?<\/\1>|<[^>]+>|&(?:#\d+|#x[\da-f]+|\w+);|[^<&]|[<&]/giu) || [];
  let details = [];
  let depth = 0;
  for (const token of tokens) {
    if (/^<details(?: open)?>$/.test(token)) depth++;
    if (!depth) {
      yield token;
      continue;
    }
    details.push(token);
    if (token === '</details>' && --depth === 0) {
      yield details.join('');
      details = [];
    }
  }
}

function truncateHtml(html, maxLength, marker) {
  if (visibleHtmlLength(html) <= maxLength) return html;
  const stack = [];
  let result = '';
  let visibleLength = 0;
  const markerHtml = `<p>${escapeHtml(marker.trim())}</p>`;
  const markerLength = visibleHtmlLength(markerHtml);

  for (const token of truncationTokens(html)) {
    const closing = token.match(/^<\/([a-z][a-z0-9-]*)>$/i);
    const opening = token.match(/^<([a-z][a-z0-9-]*)(?:\s[^>]*)?>$/i);
    const selfClosing = /^<(?:br|hr|img)(?:\s[^>]*)?\s*\/?\s*>$/i.test(token);
    const nextStack = [...stack];
    if (closing) {
      if (nextStack.at(-1) === closing[1].toLowerCase()) nextStack.pop();
    } else if (opening && !selfClosing) {
      nextStack.push(opening[1].toLowerCase());
    }
    const tokenLength = visibleTokenLength(token);
    const closingLength = nextStack.filter(tag => ['p', 'pre', 'blockquote', 'li'].includes(tag)).length;
    if (visibleLength + tokenLength + markerLength + closingLength > maxLength) break;
    result += token;
    visibleLength += tokenLength;
    stack.splice(0, stack.length, ...nextStack);
  }

  while (stack.length) result += `</${stack.pop()}>`;
  return result + markerHtml;
}

function visibleTokenLength(token) {
  if (/^<(?:table|figure|tg-math-block|tg-math|details(?: open)?)>/.test(token)) return visibleHtmlLength(token);
  if (/^<br\s*\/?\s*>$/i.test(token)) return 1;
  if (/^<\/(?:p|pre|blockquote|li)>$/i.test(token)) return 1;
  if (token.startsWith('<')) return 0;
  const numericEntity = token.match(/^&#(?:x([\da-f]+)|(\d+));$/i);
  if (numericEntity) {
    const codePoint = Number.parseInt(numericEntity[1] || numericEntity[2], numericEntity[1] ? 16 : 10);
    return Number.isInteger(codePoint) && codePoint <= 0x10FFFF
      ? String.fromCodePoint(codePoint).length
      : 1;
  }
  if (token.startsWith('&')) return 1;
  return token.length;
}

function visibleHtmlLength(html) {
  const $ = cheerio.load(html || '', {}, false);
  $('br').replaceWith('\n');
  $('p, pre, blockquote, li').each((_, element) => {
    $(element).append('\n');
  });
  return $.root().text().length;
}

import { parseTelegramChatLink } from '../utils/telegram-chat-link.js';

/**
 * Escape user-entered text and preserve its line breaks in Telegram Rich HTML.
 * @param {string} text - User-entered text
 * @returns {string} Escaped Rich HTML text
 */
function escapeRichText(text) {
  return escapeHtml(text).replace(/\r\n?|\n/g, '<br>');
}

/**
 * Handles formatting messages for display
 */
export class MessageFormatter {
  /**
   * Telegram's message length limit
   */
  static MAX_MESSAGE_LENGTH = 4096;

  translate(key, params = {}, language = config.i18n.defaultLanguage) {
    return t(language, key, params, {
      fallbackLanguage: config.i18n.fallbackLanguage,
      withMissingMarker: config.isDev
    });
  }

  escapeForRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  renderRouteLinks(ride, language = config.i18n.defaultLanguage) {
    const routes = getRideRoutes(ride);
    if (routes.length === 0) {
      return '';
    }

    return routes.map(route => {
      const label = route.label || getDerivedRouteLabel(route.url, language);
      return `<a href="${escapeHtml(route.url)}">${escapeHtml(label)}</a>`;
    }).join(', ');
  }

  /**
   * Render a validated Telegram coordination chat as a short HTML link.
   * @param {string} chat
   * @param {string} language
   * @returns {string}
   */
  renderChatLink(chat, language = config.i18n.defaultLanguage) {
    const result = parseTelegramChatLink(chat);
    if (result.error) return '';
    return `<a href="${escapeHtml(result.link)}">${this.translate('formatter.openChat', {}, language)}</a>`;
  }

  /**
   * Format a ride message with keyboard
   * @param {Object} ride - Ride object
   * @param {Object} participation - Participation object with joined, thinking, skipped arrays
   * @param {Object} options - Additional options for formatting
   * @param {boolean} options.isForCreator - Whether this message is for the ride creator
   * @returns {Object} - Object containing message text and keyboard
   */
  formatRideWithKeyboard(ride, participation, options = {}) {
    const language = options.lang || config.i18n.defaultLanguage;
    let message = this.formatRideMessage(ride, participation, options);
    
    // Truncate if message exceeds Telegram's limit
    if (visibleHtmlLength(message) > MessageFormatter.MAX_MESSAGE_LENGTH) {
      const truncateMarker = this.translate('formatter.truncateMarker', {}, language);
      const identifier = `🎫 #Ride #${escapeHtml(String(ride.id))}`;
      const footerOffset = message.lastIndexOf(identifier);
      if (footerOffset >= 0) {
        const footer = `<p>${identifier}</p>`;
        const body = message.slice(0, footerOffset) + message.slice(footerOffset + identifier.length);
        message = truncateHtml(
          body,
          MessageFormatter.MAX_MESSAGE_LENGTH - visibleHtmlLength(footer),
          truncateMarker
        ) + footer;
      } else {
        message = truncateHtml(message, MessageFormatter.MAX_MESSAGE_LENGTH, truncateMarker);
      }
    }
    
    const keyboard = this.getRideKeyboard(ride, language, options.isForCreator === true);
    
    return {
      message,
      keyboard,
      parseMode: 'HTML'
    };
  }

  /**
   * Get a standard ride keyboard with join/thinking/skip buttons
   * @param {Object} ride - Ride object
   * @returns {InlineKeyboard} - Keyboard markup
   */
  getRideKeyboard(ride, language = config.i18n.defaultLanguage, isForCreator = false) {
    const keyboard = new InlineKeyboard();
    
    // Don't add participation buttons for cancelled rides
    if (!ride.cancelled) {
      if (ride.settings?.requireParticipationApproval) {
        keyboard.text(this.translate('buttons.apply', {}, language), `apply:${ride.id}`);
        keyboard.text(this.translate('buttons.notParticipating', {}, language), `skip:${ride.id}`);
      } else {
        keyboard.text(this.translate('buttons.join', {}, language), `join:${ride.id}`);
        keyboard.text(this.translate('buttons.thinking', {}, language), `thinking:${ride.id}`);
        keyboard.text(this.translate('buttons.pass', {}, language), `skip:${ride.id}`);
      }
    }

    if (!ride.cancelled && getPaceGroups(ride).length) {
      keyboard.row();
      for (const group of getPaceGroups(ride)) keyboard.text(group, `pacegroup:${ride.id}:${group}`);
    }

    if (!ride.cancelled && getStartPoints(ride).length) {
      keyboard.row();
      for (const point of getStartPoints(ride)) keyboard.text(point, `startpoint:${ride.id}:${point}`);
    }

    if (isForCreator) {
      if (!ride.cancelled) {
        keyboard.row();
      }

      keyboard
        .text(this.translate('buttons.edit', {}, language), `rideowner:update:${ride.id}`)
        .text(this.translate('buttons.duplicate', {}, language), `rideowner:duplicate:${ride.id}`)
        .text(this.translate('buttons.delete', {}, language), `rideowner:delete:${ride.id}`);

      keyboard.row()
        .text(
          this.translate(ride.cancelled ? 'buttons.resumeRide' : 'buttons.cancelRide', {}, language),
          `rideowner:${ride.cancelled ? 'resume' : 'cancel'}:${ride.id}`
        )
        .text(this.translate('buttons.participants', {}, language), `rideowner:participants:${ride.id}`)
        .text(this.translate('buttons.settings', {}, language), `rideowner:settings:${ride.id}`);

      keyboard.row()
        .text(this.translate('buttons.publish', {}, language), `rideowner:publish:${ride.id}`);
    }

    return keyboard;
  }

  /**
   * Format participants list with consistent display logic
   * @param {Array} participants - Array of participant objects
   * @param {string} emptyMessage - Message to show when no participants
   * @returns {string} - Formatted participants list
   */
  formatParticipantsWithLogic(
    participants,
    emptyMessage = this.translate('formatter.noParticipantsYet'),
    language = config.i18n.defaultLanguage
  ) {
    return participants.length > 0
      ? this.formatParticipantsList(participants, language)
      : emptyMessage;
  }

  /**
   * Format a ride message
   * @param {Object} ride - Ride object
   * @param {Object} participation - Participation object with joined, thinking, skipped arrays
   * @param {Object} options - Additional options for formatting
   * @param {boolean} options.isForCreator - Whether this message is for the ride creator
   * @param {string} [options.botUsername] - Bot username used for the private calendar deep link
   * @returns {string} - Formatted message
   */
  formatRideMessage(ride, participation, options = {}) {
    const language = options.lang || config.i18n.defaultLanguage;
    const approvalRequired = ride.settings?.requireParticipationApproval === true;
    // Use DateParser for consistent timezone handling
    const formatParagraph = lines => `<p>${lines.join('<br>')}</p>\n`;
    // Insert user blocks only after compacting application-owned paragraphs so
    // their paragraph/list structure is not flattened by the legacy layout pass.
    const additionalInfoBlockToken = '\u0000RIDE_ADDITIONAL_INFO_BLOCK\u0000';
    let additionalInfoBlock = '';
    
    // Extract all participation categories
    const joinedParticipants = participation?.joined || [];
    const thinkingParticipants = participation?.thinking || [];
    const skippedParticipants = participation?.skipped || [];
    
    // Format participant counts and lists
    const participantCount = joinedParticipants.length;
    const thinkingCount = thinkingParticipants.length;
    const notInterestedCount = skippedParticipants.length;
    const participantLimit = ride.settings?.participantLimit ?? 0;
    const participantLimitLine = participantLimit > 0
      ? `${this.translate('formatter.labels.participantLimit', {}, language)}: ${participantLimit}<br>`
      : '';
    
    const participantsList = this.formatPaceGroupParticipants(ride, joinedParticipants, language)
      || this.translate('formatter.noOneJoinedYet', {}, language);
    
    // Conditional content - show empty content for hidden sections to avoid empty lines
    const thinkingContent = thinkingCount > 0 
      ? this.formatPaceGroupParticipants(ride, thinkingParticipants, language)
      : '';
    
    const notInterestedContent = notInterestedCount > 0
      ? notInterestedCount.toString()
      : '';
    
    // Build ride details with proper grouping
    let rideDetails = '';
    
    // Group 1: Title is already handled in the template
    
    // Group 2: When and Category
    const group2 = [];
    if (ride.date) {
      const { date, time } = DateParser.formatDateTime(ride.date, language);
      const unixTime = Math.floor(ride.date.getTime() / 1000);
      const datetime = `${date} ${this.translate('formatter.atWord', {}, language)} ${time}`;
      group2.push(`📅 ${this.translate('formatter.labels.when', {}, language)}: <tg-time unix="${unixTime}">${datetime}</tg-time>`);
    }
    if (ride.category) {
      group2.push(`🚵 ${this.translate('formatter.labels.category', {}, language)}: ${escapeHtml(getCategoryLabel(ride.category, language))}`);
    }
    if (group2.length) rideDetails += formatParagraph(group2);
    
    // Group 3: Organizer, Meeting point, Route
    const group3 = [];
    if (ride.organizer) {
      const organizer = TelegramRichText.renderField(ride.organizerHtml, ride.organizer);
      group3.push(`👤 ${this.translate('formatter.labels.organizer', {}, language)}: ${organizer}`);
    }
    if (ride.meetingPoint) {
      const multiple = getStartPoints(ride).length > 0;
      group3.push(`📍 ${this.translate('formatter.labels.meetingPoint', {}, language)}:${multiple ? '' : ' '}${renderRideMeetingPoints(ride)}`);
    }
    const rideRouteLinks = this.renderRouteLinks(ride, language);
    if (rideRouteLinks) {
      group3.push(`🗺️ ${this.translate('formatter.labels.route', {}, language)}: ${rideRouteLinks}`);
    }
    if (group3.length > 0) {
      rideDetails += formatParagraph(group3);
    }
    
    // Group 4: Distance, Duration, Speed
    const group4 = [];
    if (ride.distance) {
      group4.push(`📏 ${this.translate('formatter.labels.distance', {}, language)}: ${ride.distance} ${this.translate('formatter.units.km', {}, language)}`);
    }
    if (ride.duration) {
      group4.push(`⏱ ${this.translate('formatter.labels.duration', {}, language)}: ${this.formatDuration(ride.duration, language)}`);
    }
    if (formatSpeedField(ride, 'speed', language)) {
      group4.push(this.formatSpeedCharacteristic(ride, 'speed', '⚡', language).replace(/\n/g, '<br>'));
    }
    if (formatSpeedField(ride, 'cruisingSpeed', language)) {
      group4.push(this.formatSpeedCharacteristic(ride, 'cruisingSpeed', '🛣️', language).replace(/\n/g, '<br>'));
    }
    if (group4.length > 0) {
      rideDetails += formatParagraph(group4);
    }
    
    // Group 5: Coordination chat and additional info
    const chatLink = this.renderChatLink(ride.chat, language);
    if (chatLink) {
      rideDetails += formatParagraph([
        `💬 ${this.translate('formatter.labels.chat', {}, language)}: ${chatLink}`
      ]);
    }
    if (ride.additionalInfo) {
      const additionalInfo = ride.additionalInfoHtml ? TelegramRichText.renderField(
        ride.additionalInfoHtml,
        ride.additionalInfo,
        { allowBlocks: true }
      ) : formatGoogleMapsLinks(ride.additionalInfo).replace(/\r\n?|\n/g, '<br>');
      if (/<(?:p|pre|blockquote|ul|ol|table|figure|tg-math-block|h[1-6]|aside|footer|hr|details)(?:\s|>)/.test(additionalInfo)) {
        rideDetails += formatParagraph([
          `ℹ️ ${this.translate('formatter.labels.additionalInfo', {}, language)}:`
        ]);
        additionalInfoBlock = additionalInfo;
        rideDetails += additionalInfoBlockToken;
      } else {
        rideDetails += formatParagraph([
          `ℹ️ ${this.translate('formatter.labels.additionalInfo', {}, language)}: ${additionalInfo}`
        ]);
      }
    }
    
    // Normalize application-generated layout before inserting user blocks.
    const finishLayout = html => normalizeRichLists(compactRideParagraphs(html))
      .replace(additionalInfoBlockToken, () => additionalInfoBlock);
    if (options.preview) {
      return finishLayout(`<h3>🚲 ${escapeRichText(ride.title)}</h3>\n${rideDetails}`);
    }
    // Add cancellation instructions if the ride is cancelled
    const cancelledInstructions = ride.cancelled
      ? `\n<p>${this.translate('templates.cancelledMessage', {}, language)}</p>`
      : '';

    // Add share line for ride creator in private chat
    const shareBlock = options.isForCreator
      ? `<p>${this.translate('formatter.shareLine', { id: ride.id }, language)}</p>\n`
      : '';

    const groupChatBlock = ride.groupId
      ? `<p>${this.translate('formatter.groupChatLine', { id: ride.id }, language)}</p>\n`
      : '';

    const canLinkToCalendar = !ride.cancelled
      && /^\w+$/.test(options.botUsername || '')
      && /^\w+$/.test(ride.id || '');
    const calendarLine = canLinkToCalendar
      ? `<a href="https://t.me/${options.botUsername}?start=calendar_${ride.id}">${this.translate('buttons.addToCalendar', {}, language)}</a><br>`
      : '';
    const messageFields = {
      title: escapeRichText(ride.title),
      cancelledBadge: ride.cancelled ? ` ${this.translate('templates.cancelled', {}, language)}` : '',
      rideDetails,
      participantLimitLine,
      participantCount,
      participants: `${getPaceGroups(ride).length && joinedParticipants.length ? '<br>' : ''}${participantsList}`,
      thinkingLine: thinkingCount > 0
        ? `<br>🤔 ${this.translate(approvalRequired ? 'formatter.participation.applications' : 'formatter.participation.thinking', {}, language)} (${thinkingCount}): ${getPaceGroups(ride).length ? '<br>' : ''}${thinkingContent}`
        : '',
      notInterestedLine: notInterestedCount > 0
        ? `<br>🙅 ${this.translate(approvalRequired ? 'formatter.participation.rejectedOrDeclined' : 'formatter.participation.notInterested', {}, language)}: ${notInterestedContent}`
        : '',
      joinedLabel: this.translate(approvalRequired ? 'formatter.participation.accepted' : 'formatter.participation.joined', {}, language),
      cancelledInstructions,
      shareBlock,
      groupChatBlock,
      footerBlock: `<p>${calendarLine}🎫 #Ride #${escapeHtml(String(ride.id))}</p>`
    };
    return finishLayout(this.translate('templates.ride', messageFields, language));
  }

  /**
   * Format a ride preview for display in the wizard live-preview message.
   * Shows all available ride fields without participation info or keyboard.
   * @param {Object} rideData - Ride-like object (from buildPreviewRideObject)
   * @param {string} language - Language code
   * @returns {string} - HTML-formatted preview string
   */
  formatRidePreview(rideData, language = config.i18n.defaultLanguage, { rich = false } = {}) {
    // Header: show title or placeholder
    if (!rideData.title) {
      return this.translate('wizard.preview.placeholder', {}, language);
    }
    if (rich) {
      return truncateHtml(
        this.formatRideMessage(rideData, null, { lang: language, preview: true }),
        MessageFormatter.MAX_MESSAGE_LENGTH,
        this.translate('formatter.truncateMarker', {}, language)
      );
    }
    let message = `🚲 <b>${escapeHtml(rideData.title)}</b>\n\n`;

    // Group 2: When and Category
    let group2 = '';
    if (rideData.date) {
      const fmt = DateParser.formatDateTime(rideData.date, language);
      group2 += `📅 ${this.translate('formatter.labels.when', {}, language)}: ${fmt.date} ${this.translate('formatter.atWord', {}, language)} ${fmt.time}\n`;
    }
    if (rideData.category) {
      group2 += `🚵 ${this.translate('formatter.labels.category', {}, language)}: ${escapeHtml(getCategoryLabel(rideData.category, language))}\n`;
    }
    message += group2;

    // Group 3: Organizer, Meeting point, Route
    let group3 = '';
    if (rideData.organizer) {
      const organizer = escapeHtml(rideData.organizer);
      group3 += `👤 ${this.translate('formatter.labels.organizer', {}, language)}: ${organizer}\n`;
    }
    if (rideData.meetingPoint) {
      // Previews without lists use ordinary Telegram HTML, which requires literal newlines.
      group3 += `📍 ${this.translate('formatter.labels.meetingPoint', {}, language)}:${getStartPoints(rideData).length ? '' : ' '}${formatMeetingPoints(rideData).replace(/<br>/g, '\n')}\n`;
    }
    const previewRouteLinks = this.renderRouteLinks(rideData, language);
    if (previewRouteLinks) {
      group3 += `🗺️ ${this.translate('formatter.labels.route', {}, language)}: ${previewRouteLinks}\n`;
    }
    if (group3) {
      message += `\n${group3}`;
    }

    // Group 4: Distance, Duration, Speed
    let group4 = '';
    if (rideData.distance) {
      group4 += `📏 ${this.translate('formatter.labels.distance', {}, language)}: ${rideData.distance} ${this.translate('formatter.units.km', {}, language)}\n`;
    }
    if (rideData.duration) {
      group4 += `⏱ ${this.translate('formatter.labels.duration', {}, language)}: ${this.formatDuration(rideData.duration, language)}\n`;
    }
    if (formatSpeedField(rideData, 'speed', language)) {
      group4 += `${this.formatSpeedCharacteristic(rideData, 'speed', '⚡', language)}\n`;
    }
    if (formatSpeedField(rideData, 'cruisingSpeed', language)) {
      group4 += `${this.formatSpeedCharacteristic(rideData, 'cruisingSpeed', '🛣️', language)}\n`;
    }
    if (group4) {
      message += `\n${group4}`;
    }

    // Group 5: Coordination chat and additional info
    const previewChatLink = this.renderChatLink(rideData.chat, language);
    if (previewChatLink) {
      message += `\n💬 ${this.translate('formatter.labels.chat', {}, language)}: ${previewChatLink}\n`;
    }
    if (rideData.additionalInfo) {
      message += `\nℹ️ ${this.translate('formatter.labels.additionalInfo', {}, language)}: ${formatGoogleMapsLinks(rideData.additionalInfo)}\n`;
    }

    return message;
  }

  /**
   * Format a list of rides
   * @param {Array} rides - List of rides
   * @param {number} page - Current page
   * @param {number} totalPages - Total number of pages
   * @param {number} startNumber - Number of the first ride on this page
   * @returns {string} - Formatted message
   */
  formatRidesList(rides, page, totalPages, startNumber) {
    const language = config.i18n.defaultLanguage;
    if (rides.length === 0) {
      return `<p>${this.translate('formatter.noCreatedRides', {}, language)}</p>`;
    }

    let message = `<h3>${this.translate('formatter.yourRidesTitle', {}, language)}</h3>\n<hr/>\n`;
    message += `<ol start="${startNumber}">`;

    rides.forEach((ride, index) => {
      // Use DateParser for consistent timezone handling
      const formattedDateTime = DateParser.formatDateTime(ride.date, language);
      const datetime = `${formattedDateTime.date} ${this.translate('formatter.atWord', {}, language)} ${formattedDateTime.time}`;
      const unixTime = Math.floor(ride.date.getTime() / 1000);
      const status = ride.cancelled ? this.translate('templates.cancelled', {}, language) : '';
      const details = [
        `📅 <tg-time unix="${unixTime}">${datetime}</tg-time>`
      ];

      if (ride.meetingPoint) {
        details.push(`📍 ${formatMeetingPoints(ride)}`);
      }

      // Add chat information
      if (ride.messages && ride.messages.length > 0) {
        const chatCount = ride.messages.length;
        if (chatCount === 1) {
          details.push(`📢 ${this.translate('formatter.postedInSingleChat', { count: chatCount }, language)}`);
        } else {
          details.push(`📢 ${this.translate('formatter.postedInMultipleChats', { count: chatCount }, language)}`);
        }
      } else {
        details.push(`📢 ${this.translate('formatter.notPostedInAnyChats', {}, language)}`);
      }

      details.push(`🎫 #Ride #${ride.id}`);

      const spacer = index < rides.length - 1 ? '<br>' : '';
      message += `<li value="${startNumber + index}"><b>🚲 ${escapeHtml(ride.title)}</b>${status ? ` ${status}` : ''}`;
      message += `<ul>${details.map(detail => `<li>${detail}</li>`).join('')}</ul>${spacer}</li>`;
    });

    message += '</ol>';

    if (totalPages > 1) {
      message += `\n<hr/>\n<footer>${this.translate('formatter.pageLabel', { page, totalPages }, language)}</footer>`;
    }

    return message;
  }

  /**
   * Format rides where the requester is joined or thinking.
   * @param {Array} rides - List of rides
   * @param {number} userId - Requesting user's ID
   * @param {number} page - Current page
   * @param {number} totalPages - Total number of pages
   * @param {number} startNumber - Number of the first ride on this page
   * @param {string} language - Output language
   * @returns {string} - Formatted message
   */
  formatPlannedRidesList(rides, userId, page, totalPages, startNumber, language) {
    if (rides.length === 0) {
      return `<p>${this.translate('formatter.noPlannedRides', {}, language)}</p>`;
    }

    let message = `<h3>${this.translate('formatter.plannedRidesTitle', {}, language)}</h3>\n<hr/>\n`;
    message += `<ol start="${startNumber}">`;

    rides.forEach((ride, index) => {
      const formattedDateTime = DateParser.formatDateTime(ride.date, language);
      const datetime = `${formattedDateTime.date} ${this.translate('formatter.atWord', {}, language)} ${formattedDateTime.time}`;
      const unixTime = Math.floor(ride.date.getTime() / 1000);
      const status = ride.cancelled ? this.translate('templates.cancelled', {}, language) : '';
      const details = [`📅 <tg-time unix="${unixTime}">${datetime}</tg-time>`];

      if (ride.meetingPoint) {
        details.push(`📍 ${formatMeetingPoints(ride)}`);
      }

      const participationState = ['joined', 'thinking'].find(state =>
        (ride.participation?.[state] || []).some(participant => participant.userId === userId)
      );
      if (participationState) {
        details.push(this.translate(`formatter.participationStatus.${participationState}`, {}, language));
      }

      details.push(`🎫 #Ride #${ride.id}`);

      const spacer = index < rides.length - 1 ? '<br>' : '';
      message += `<li value="${startNumber + index}"><b>🚲 ${escapeHtml(ride.title)}</b>${status ? ` ${status}` : ''}`;
      message += `<ul>${details.map(detail => `<li>${detail}</li>`).join('')}</ul>${spacer}</li>`;
    });

    message += '</ol>';

    if (totalPages > 1) {
      message += `\n<hr/>\n<footer>${this.translate('formatter.pageLabel', { page, totalPages }, language)}</footer>`;
    }

    return message;
  }

  /**
   * Format a duration in minutes to a human-readable string
   * @param {number} minutes - Duration in minutes
   * @returns {string} - Formatted duration
   */
  formatDuration(minutes, language = config.i18n.defaultLanguage) {
    if (minutes < 60) {
      return `${minutes} ${this.translate('formatter.units.min', {}, language)}`;
    }
    
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    
    if (remainingMinutes === 0) {
      return `${hours} ${this.translate('formatter.units.hour', {}, language)}`;
    }
    
    return `${hours} ${this.translate('formatter.units.hour', {}, language)} ${remainingMinutes} ${this.translate('formatter.units.min', {}, language)}`;
  }

  /**
   * Format a speed range
   * @param {number|null} min - Minimum speed
   * @param {number|null} max - Maximum speed
   * @returns {string} - Formatted speed range
   */
  formatSpeedRange(min, max, language = config.i18n.defaultLanguage) {
    return formatSpeed(min, max, language);
  }

  /**
   * Format a delete confirmation message
   * @returns {string} - Confirmation message
   */
  formatDeleteConfirmation() {
    return this.translate('templates.deleteConfirmation');
  }

  /** Format a speed heading followed by a scalar or lettered list.
   * @param {Object} ride
   * @param {string} prefix
   * @param {string} icon
   * @param {string} language
   * @returns {string}
   */
  formatSpeedCharacteristic(ride, prefix, icon, language) {
    const separator = ride[`${prefix}Groups`]?.length > 1 ? '' : ' ';
    return `${icon} ${this.translate(`formatter.labels.${prefix}`, {}, language)}:${separator}${formatSpeedField(ride, prefix, language, { rich: true })}`;
  }

  /** Format a section with complete group counts and bounded participant names.
   * @param {Object} ride
   * @param {Object[]} participants
   * @param {string} language
   * @param {{full?: boolean}} options
   * @returns {string}
   */
  formatPaceGroupParticipants(ride, participants, language, { full = false } = {}) {
    if (!participants.length) return '';
    if (!getPaceGroups(ride).length) return full
      ? participants.map(person => this.formatParticipant(person, ride)).join(', ')
      : this.formatParticipantsList(participants, language, ride);
    let remaining = full ? participants.length : config.maxParticipantsDisplay;
    const format = people => {
      const shown = people.slice(0, remaining);
      remaining -= shown.length;
      const displayedList = shown.map(person => this.formatParticipant(person, ride)).join(', ');
      return shown.length === people.length ? displayedList
        : this.translate('formatter.andMoreParticipants', { displayedList, count: people.length - shown.length }, language).trim();
    };
    const items = groupParticipants(ride, participants).filter(group => group.name || group.participants.length)
      .map(group => `<li>${group.name || this.translate('paceGroups.unassigned', {}, language)} (${group.participants.length}): ${group.participants.length ? format(group.participants) : '—'}</li>`)
      .join('');
    return `<ul>${items}</ul>`;
  }

  /**
   * Format participants list with truncation for large numbers
   * @param {Array} participants - List of participants
   * @param {string} language
   * @param {Object|null} ride
   * @returns {string} - Formatted participants list
   */
  formatParticipantsList(participants, language = config.i18n.defaultLanguage, ride = null) {
    const maxDisplay = config.maxParticipantsDisplay;
    
    if (participants.length <= maxDisplay) {
      // Show all participants if within limit
      return participants
        .map(p => this.formatParticipant(p, ride))
        .join(', ');
    } else {
      // Show first N participants and "and X more"
      const displayedParticipants = participants.slice(0, maxDisplay);
      const remainingCount = participants.length - maxDisplay;
      
      const displayedList = displayedParticipants
        .map(p => this.formatParticipant(p, ride))
        .join(', ');
      
      return this.translate('formatter.andMoreParticipants', {
        displayedList,
        count: remainingCount
      }, language);
    }
  }

  /**
   * Format a single participant
   * @param {Object} participant - Participant object
   * @param {Object|null} ride - Ride containing selectable start points
   * @returns {string} - Formatted participant name
   */
  formatParticipant(participant, ride = null) {
    return `<a href="tg://user?id=${participant.userId}">${escapeHtml(this.formatParticipantName(participant))}</a>${getStartPoints(ride).includes(participant.startPoint) ? ` [${participant.startPoint}]` : ''}`;
  }

  /** Format the same participant name for text-only Telegram buttons.
   * @param {Object} participant - Stored participant profile
   * @returns {string} - Unescaped display name
   */
  formatParticipantName(participant) {
    const fullName = `${participant.firstName || ''} ${participant.lastName || ''}`.trim();
    if (fullName) return participant.username ? `${fullName} (@${participant.username})` : fullName;
    if (participant.username) {
      return participant.username.includes(' ') ? participant.username : `@${participant.username}`;
    }
    return String(participant.userId);
  }
}
