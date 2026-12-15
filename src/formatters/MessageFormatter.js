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

function truncateHtml(html, maxLength, marker) {
  if (visibleHtmlLength(html) <= maxLength) return html;
  const tokens = html.match(/<[^>]+>|&(?:#\d+|#x[\da-f]+|\w+);|[^<&]|[<&]/giu) || [];
  const stack = [];
  let result = '';
  let visibleLength = 0;
  const markerHtml = `<p>${escapeHtml(marker.trim())}</p>`;
  const markerLength = visibleHtmlLength(markerHtml);

  for (const token of tokens) {
    const closing = token.match(/^<\/([a-z-]+)>$/i);
    const opening = token.match(/^<([a-z-]+)(?:\s[^>]*)?>$/i);
    const selfClosing = /^<(?:br|hr)\s*\/?\s*>$/i.test(token);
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

function renderPreviewRichText(html, plainText, allowBlocks = false) {
  let rendered = TelegramRichText.renderStoredHtml(html, plainText, { allowBlocks });
  if (!allowBlocks || rendered === escapeHtml(plainText || '')) return rendered;
  return rendered
    .replace(/<\/p>\s*<p>/g, '<br><br>')
    .replace(/<\/p>\s*(?=<(?:ul|ol|blockquote|pre)>)/g, '<br><br>')
    .replace(/<\/?p>/g, '')
    .replace(/<\/?(?:ul|ol)>/g, '')
    .replace(/<li>/g, '• ')
    .replace(/<\/li>/g, '<br>')
    .replace(/<cite>/g, '<i>')
    .replace(/<\/cite>/g, '</i>')
    .replace(/<mark>/g, '<b>')
    .replace(/<\/mark>/g, '</b>')
    .replace(/<\/?(?:sub|sup)>/g, '')
    .replace(/<tg-time\b[^>]*>/g, '')
    .replace(/<\/tg-time>/g, '')
    .replace(/(?:<br>)+$/, '');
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
      // Show all three participation buttons
      keyboard.text(this.translate('buttons.join', {}, language), `join:${ride.id}`);
      keyboard.text(this.translate('buttons.thinking', {}, language), `thinking:${ride.id}`);
      keyboard.text(this.translate('buttons.pass', {}, language), `skip:${ride.id}`);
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
    
    const participantsList = this.formatParticipantsWithLogic(
      joinedParticipants,
      this.translate('formatter.noOneJoinedYet', {}, language),
      language
    );
    
    // Conditional content - show empty content for hidden sections to avoid empty lines
    const thinkingContent = thinkingCount > 0 
      ? this.formatParticipantsList(thinkingParticipants, language)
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
      const meetingPoint = TelegramRichText.renderField(ride.meetingPointHtml, ride.meetingPoint);
      group3.push(`📍 ${this.translate('formatter.labels.meetingPoint', {}, language)}: ${meetingPoint}`);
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
    if (ride.speedMin || ride.speedMax) {
      group4.push(`⚡ ${this.translate('formatter.labels.speed', {}, language)}: ${this.formatSpeedRange(ride.speedMin, ride.speedMax, language)}`);
    }
    if (ride.cruisingSpeedMin || ride.cruisingSpeedMax) {
      group4.push(`🛣️ ${this.translate('formatter.labels.cruisingSpeed', {}, language)}: ${this.formatSpeedRange(ride.cruisingSpeedMin, ride.cruisingSpeedMax, language)}`);
    }
    if (group4.length > 0) {
      rideDetails += formatParagraph(group4);
    }
    
    // Group 5: Additional info
    if (ride.additionalInfo) {
      const additionalInfo = TelegramRichText.renderField(
        ride.additionalInfoHtml,
        ride.additionalInfo,
        { allowBlocks: true }
      );
      if (/<(?:p|pre|blockquote|ul|ol)(?:\s|>)/.test(additionalInfo)) {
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
    
    if (options.preview) {
      return compactRideParagraphs(`<h3>🚲 ${escapeHtml(ride.title)}</h3>\n${rideDetails}`)
        .replace(additionalInfoBlockToken, () => additionalInfoBlock);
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
      title: escapeHtml(ride.title),
      cancelledBadge: ride.cancelled ? ` ${this.translate('templates.cancelled', {}, language)}` : '',
      rideDetails,
      participantCount,
      participants: participantsList,
      thinkingLine: thinkingCount > 0
        ? `<br>🤔 ${this.translate('formatter.participation.thinking', {}, language)} (${thinkingCount}): ${thinkingContent}`
        : '',
      notInterestedLine: notInterestedCount > 0
        ? `<br>🙅 ${this.translate('formatter.participation.notInterested', {}, language)}: ${notInterestedContent}`
        : '',
      joinedLabel: this.translate('formatter.participation.joined', {}, language),
      cancelledInstructions,
      shareBlock,
      groupChatBlock,
      footerBlock: `<p>${calendarLine}🎫 #Ride #${escapeHtml(String(ride.id))}</p>`
    };
    let message = this.translate('templates.ride', messageFields, language);

    // Telegram renders adjacent Rich HTML paragraphs without the empty line that
    // separated these groups in regular messages. Keep the body in one paragraph
    // and express every visual gap explicitly with two line breaks.
    message = compactRideParagraphs(message);

    if (additionalInfoBlock) {
      message = message.replace(additionalInfoBlockToken, () => additionalInfoBlock);
    }
    
    return message;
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
      const organizer = renderPreviewRichText(rideData.organizerHtml, rideData.organizer);
      group3 += `👤 ${this.translate('formatter.labels.organizer', {}, language)}: ${organizer}\n`;
    }
    if (rideData.meetingPoint) {
      const meetingPoint = renderPreviewRichText(rideData.meetingPointHtml, rideData.meetingPoint);
      group3 += `📍 ${this.translate('formatter.labels.meetingPoint', {}, language)}: ${meetingPoint}\n`;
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
    if (rideData.speedMin || rideData.speedMax) {
      group4 += `⚡ ${this.translate('formatter.labels.speed', {}, language)}: ${this.formatSpeedRange(rideData.speedMin, rideData.speedMax, language)}\n`;
    }
    if (rideData.cruisingSpeedMin || rideData.cruisingSpeedMax) {
      group4 += `🛣️ ${this.translate('formatter.labels.cruisingSpeed', {}, language)}: ${this.formatSpeedRange(rideData.cruisingSpeedMin, rideData.cruisingSpeedMax, language)}\n`;
    }
    if (group4) {
      message += `\n${group4}`;
    }

    // Group 5: Additional info
    if (rideData.additionalInfo) {
      const additionalInfo = renderPreviewRichText(
        rideData.additionalInfoHtml,
        rideData.additionalInfo,
        true
      );
      message += `\nℹ️ ${this.translate('formatter.labels.additionalInfo', {}, language)}: ${additionalInfo}\n`;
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
        details.push(`📍 ${escapeHtml(ride.meetingPoint)}`);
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
        details.push(`📍 ${escapeHtml(ride.meetingPoint)}`);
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

  /**
   * Format participants list with truncation for large numbers
   * @param {Array} participants - List of participants
   * @returns {string} - Formatted participants list
   */
  formatParticipantsList(participants, language = config.i18n.defaultLanguage) {
    const maxDisplay = config.maxParticipantsDisplay;
    
    if (participants.length <= maxDisplay) {
      // Show all participants if within limit
      return participants
        .map(p => this.formatParticipant(p))
        .join(', ');
    } else {
      // Show first N participants and "and X more"
      const displayedParticipants = participants.slice(0, maxDisplay);
      const remainingCount = participants.length - maxDisplay;
      
      const displayedList = displayedParticipants
        .map(p => this.formatParticipant(p))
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
   * @returns {string} - Formatted participant name
   */
  formatParticipant(participant) {
    let displayName;
    
    // If we have first name or last name (new format)
    if (participant.firstName || participant.lastName) {
      const fullName = `${participant.firstName} ${participant.lastName}`.trim();
      // If we also have a username, show both
      if (participant.username) {
        displayName = `${escapeHtml(fullName)} (@${escapeHtml(participant.username)})`;
      } else {
        displayName = escapeHtml(fullName);
      }
    } else {
      // Legacy format or username-only
      displayName = participant.username.includes(' ') ? escapeHtml(participant.username) : `@${escapeHtml(participant.username)}`;
    }
    
    return `<a href="tg://user?id=${participant.userId}">${displayName}</a>`;
  }
}
