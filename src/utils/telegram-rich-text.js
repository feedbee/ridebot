import { escapeHtml } from './html-escape.js';
import * as cheerio from 'cheerio';

const MAX_RICH_DEPTH = 16;
const asArray = value => Array.isArray(value) ? value : [];
const MAX_RICH_NODES = 500;
const MAX_RICH_TEXT_LENGTH = 32768;
const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'tg:', 'mailto:']);
const INLINE_TAGS = Object.freeze({
  bold: ['<b>', '</b>'],
  italic: ['<i>', '</i>'],
  underline: ['<u>', '</u>'],
  strikethrough: ['<s>', '</s>'],
  spoiler: ['<tg-spoiler>', '</tg-spoiler>'],
  code: ['<code>', '</code>'],
  subscript: ['<sub>', '</sub>'],
  superscript: ['<sup>', '</sup>'],
  marked: ['<mark>', '</mark>']
});
const INLINE_HTML_TAGS = new Set(['b', 'i', 'u', 's', 'tg-spoiler', 'code', 'sub', 'sup', 'mark', 'a', 'tg-emoji', 'tg-time', 'br']);
const BLOCK_HTML_TAGS = new Set(['p', 'pre', 'blockquote', 'cite', 'ul', 'ol', 'li']);

function isAllowedOpeningTag(token, allowBlocks) {
  const match = token.match(/^<([a-z-]+)([^>]*)>$/);
  if (!match) return false;
  const [, name, attributes] = match;
  if (!INLINE_HTML_TAGS.has(name) && !(allowBlocks && BLOCK_HTML_TAGS.has(name))) return false;
  if (name === 'a') return /^ href="(?:https?:\/\/|tg:\/\/|mailto:)[^"<>]*"$/i.test(attributes);
  if (name === 'tg-emoji') return /^ emoji-id="\d+"$/.test(attributes);
  if (name === 'tg-time') return /^ unix="\d+"(?: format="(?:[w]?[dDtT]{1,2}|r)")?$/.test(attributes);
  if (name === 'blockquote') return attributes === '' || attributes === ' expandable';
  if (name === 'code' && allowBlocks) return attributes === '' || /^ class="language-[\w+-]{1,32}"$/.test(attributes);
  return attributes === '';
}

function hasOnlyAttributes(element, names) {
  const actualNames = Object.keys(element.attribs || {});
  return actualNames.length === names.length && names.every(name => actualNames.includes(name));
}

function validateStoredElement(element, allowBlocks) {
  const name = element.name;
  if (!INLINE_HTML_TAGS.has(name) && !(allowBlocks && BLOCK_HTML_TAGS.has(name))) return false;
  if (name === 'a') return hasOnlyAttributes(element, ['href']) && safeUrl(element.attribs.href) !== null;
  if (name === 'tg-emoji') {
    return hasOnlyAttributes(element, ['emoji-id']) && /^\d+$/.test(element.attribs['emoji-id']);
  }
  if (name === 'tg-time') {
    const names = Object.keys(element.attribs || {});
    return names.every(attribute => attribute === 'unix' || attribute === 'format')
      && names.includes('unix')
      && /^\d+$/.test(element.attribs.unix)
      && (!names.includes('format') || validDateTimeFormat(element.attribs.format));
  }
  if (name === 'blockquote') {
    const names = Object.keys(element.attribs || {});
    return names.length === 0
      || (hasOnlyAttributes(element, ['expandable']) && element.attribs.expandable === '');
  }
  if (name === 'code' && allowBlocks && Object.keys(element.attribs || {}).length > 0) {
    return hasOnlyAttributes(element, ['class'])
      && /^language-[\w+-]{1,32}$/.test(element.attribs.class);
  }
  return Object.keys(element.attribs || {}).length === 0;
}

function validateStoredHtml(html, allowBlocks) {
  if (typeof html !== 'string' || html.length === 0) return false;
  const tokens = html.match(/<[^>]*>|[^<]+/g) || [];
  if (tokens.join('') !== html) return false;
  const stack = [];
  for (const token of tokens) {
    if (!token.startsWith('<')) continue;
    const closing = token.match(/^<\/([a-z-]+)>$/);
    if (closing) {
      if (stack.pop() !== closing[1]) return false;
      continue;
    }
    if (!isAllowedOpeningTag(token, allowBlocks)) return false;
    if (token === '<br>') continue;
    stack.push(token.match(/^<([a-z-]+)/)[1]);
  }
  if (stack.length !== 0) return false;

  const $ = cheerio.load(html, {}, false);
  let valid = true;
  $('*').each((_, element) => {
    const serializedTag = $.html(element).match(/^<[^>]+>/)?.[0];
    if (!serializedTag
        || !isAllowedOpeningTag(serializedTag, allowBlocks)
        || !validateStoredElement(element, allowBlocks)) {
      valid = false;
    }
  });
  return valid;
}

function extractStoredPlainText(html) {
  const $ = cheerio.load(html, {}, false);
  $('br').replaceWith('\n');
  $('p, pre, blockquote, cite, li').each((_, element) => {
    $(element).append('\n');
  });
  return $.root().text().replace(/\n+/g, '\n').replace(/\n$/, '');
}

function escapeAttribute(value) {
  return escapeHtml(String(value));
}

function safeUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u001F\u007F]/.test(value)) return null;
  try {
    const url = new URL(value);
    return SAFE_URL_PROTOCOLS.has(url.protocol) ? value : null;
  } catch {
    return null;
  }
}

function validDateTimeFormat(value) {
  return value === 'r' || /^(?:w(?:[dD](?:[tT])?|[tT]?)?|[dD](?:[tT])?|[tT])$/.test(value || '');
}

function entityTags(entity, content, allowBlocks) {
  if (Object.hasOwn(INLINE_TAGS, entity.type)) return INLINE_TAGS[entity.type];

  if (entity.type === 'blockquote' && allowBlocks) return ['<blockquote>', '</blockquote>'];
  if (entity.type === 'expandable_blockquote' && allowBlocks) {
    return ['<blockquote expandable>', '</blockquote>'];
  }
  if (entity.type === 'pre' && allowBlocks) {
    const language = typeof entity.language === 'string' && /^[\w+-]{1,32}$/.test(entity.language)
      ? ` class="language-${escapeAttribute(entity.language)}"`
      : '';
    return [`<pre><code${language}>`, '</code></pre>'];
  }

  let url = null;
  if (entity.type === 'text_link') url = safeUrl(entity.url);
  if (entity.type === 'text_mention'
      && Number.isSafeInteger(entity.user?.id)
      && entity.user.id > 0) {
    url = `tg://user?id=${entity.user.id}`;
  }
  if (entity.type === 'url') url = safeUrl(content);
  if (entity.type === 'email') url = safeUrl(`mailto:${content}`);
  if (url) return [`<a href="${escapeAttribute(url)}">`, '</a>'];

  if (entity.type === 'custom_emoji' && /^\d+$/.test(entity.custom_emoji_id || '')) {
    return [`<tg-emoji emoji-id="${entity.custom_emoji_id}">`, '</tg-emoji>'];
  }
  if (entity.type === 'date_time'
      && Number.isSafeInteger(entity.unix_time)
      && entity.unix_time >= 0) {
    const format = validDateTimeFormat(entity.date_time_format)
      ? ` format="${entity.date_time_format}"`
      : '';
    return [`<tg-time unix="${entity.unix_time}"${format}>`, '</tg-time>'];
  }

  return ['', ''];
}

function validateEntityRanges(text, entities) {
  if (!Array.isArray(entities)) return [];
  const sorted = entities.map((entity, index) => ({ ...entity, _index: index }))
    .sort((left, right) => left.offset - right.offset
      || right.length - left.length
      || left._index - right._index);
  const stack = [];

  for (const entity of sorted) {
    if (!Number.isInteger(entity.offset)
        || !Number.isInteger(entity.length)
        || entity.offset < 0
        || entity.length <= 0
        || entity.offset + entity.length > text.length) {
      return null;
    }
    while (stack.length && entity.offset >= stack.at(-1).offset + stack.at(-1).length) {
      stack.pop();
    }
    if (stack.length && entity.offset + entity.length > stack.at(-1).offset + stack.at(-1).length) {
      return null;
    }
    stack.push(entity);
  }

  return sorted;
}

function serializeEntities(text, entities, allowBlocks) {
  const sorted = validateEntityRanges(text, entities);
  if (sorted === null) return escapeHtml(text);
  if (sorted.length === 0) return escapeHtml(text);

  const opens = new Map();
  const closes = new Map();
  for (const entity of sorted) {
    const start = entity.offset;
    const end = entity.offset + entity.length;
    const content = text.slice(start, end);
    const [open, close] = entityTags(entity, content, allowBlocks);
    if (!open) continue;
    if (!opens.has(start)) opens.set(start, []);
    if (!closes.has(end)) closes.set(end, []);
    opens.get(start).push({ entity, tag: open });
    closes.get(end).push({ entity, tag: close });
  }

  let html = '';
  let cursor = 0;
  while (cursor <= text.length) {
    const ending = closes.get(cursor) || [];
    ending.sort((left, right) => right.entity.offset - left.entity.offset
      || left.entity.length - right.entity.length
      || right.entity._index - left.entity._index);
    html += ending.map(item => item.tag).join('');

    const starting = opens.get(cursor) || [];
    starting.sort((left, right) => right.entity.length - left.entity.length
      || left.entity._index - right.entity._index);
    html += starting.map(item => item.tag).join('');

    if (cursor === text.length) break;
    html += escapeHtml(text[cursor]);
    cursor += 1;
  }
  return html;
}

function extractRichTextPlain(value, depth = 0) {
  if (depth > 64 || value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(item => extractRichTextPlain(item, depth + 1)).join('');
  if (typeof value !== 'object') return '';
  if (value.type === 'custom_emoji') return typeof value.alternative_text === 'string' ? value.alternative_text : '';
  if (value.type === 'mathematical_expression') return typeof value.expression === 'string' ? value.expression : '';
  return extractRichTextPlain(value.text, depth + 1);
}

function exceedsRichTextDepth(value, depth = 0) {
  if (value == null || typeof value === 'string') return false;
  if (depth > MAX_RICH_DEPTH) return true;
  if (Array.isArray(value)) return value.some(item => exceedsRichTextDepth(item, depth + 1));
  if (typeof value !== 'object') return false;
  return exceedsRichTextDepth(value.text, depth + 1);
}

function serializeRichText(value, state, depth = 0) {
  if (value == null) return '';
  if (typeof value === 'string') return escapeHtml(value);
  if (depth > MAX_RICH_DEPTH || state.nodes >= MAX_RICH_NODES) {
    state.exceeded = true;
    return escapeHtml(extractRichTextPlain(value));
  }
  state.nodes += 1;
  if (Array.isArray(value)) return value.map(item => serializeRichText(item, state, depth + 1)).join('');
  if (typeof value !== 'object') return '';

  if (value.type === 'custom_emoji') {
    const alternative = typeof value.alternative_text === 'string' ? value.alternative_text : '';
    return /^\d+$/.test(value.custom_emoji_id || '')
      ? `<tg-emoji emoji-id="${value.custom_emoji_id}">${escapeHtml(alternative)}</tg-emoji>`
      : escapeHtml(alternative);
  }
  if (value.type === 'mathematical_expression') return escapeHtml(value.expression || '');

  const content = serializeRichText(value.text, state, depth + 1);
  if (Object.hasOwn(INLINE_TAGS, value.type)) {
    const [open, close] = INLINE_TAGS[value.type];
    return `${open}${content}${close}`;
  }
  if (value.type === 'url') {
    const url = safeUrl(value.url);
    return url ? `<a href="${escapeAttribute(url)}">${content}</a>` : content;
  }
  if (value.type === 'email_address') {
    const url = safeUrl(`mailto:${value.email_address || ''}`);
    return url ? `<a href="${escapeAttribute(url)}">${content}</a>` : content;
  }
  if (value.type === 'text_mention'
      && Number.isSafeInteger(value.user?.id)
      && value.user.id > 0) {
    return `<a href="tg://user?id=${value.user.id}">${content}</a>`;
  }
  if (value.type === 'date_time'
      && Number.isSafeInteger(value.unix_time)
      && value.unix_time >= 0) {
    const format = validDateTimeFormat(value.date_time_format)
      ? ` format="${value.date_time_format}"`
      : '';
    return `<tg-time unix="${value.unix_time}"${format}>${content}</tg-time>`;
  }
  return content;
}

function blockPlain(block, depth = 0) {
  if (!block || typeof block !== 'object' || depth > 32) return '';
  const parts = [];
  if ('text' in block) parts.push(extractRichTextPlain(block.text));
  if (typeof block.expression === 'string') parts.push(block.expression);
  if (block.caption) {
    parts.push(extractRichTextPlain(block.caption.text ?? block.caption));
    if (block.caption.credit) parts.push(extractRichTextPlain(block.caption.credit));
  }
  if (block.summary) parts.push(extractRichTextPlain(block.summary));
  if (Array.isArray(block.cells)) {
    parts.push(...block.cells.flat().map(cell => extractRichTextPlain(cell?.text)));
  }
  if (Array.isArray(block.blocks)) {
    parts.push(...block.blocks.map(child => blockPlain(child, depth + 1)));
  }
  if (Array.isArray(block.items)) {
    parts.push(...block.items.flatMap(item => asArray(item?.blocks))
      .map(child => blockPlain(child, depth + 1)));
  }
  if (block.credit) parts.push(extractRichTextPlain(block.credit));
  return parts.filter(Boolean).join('\n');
}

function serializeBlock(block, state, allowBlocks, depth = 0) {
  const plain = blockPlain(block, depth);
  if (!block || typeof block !== 'object') return { text: '', html: '' };
  if (depth > MAX_RICH_DEPTH || state.nodes >= MAX_RICH_NODES) {
    state.exceeded = true;
    return { text: plain, html: escapeHtml(plain) };
  }
  state.nodes += 1;

  const inline = () => exceedsRichTextDepth(block.text)
    ? escapeHtml(extractRichTextPlain(block.text))
    : serializeRichText(block.text, state, depth + 1);
  if (!allowBlocks) {
    if (block.type === 'list') {
      const items = asArray(block.items).flatMap(item => asArray(item?.blocks))
        .map(child => serializeBlock(child, state, false, depth + 1))
        .filter(item => item.text);
      return {
        text: items.map(item => item.text).join('\n'),
        html: items.map(item => item.html).join('<br>')
      };
    }
    if (Array.isArray(block.blocks)) {
      const children = block.blocks.map(child => serializeBlock(child, state, false, depth + 1))
        .filter(item => item.text);
      const htmlParts = [];
      if (block.summary) htmlParts.push(serializeRichText(block.summary, state, depth + 1));
      htmlParts.push(...children.map(item => item.html));
      if (block.credit) htmlParts.push(serializeRichText(block.credit, state, depth + 1));
      return {
        text: plain,
        html: htmlParts.join('<br>')
      };
    }
    if ('text' in block) return { text: plain, html: inline() };
    if (block.caption?.text) {
      const htmlParts = [serializeRichText(block.caption.text, state, depth + 1)];
      if (block.caption.credit) {
        htmlParts.push(serializeRichText(block.caption.credit, state, depth + 1));
      }
      return { text: plain, html: htmlParts.join('<br>') };
    }
    return plain ? { text: plain, html: escapeHtml(plain) } : { text: '', html: '' };
  }

  if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'footer') {
    return { text: plain, html: `<p>${inline()}</p>` };
  }
  if (block.type === 'pre') {
    const language = typeof block.language === 'string' && /^[\w+-]{1,32}$/.test(block.language)
      ? ` class="language-${escapeAttribute(block.language)}"`
      : '';
    return { text: plain, html: `<pre><code${language}>${inline()}</code></pre>` };
  }
  if (block.type === 'blockquote') {
    const children = asArray(block.blocks).map(child => serializeBlock(child, state, true, depth + 1))
      .filter(item => item.text);
    const credit = block.credit ? serializeRichText(block.credit, state, depth + 1) : '';
    return { text: plain, html: `<blockquote>${children.map(item => item.html).join('')}${credit ? `<cite>${credit}</cite>` : ''}</blockquote>` };
  }
  if (block.type === 'expandable_blockquote') {
    const credit = block.credit ? serializeRichText(block.credit, state, depth + 1) : '';
    return { text: plain, html: `<blockquote expandable><p>${inline()}</p>${credit ? `<cite>${credit}</cite>` : ''}</blockquote>` };
  }
  if (block.type === 'list') {
    const ordered = asArray(block.items).some(item => item?.value != null || /^[\divx]+[.)]?$/i.test(item?.label || ''));
    const tag = ordered ? 'ol' : 'ul';
    const items = asArray(block.items).map(item => {
      const children = asArray(item?.blocks).map(child => serializeBlock(child, state, true, depth + 1))
        .filter(child => child.text);
      return {
        text: children.map(child => child.text).join('\n'),
        html: `<li>${children.map(child => child.html).join('')}</li>`
      };
    }).filter(item => item.text);
    return {
      text: items.map(item => item.text).join('\n'),
      html: `<${tag}>${items.map(item => item.html).join('')}</${tag}>`
    };
  }

  if (block.caption?.text) {
    return { text: plain, html: `<p>${escapeHtml(plain)}</p>` };
  }
  return plain ? { text: plain, html: `<p>${escapeHtml(plain)}</p>` } : { text: '', html: '' };
}

function appendRichTextAsEntities(value, output, depth = 0) {
  if (value == null || depth > 64) return;
  if (typeof value === 'string') {
    output.text += value;
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(item => appendRichTextAsEntities(item, output, depth + 1));
    return;
  }
  if (typeof value !== 'object') return;

  if (value.type === 'custom_emoji') {
    const start = output.text.length;
    output.text += typeof value.alternative_text === 'string' ? value.alternative_text : '';
    if (output.text.length > start) {
      output.entities.push({
        type: 'custom_emoji',
        offset: start,
        length: output.text.length - start,
        custom_emoji_id: value.custom_emoji_id
      });
    }
    return;
  }
  if (value.type === 'mathematical_expression') {
    output.text += typeof value.expression === 'string' ? value.expression : '';
    return;
  }
  if (value.type === 'anchor') return;

  const start = output.text.length;
  appendRichTextAsEntities(value.text, output, depth + 1);
  const length = output.text.length - start;
  if (length <= 0) return;

  const commonTypes = new Set([
    'bold', 'italic', 'underline', 'strikethrough', 'spoiler', 'code',
    'mention', 'hashtag', 'cashtag', 'bot_command'
  ]);
  if (commonTypes.has(value.type)) {
    output.entities.push({ type: value.type, offset: start, length });
  } else if (value.type === 'url') {
    output.entities.push({ type: 'text_link', offset: start, length, url: value.url });
  } else if (value.type === 'email_address') {
    output.entities.push({ type: 'text_link', offset: start, length, url: `mailto:${value.email_address || ''}` });
  } else if (value.type === 'text_mention') {
    output.entities.push({ type: 'text_mention', offset: start, length, user: value.user });
  } else if (value.type === 'date_time') {
    output.entities.push({
      type: 'date_time',
      offset: start,
      length,
      unix_time: value.unix_time,
      date_time_format: value.date_time_format
    });
  } else if (Object.hasOwn(INLINE_TAGS, value.type)) {
    output.entities.push({ type: value.type, offset: start, length });
  }
}

function appendBlockAsEntities(block, output, depth = 0) {
  if (!block || typeof block !== 'object' || depth > 32) return;
  const start = output.text.length;
  const separate = () => {
    if (output.text.length > start && !output.text.endsWith('\n')) output.text += '\n';
  };

  if (block.type === 'list') {
    for (const item of asArray(block.items)) {
      for (const child of asArray(item?.blocks)) appendBlockAsEntities(child, output, depth + 1);
    }
  } else if (Array.isArray(block.blocks)) {
    if (block.summary) {
      appendRichTextAsEntities(block.summary, output, depth + 1);
      separate();
    }
    for (const child of block.blocks) appendBlockAsEntities(child, output, depth + 1);
    if (block.credit) {
      separate();
      appendRichTextAsEntities(block.credit, output, depth + 1);
    }
  } else if ('text' in block) {
    appendRichTextAsEntities(block.text, output, depth + 1);
  } else if (block.caption?.text) {
    appendRichTextAsEntities(block.caption.text, output, depth + 1);
    if (block.caption.credit) {
      separate();
      appendRichTextAsEntities(block.caption.credit, output, depth + 1);
    }
  } else {
    output.text += blockPlain(block, depth);
  }

  const length = output.text.length - start;
  if (length > 0 && block.type === 'blockquote') {
    output.entities.push({ type: 'blockquote', offset: start, length });
  } else if (length > 0 && block.type === 'expandable_blockquote') {
    output.entities.push({ type: 'expandable_blockquote', offset: start, length });
  } else if (length > 0 && block.type === 'pre') {
    output.entities.push({ type: 'pre', offset: start, length, language: block.language });
  }

  if (output.text.length > 0 && !output.text.endsWith('\n')) output.text += '\n';
}

export class TelegramRichText {
  static renderField(html, plainText, options) {
    const content = this.renderStoredHtml(html, plainText, options);
    let preformatted = false;
    return content.replace(/<[^>]+>|[^<]+/g, token => {
      if (token === '<pre>') preformatted = true;
      if (token === '</pre>') preformatted = false;
      // Rich HTML collapses literal newlines outside preformatted blocks.
      return preformatted || token.startsWith('<')
        ? token
        : token.replace(/\r\n|\n|\r/g, '<br>');
    });
  }

  /**
   * Validate application-owned Rich HTML and verify it still represents its plain sibling.
   * @param {string|undefined|null} html
   * @param {string} plainText
   * @param {{allowBlocks?: boolean}} [options]
   * @returns {string} Valid Rich HTML or escaped authoritative plain text
   */
  static renderStoredHtml(html, plainText, options = {}) {
    return validateStoredHtml(html, options.allowBlocks === true)
      && typeof plainText === 'string'
      && extractStoredPlainText(html) === plainText.replace(/\n+/g, '\n').replace(/\n$/, '')
      ? html
      : escapeHtml(typeof plainText === 'string' ? plainText : '');
  }
  /**
   * Convert a regular Telegram text and entity list to application-owned HTML.
   * @param {string} text
   * @param {Array<Object>} [entities]
   * @param {{allowBlocks?: boolean}} [options]
   * @returns {{text: string, html: string}}
   */
  static fromText(text, entities = [], options = {}) {
    const normalizedText = typeof text === 'string' ? text : '';
    return {
      text: normalizedText,
      html: normalizedText.length > MAX_RICH_TEXT_LENGTH
        ? escapeHtml(normalizedText)
        : serializeEntities(normalizedText, entities, options.allowBlocks === true)
    };
  }

  /**
   * Convert an incoming Telegram Rich Message to application-owned HTML.
   * @param {Object} richMessage
   * @param {{allowBlocks?: boolean}} [options]
   * @returns {{text: string, html: string}}
   */
  static fromRichMessage(richMessage, options = {}) {
    const state = { nodes: 0, exceeded: false };
    const blocks = Array.isArray(richMessage?.blocks) ? richMessage.blocks : [];
    const values = blocks.map(block => serializeBlock(block, state, options.allowBlocks === true))
      .filter(value => value.text);
    const text = values.map(value => value.text).join('\n');
    const html = values.map(value => value.html).join(options.allowBlocks === true ? '' : '<br>');
    return {
      text,
      html: state.exceeded || text.length > MAX_RICH_TEXT_LENGTH ? escapeHtml(text) : html
    };
  }

  /**
   * Normalize either Telegram text-message representation.
   * @param {Object} message
   * @param {{allowBlocks?: boolean}} [options]
   * @returns {{text: string, html: string}}
   */
  static fromMessage(message, options = {}) {
    if (message?.rich_message) return this.fromRichMessage(message.rich_message, options);
    return this.fromText(message?.text || '', message?.entities || [], options);
  }

  /**
   * Flatten either incoming representation to regular Telegram text/entity ranges.
   * This is used only while mapping formatted command value spans.
   * @param {Object} message
   * @returns {{text: string, entities: Array<Object>}}
   */
  static toTextMessage(message) {
    if (!message?.rich_message) {
      return {
        text: typeof message?.text === 'string' ? message.text : '',
        entities: Array.isArray(message?.entities) ? message.entities : []
      };
    }

    const output = { text: '', entities: [] };
    for (const block of asArray(message.rich_message.blocks)) appendBlockAsEntities(block, output);
    if (output.text.endsWith('\n')) output.text = output.text.slice(0, -1);
    return output;
  }
}
