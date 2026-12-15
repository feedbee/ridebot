import { escapeHtml } from './html-escape.js';
import { meetingPointRanges, meetingPointsToInput } from './start-points.js';

export const FORMATTED_PARAM_FIELDS = Object.freeze({
  organizer: { valueKey: 'organizer', htmlKey: 'organizerHtml' },
  meet: { valueKey: 'meetingPoint', htmlKey: 'meetingPointHtml', alternateKey: 'meetingPoints' },
  info: { valueKey: 'additionalInfo', htmlKey: 'additionalInfoHtml', allowBlocks: true }
});

export function formattedField(valueKey) {
  return Object.values(FORMATTED_PARAM_FIELDS).find(field => field.valueKey === valueKey);
}

export function applyFormattedParamFields(target, params, formattedParams = {}, clearMissing = false) {
  for (const [paramKey, { htmlKey, valueKey }] of Object.entries(FORMATTED_PARAM_FIELDS)) {
    if (params[paramKey] === undefined) continue;
    const formattedValue = formattedParams[paramKey];
    const html = formattedValue?.html;
    if (formattedValue?.text === target[valueKey] && params[paramKey] !== '-' && typeof html === 'string' && html.length > 0) {
      target[htmlKey] = html;
    } else if (clearMissing) {
      target[htmlKey] = null;
    }
  }
}

export function clearStaleFormattedFields(updates) {
  for (const { valueKey, htmlKey, alternateKey } of Object.values(FORMATTED_PARAM_FIELDS)) {
    const changesValue = Object.hasOwn(updates, valueKey) || (alternateKey && Object.hasOwn(updates, alternateKey));
    if (changesValue && !Object.hasOwn(updates, htmlKey)) {
      updates[htmlKey] = null;
    }
  }
}

/** Assemble independently formatted points around the same canonical labels as plain text. */
export function joinFormattedMeetingPoints(points) {
  return {
    text: meetingPointsToInput(points.map(point => point.text)),
    html: points.length > 1
      ? points.map((point, index) => `S${index + 1}: ${point.html}`).join('<br>')
      : points[0]?.html || ''
  };
}

/** Project source formatting onto the normalized point values. */
export function formatMeetingInput(source, start, end) {
  const ranges = meetingPointRanges(source.text.slice(start, end));
  const points = ranges.map(range =>
    source.format(FORMATTED_PARAM_FIELDS.meet, start + range.start, start + range.end)
  );
  if (points.every(point => point.html === escapeHtml(point.text))) {
    const text = meetingPointsToInput(points.map(point => point.text));
    return { text, html: escapeHtml(text) };
  }
  return joinFormattedMeetingPoints(points);
}
