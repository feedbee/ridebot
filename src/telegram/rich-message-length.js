import * as cheerio from 'cheerio';
import { escapeHtml } from '../utils/html-escape.js';

export const MAX_RICH_MESSAGE_LENGTH = 4096;

const ATOMIC_RICH_TAG = /^<(table|figure|tg-math-block|tg-math|details|tg-emoji|tg-time)(?:\s[^>]*)?>$/;

function* truncationTokens(html) {
  const tokens = html.match(/<[^>]+>|&(?:#\d+|#x[\da-f]+|\w+);|[^<&]|[<&]/giu) || [];
  let atomicTag;
  let fragment = [];
  let depth = 0;
  for (const token of tokens) {
    const opening = token.match(ATOMIC_RICH_TAG)?.[1];
    if (!depth && !opening) {
      yield token;
      continue;
    }
    if (!depth) atomicTag = opening;
    fragment.push(token);
    if (opening === atomicTag) depth++;
    if (token === `</${atomicTag}>` && --depth === 0) {
      yield fragment.join('');
      fragment = [];
    }
  }
}

export function truncateRichHtml(html, maxLength, marker) {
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
  if (ATOMIC_RICH_TAG.test(token.slice(0, token.indexOf('>') + 1))) return visibleHtmlLength(token);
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

export function visibleHtmlLength(html) {
  const $ = cheerio.load(html || '', {}, false);
  $('br').replaceWith('\n');
  $('p, pre, blockquote, li').each((_, element) => {
    $(element).append('\n');
  });
  return $.root().text().length;
}
