import { escapeHtml } from './html-escape.js';

const MAPS_HOST = String.raw`\bhttps?:\/\/(?:maps\.app\.goo\.gl\/|(?:www\.)?google\.com\/maps(?:\/|[?#]))`;
const MAPS_URL = new RegExp(`${MAPS_HOST}[^\\s<>"]*`, 'gi');
const ESCAPED_MAPS_URL = new RegExp(`${MAPS_HOST}(?:(?!&(?:quot|lt|gt);)[^\\s<>"])*`, 'gi');

/** Render user text with compact Google Maps links, preserving URL contents.
 * @param {string} text
 * @returns {string}
 */
export function formatGoogleMapsLinks(text) {
  let result = '';
  let offset = 0;
  for (const match of text.matchAll(MAPS_URL)) {
    result += escapeHtml(text.slice(offset, match.index));
    result += `<a href="${escapeHtml(match[0])}">[Google Maps]</a>`;
    offset = match.index + match[0].length;
  }
  return result + escapeHtml(text.slice(offset));
}

/** Compact map URLs in validated Rich HTML while preserving custom link labels and code. */
export function compactRichGoogleMapsLinks(html) {
  return html.replace(/<(a|pre|code|tg-math|tg-math-block)(?:\s[^>]*)?>[\s\S]*?<\/\1>|<[^>]*>|[^<]+/g, token => {
    const link = token.match(/^<a href="([^"]+)">([^<]+)<\/a>$/);
    if (link) {
      const match = [...link[1].matchAll(MAPS_URL)][0];
      return link[1] === link[2] && match?.[0] === link[1]
        ? `<a href="${link[1]}">[Google Maps]</a>`
        : token;
    }
    return token.startsWith('<') ? token
      : token.replace(ESCAPED_MAPS_URL, url => `<a href="${url}">[Google Maps]</a>`);
  });
}
