const PHOTO_TAG = /<img src="tg:\/\/photo\?id=([A-Za-z0-9_-]{1,512})">/g;

/** Map stored Telegram photo references to the outgoing Rich Message media list. */
export function toOutgoingMessage(html) {
  const media = [];
  html = html.replace(PHOTO_TAG, (_, fileId) => {
    const id = `ride_photo_${media.length}`;
    media.push({ id, media: { type: 'photo', media: fileId } });
    return `<img src="tg://photo?id=${id}"/>`;
  }).replace(/<\/tg-map>/g, '').replace(/(<tg-map [^>]+)>/g, '$1/>').replace(/<hr>/g, '<hr/>');
  return media.length ? { html, media } : { html };
}
