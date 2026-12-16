// Telegram trims leading paragraph breaks, so anchor the blank line with WORD JOINER.
export const RICH_SECTION_GAP = '&#8288;<br>';

/** Move generated lists outside paragraphs, retaining compact surrounding text.
 * @param {string} html - Already escaped HTML
 * @returns {string}
 */
export function normalizeRichLists(html) {
  return html.replace(/<p>([\s\S]*?)<\/p>/g, (paragraph, content) => {
    if (!content.includes('<ul>')) return paragraph;
    const parts = content.split(/(<ul>[\s\S]*?<\/ul>)/g);
    return parts.map((part, index) => {
      if (part.startsWith('<ul>')) return part;
      const text = part.replace(/^(?:<br>|\n)+|(?:<br>|\n)+$/g, '');
      const hasSectionGap = parts[index - 1]?.startsWith('<ul>') && /^(?:<br>|\n){2}/.test(part);
      return text ? `<p>${hasSectionGap ? RICH_SECTION_GAP : ''}${text}</p>` : '';
    }).join('');
  });
}

/** Convert existing line-oriented HTML to a Rich Message containing native lists.
 * @param {string} text - Already escaped HTML
 * @returns {{html: string}}
 */
export function richListMessage(text) {
  return { html: normalizeRichLists(text.replace(/\n(?=<ul>)/g, '')
    .replace(/<\/ul>\n\n/g, `</ul>${RICH_SECTION_GAP}`)
    .replace(/<\/ul>\n/g, '</ul>').replace(/\n/g, '<br>')) };
}
