import { escapeHtml } from './html-escape.js';
import { safeUrl, validDateTimeFormat, validMap, validateStoredHtml } from './ride-rich-html.js';

const MAX_RICH_DEPTH = 16;
const BLOCK_ENTITY_TYPES = new Set(['blockquote', 'expandable_blockquote', 'pre']);
const asArray = value => Array.isArray(value) ? value : [];
const MAX_RICH_NODES = 500;
const MAX_RICH_TEXT_LENGTH = 32768;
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
function escapeAttribute(value) {
  return escapeHtml(String(value));
}

function entityTags(entity, content, allowBlocks) {
  if (Object.hasOwn(INLINE_TAGS, entity.type)) return INLINE_TAGS[entity.type];

  if (entity.type === 'mathematical_expression' && content.trim() && content.length <= 1000) {
    return ['<tg-math>', '</tg-math>'];
  }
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

function splitsSurrogatePair(text, offset) {
  const high = text.charCodeAt(offset - 1);
  const low = text.charCodeAt(offset);
  return high >= 0xD800 && high <= 0xDBFF && low >= 0xDC00 && low <= 0xDFFF;
}

function validateEntityRanges(text, entities) {
  if (!Array.isArray(entities)) return [];
  const sorted = [...entities]
    .sort((left, right) => left?.offset - right?.offset
      || right?.length - left?.length);
  const stack = [];

  for (const entity of sorted) {
    if (!Number.isInteger(entity?.offset)
        || !Number.isInteger(entity.length)
        || entity.offset < 0
        || entity.length <= 0
        || entity.offset + entity.length > text.length
        || splitsSurrogatePair(text, entity.offset)
        || splitsSurrogatePair(text, entity.offset + entity.length)) {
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

// Both inputs become text with nested, trusted wrappers. Offsets always refer to
// this exact text (UTF-16), including one separator between consecutive blocks.
const literal = text => ({ text: typeof text === 'string' ? text : '' });

function group(parts, separator = '') {
  return { text: parts.map(part => part.text).join(separator), parts, separator };
}

function lines(parts, breaks = false) {
  return { ...group(parts.filter(part => part.text), '\n'), breaks };
}

function wrap(node, tags, block = false) {
  if (!tags[0]) return node;
  return { ...group([node]), tags, block };
}

function blockTag(tag, node) {
  return wrap(node, [`<${tag}>`, `</${tag}>`], true);
}

function render(node, allowBlocks, start, end, keepParagraph = false) {
  const full = start === 0 && end === node.text.length;
  if (node.divider && allowBlocks && full) return '<hr>';
  if (!node.parts) return escapeHtml(node.text.slice(start, end));

  // A partial table/list cannot retain orphaned cells/items. Only render
  // complete structured containers and formulas. Text styles can be clipped.
  const blocks = allowBlocks && (!node.atomic || full);
  const spansLines = keepParagraph || (node.separator === '\n' && node.text.slice(start, end).includes('\n'));
  const fragments = [];
  let offset = 0;
  for (const part of node.parts) {
    const limit = offset + part.text.length;
    if (full || (limit > start && offset < end)) {
      fragments.push(render(part, blocks, Math.max(0, start - offset),
        Math.min(part.text.length, end - offset), spansLines));
    }
    offset = limit + node.separator.length;
  }
  const html = fragments.join((!blocks || node.breaks) && node.separator ? '<br>' : '');
  if (!node.tags || (node.atomic && !full)
      || (node.block && (!blocks || (!full && !keepParagraph && node.tags[0] === '<p>')))) return html;
  return node.tags[0] + html + node.tags[1];
}

function wrapEntity(content, entity, allowBlocks, block = false) {
  const node = wrap(content, entityTags(entity, content.text, allowBlocks), block);
  if (entity.type === 'date_time' && Number.isSafeInteger(entity.unix_time) && entity.unix_time >= 0) {
    const date = new Date(entity.unix_time * 1000);
    if (Number.isFinite(date.getTime())) node.dateTime = date.toISOString();
  }
  return node;
}

function regularText(text, sorted) {
  if (!sorted?.length || sorted.length > MAX_RICH_NODES) return literal(text);

  let index = 0;
  function readRange(cursor, end, depth) {
    const parts = [];
    while (index < sorted.length && sorted[index].offset < end) {
      const entity = sorted[index++];
      const limit = entity.offset + entity.length;
      if (entity.offset > cursor) parts.push(literal(text.slice(cursor, entity.offset)));
      if (depth >= MAX_RICH_DEPTH) {
        while (index < sorted.length && sorted[index].offset < limit) index++;
        parts.push(literal(text.slice(entity.offset, limit)));
      } else {
        const content = readRange(entity.offset, limit, depth + 1);
        const block = BLOCK_ENTITY_TYPES.has(entity.type);
        parts.push(wrapEntity(content, entity, true, block));
      }
      cursor = limit;
    }
    if (cursor < end) parts.push(literal(text.slice(cursor, end)));
    return group(parts);
  }
  return readRange(0, text.length, 0);
}

function inline(value, state, depth) {
  if (!value || typeof value !== 'object') return literal(value);
  if (depth > 64) return literal('');
  state.nodes++;
  if (Array.isArray(value)) return group(value.map(item => inline(item, state, depth + 1)));

  let content;
  if (value.type === 'custom_emoji') content = literal(value.alternative_text);
  else if (value.type === 'mathematical_expression') content = literal(value.expression);
  else content = inline(value.text, state, depth + 1);

  if (depth > MAX_RICH_DEPTH) return { text: content.text, tooDeep: true };
  if (content.tooDeep) return content;
  if (value.type === 'bot_command') {
    const normalizeCommand = command => command.replace(/^\//, '').toLowerCase();
    if (value.bot_command === undefined || (typeof value.bot_command === 'string'
        && normalizeCommand(value.bot_command) === normalizeCommand(content.text))) {
      content.command = content.text;
    }
  }
  let entity = value;
  if (value.type === 'url') entity = { type: 'text_link', url: value.url };
  if (value.type === 'email_address') entity = { type: 'text_link', url: `mailto:${value.email_address || ''}` };
  const formatted = wrapEntity(content, entity, false);
  return value.type === 'mathematical_expression' ? { ...formatted, atomic: true } : formatted;
}

function mediaTag(block) {
  const { latitude, longitude } = block.location || {};
  if (block.type === 'map' && validMap(latitude, longitude, block.zoom)) {
    return `<tg-map lat="${latitude.toFixed(7)}" long="${longitude.toFixed(7)}" zoom="${block.zoom}"></tg-map>`;
  }
  const fileId = asArray(block.photo).at(-1)?.file_id;
  if (block.type === 'photo' && !block.has_spoiler
      && typeof fileId === 'string' && /^[A-Za-z0-9_-]{1,512}$/.test(fileId)) {
    return `<img src="tg://photo?id=${fileId}">`;
  }
  return null;
}

function readBlock(block, state, depth) {
  if (!block || typeof block !== 'object' || depth > 64) return literal('');
  state.nodes++;
  if (depth > MAX_RICH_DEPTH) state.exceeded = true;
  const text = value => inline(value, state, depth + 1);
  const children = blocks => asArray(blocks).map(child => readBlock(child, state, depth + 1));
  const credit = () => blockTag('cite', text(block.credit));

  switch (block.type) {
    case 'divider': return { text: '─', divider: true };
    case 'paragraph': return blockTag('p', text(block.text));
    case 'heading': {
      const level = block.size;
      const tag = Number.isInteger(level) && level >= 1 && level <= 6 ? `h${level}` : 'p';
      return blockTag(tag, text(block.text));
    }
    case 'footer': return blockTag('footer', text(block.text));
    case 'details': {
      const summary = blockTag('summary', text(block.summary));
      const body = children(block.blocks);
      if (!summary.text.trim()) return lines(body);
      const content = lines([summary, ...body]);
      return {
        ...wrap(content, [block.is_open === true ? '<details open>' : '<details>', '</details>'], true),
        atomic: true
      };
    }
    case 'pre': return wrap(text(block.text), entityTags(block, '', true), true);
    case 'pullquote': return blockTag('aside', lines([text(block.text), credit()]));
    case 'blockquote':
    case 'expandable_blockquote': {
      // Older Bot API versions supplied inline text instead of nested blocks.
      const body = asArray(block.blocks).length ? children(block.blocks) : [blockTag('p', text(block.text))];
      return wrap(lines([...body, credit()]), entityTags(block, '', true), true);
    }
    case 'list': {
      const items = asArray(block.items);
      const ordered = items.some(item => item?.value != null || /^[\divx]+[.)]?$/i.test(item?.label || ''));
      const entries = items.map(item => blockTag('li', lines(children(item?.blocks))));
      return { ...blockTag(ordered ? 'ol' : 'ul', lines(entries)), atomic: true };
    }
    case 'table': {
      const rows = asArray(block.cells);
      const caption = blockTag('caption', text(block.caption));
      const valid = rows.length > 0 && rows.length <= 20
        && rows.every(row => Array.isArray(row) && row.length > 0 && row.length <= 10);
      if (!valid) return blockTag('p', lines([text(block.caption), ...rows.flat().map(cell => text(cell?.text))], true));
      const body = rows.map(row => blockTag('tr', group(row.map(cell =>
        blockTag(cell?.is_header ? 'th' : 'td', text(cell?.text))), '\n')));
      return { ...blockTag('table', lines([caption, ...body])), atomic: true };
    }
    case 'mathematical_expression': {
      const expression = literal(block.expression);
      const tag = expression.text.trim() && expression.text.length <= 1000 ? 'tg-math-block' : 'p';
      return { ...blockTag(tag, expression), atomic: true };
    }
    default: {
      const caption = lines([text(block.caption?.text ?? block.caption), text(block.caption?.credit)], true);
      const media = mediaTag(block);
      if (media) {
        const content = caption.text ? caption : literal(block.type === 'map' ? '🗺️' : '📷');
        return { ...wrap(content, [`<figure>${media}<figcaption>`, '</figcaption></figure>'], true), atomic: true };
      }
      // Unsupported containers degrade to their visible content, never actions.
      return lines([
        blockTag('p', text(block.summary)), blockTag('p', text(block.text)),
        ...children(block.blocks), blockTag('p', caption), blockTag('p', text(block.credit))
      ]);
    }
  }
}

function source(root, command) {
  const dateTimes = [];
  function collectDates(node, start, inContentBlock = false) {
    // A paragraph inside a quote or list is still part of that enclosing block.
    const nested = inContentBlock || (node.block === true && node.tags[0] !== '<p>');
    if (node.dateTime && node.text) {
      dateTimes.push({ start, end: start + node.text.length, text: node.text, iso: node.dateTime, inContentBlock: nested });
    }
    for (const part of node.parts || []) {
      collectDates(part, start, nested);
      start += part.text.length + node.separator.length;
    }
  }
  collectDates(root, 0);
  return {
    text: root.text,
    command,
    dateTimes,
    dateInput: (start = 0, end = root.text.length) => {
      const match = dateTimes.find(date => date.start >= start && date.end <= end
        && !root.text.slice(start, date.start).trim() && !root.text.slice(date.end, end).trim());
      return match?.iso ?? root.text.slice(start, end);
    },
    format: ({ allowBlocks = false } = {}, start = 0, end = root.text.length) => ({
      text: root.text.slice(start, end),
      html: render(root, allowBlocks, start, end)
    })
  };
}

export class TelegramRichText {
  static renderField(html, plainText, options) {
    const content = this.renderStoredHtml(html, plainText, options);
    let preformatted = false;
    return content.replace(/<[^>]+>|[^<]+/g, token => {
      if (token === '<pre>' || token === '<tg-math-block>' || token === '<tg-math>') preformatted = true;
      if (token === '</pre>' || token === '</tg-math-block>' || token === '</tg-math>') preformatted = false;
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
    return validateStoredHtml(html, plainText, options.allowBlocks === true)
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
    return this.read({ text, entities }).format(options);
  }

  /**
   * Convert an incoming Telegram Rich Message to application-owned HTML.
   * @param {Object} richMessage
   * @param {{allowBlocks?: boolean}} [options]
   * @returns {{text: string, html: string}}
   */
  static fromRichMessage(richMessage, options = {}) {
    return this.read({ rich_message: richMessage }).format(options);
  }

  /** Normalize a whole wizard input using its field's formatting policy. */
  static fromMessage(message, options = {}) {
    return this.read(message).format(options);
  }

  /** Read once and render whole fields or selected UTF-16 ranges for commands and AI. */
  static read(message) {
    if (message?.rich_message) {
      const state = { nodes: 0, exceeded: false };
      const blocks = asArray(message.rich_message.blocks);
      const nodes = blocks.map(block => readBlock(block, state, 0));
      const root = lines(nodes);
      const exceeded = state.exceeded || state.nodes > MAX_RICH_NODES || root.text.length > MAX_RICH_TEXT_LENGTH;
      let first = blocks[0]?.type === 'paragraph' ? nodes[0] : undefined;
      while (first && !first.command && first.parts?.length) first = first.parts[0];
      const parsed = source(exceeded ? literal(root.text) : root, first?.command);
      if (!exceeded) {
        let offset = 0;
        parsed.blocks = nodes.flatMap((node, index) => {
          if (!node.text) return [];
          const start = offset;
          offset += node.text.length + 1;
          return [{ kind: blocks[index].type, start, end: offset - 1 }];
        });
      }
      return parsed;
    }
    const text = typeof message?.text === 'string' ? message.text : '';
    const entities = text.length <= MAX_RICH_TEXT_LENGTH ? validateEntityRanges(text, message?.entities) : null;
    const parsed = source(regularText(text, entities));
    const blocks = entities?.filter(entity => BLOCK_ENTITY_TYPES.has(entity.type)) || [];
    parsed.isInsideBlockEntity = (offset, start) => blocks.some(entity =>
      entity.offset >= start && entity.offset <= offset && offset < entity.offset + entity.length
    );
    return parsed;
  }
}
