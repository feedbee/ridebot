export const FORMATTED_PARAM_FIELDS = Object.freeze({
  organizer: { valueKey: 'organizer', htmlKey: 'organizerHtml' },
  meet: { valueKey: 'meetingPoint', htmlKey: 'meetingPointHtml' },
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
  for (const { valueKey, htmlKey } of Object.values(FORMATTED_PARAM_FIELDS)) {
    if (Object.hasOwn(updates, valueKey) && !Object.hasOwn(updates, htmlKey)) {
      updates[htmlKey] = null;
    }
  }
}
