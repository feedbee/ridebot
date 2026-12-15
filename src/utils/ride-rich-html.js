import * as cheerio from 'cheerio';

const SAFE_URL_PROTOCOLS = new Set(['http:', 'https:', 'tg:', 'mailto:']);
const INLINE_HTML_TAGS = new Set(['b', 'i', 'u', 's', 'tg-spoiler', 'code', 'sub', 'sup', 'mark', 'a', 'tg-emoji', 'tg-time', 'tg-math', 'br']);
const BLOCK_HTML_TAGS = new Set(['p', 'pre', 'blockquote', 'cite', 'ul', 'ol', 'li',
  'table', 'caption', 'tr', 'td', 'th', 'tg-map', 'tg-math-block', 'img', 'figure', 'figcaption',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'aside', 'footer', 'hr', 'details', 'summary']);
// Leave room for the announcement header, teaser, ride details, and controls.
const MAX_FIELD_BLOCKS = 450;
const MAX_FIELD_MEDIA = 49;
const MAX_FIELD_DEPTH = 14;
const COUNTED_TAGS = new Set([...BLOCK_HTML_TAGS].filter(tag =>
  !['caption', 'td', 'th', 'figcaption', 'cite', 'summary'].includes(tag)
));
const MAP_TAG = /^<tg-map lat="(-?[\d.]+)" long="(-?[\d.]+)" zoom="(\d+)">$/;

export function validMap(latitude, longitude, zoom) {
  return Number.isFinite(latitude) && Math.abs(latitude) <= 90
    && Number.isFinite(longitude) && Math.abs(longitude) <= 180
    && Number.isInteger(zoom) && zoom >= 13 && zoom <= 20;
}

function isAllowedOpeningTag(token, allowBlocks) {
  const match = token.match(/^<([a-z][a-z0-9-]*)([^>]*)>$/);
  if (!match) return false;
  const [, name, attributes] = match;
  if (!INLINE_HTML_TAGS.has(name) && !(allowBlocks && BLOCK_HTML_TAGS.has(name))) return false;
  if (name === 'img') return /^ src="tg:\/\/photo\?id=[A-Za-z0-9_-]{1,512}"$/.test(attributes);
  if (name === 'tg-map') {
    const map = token.match(MAP_TAG);
    return !!map && validMap(...map.slice(1).map(Number));
  }
  if (name === 'a') return /^ href="(?:https?:\/\/|tg:\/\/|mailto:)[^"<>]*"$/i.test(attributes);
  if (name === 'tg-emoji') return /^ emoji-id="\d+"$/.test(attributes);
  if (name === 'tg-time') return /^ unix="\d+"(?: format="[wdDtTr]{1,3}")?$/.test(attributes);
  if (name === 'blockquote') return attributes === '' || attributes === ' expandable';
  if (name === 'details') return attributes === '' || attributes === ' open';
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
  if (name === 'img' || name === 'tg-map') return true; // Exact syntax checked by the tag allowlist.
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
  if (name === 'details' && hasOnlyAttributes(element, ['open'])) return element.attribs.open === '';
  if (name === 'code' && allowBlocks && Object.keys(element.attribs || {}).length > 0) {
    return hasOnlyAttributes(element, ['class'])
      && /^language-[\w+-]{1,32}$/.test(element.attribs.class);
  }
  return Object.keys(element.attribs || {}).length === 0;
}

export function validateStoredHtml(html, plainText, allowBlocks) {
  if (typeof plainText !== 'string' || typeof html !== 'string' || !html || html.length > 131072) return false;
  const tokens = html.match(/<[^>]*>|[^<]+/g) || [];
  if (tokens.join('') !== html) return false;
  const stack = [];
  let blocks = 0;
  let media = 0;
  for (const token of tokens) {
    if (!token.startsWith('<')) continue;
    const closing = token.match(/^<\/([a-z][a-z0-9-]*)>$/);
    if (closing) {
      if (stack.pop() !== closing[1]) return false;
      continue;
    }
    if (!isAllowedOpeningTag(token, allowBlocks)) return false;
    const tag = token.match(/^<([a-z][a-z0-9-]*)/)[1];
    if (COUNTED_TAGS.has(tag) && ++blocks > MAX_FIELD_BLOCKS) return false;
    if (tag === 'img' && ++media > MAX_FIELD_MEDIA) return false;
    if (tag === 'br' || tag === 'hr' || tag === 'img') continue;
    stack.push(tag);
    if (stack.length > MAX_FIELD_DEPTH) return false;
  }
  if (stack.length !== 0) return false;

  const $ = cheerio.load(html, {}, false);
  for (const element of $('*').toArray()) {
    if (allowBlocks && element.name === 'tbody' && hasOnlyAttributes(element, [])) continue;
    if (!validateStoredElement(element, allowBlocks)) return false;
  }
  $('br').replaceWith('\n');
  $('hr').replaceWith('\n─\n');
  $('aside > cite').before('\n');
  $('details, summary').append('\n');
  $('p, pre, blockquote, cite, li, caption, td, th, tg-math-block, figure, h1, h2, h3, h4, h5, h6, aside, footer').each((_, element) => {
    $(element).append('\n');
  });
  const normalize = text => text.replace(/\r\n?/g, '\n').replace(/\n+/g, '\n').replace(/\n$/, '');
  return normalize($.root().text()).replace(/^\n(?=─)/, '') === normalize(plainText);
}

export function safeUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u001F\u007F]/.test(value)) return null;
  try {
    const url = new URL(value);
    return SAFE_URL_PROTOCOLS.has(url.protocol) ? value : null;
  } catch {
    return null;
  }
}

export function validDateTimeFormat(value) {
  return value === 'r' || /^(?:w(?:[dD](?:[tT])?|[tT]?)?|[dD](?:[tT])?|[tT])$/.test(value || '');
}
