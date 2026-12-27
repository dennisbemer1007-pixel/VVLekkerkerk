import { normalizeObligation, serializeJsonArray, parseUnavailableWeekdays, parsePreferredSlots } from '../../lib/obligation.js';

export function publicAbsence(absence) {
  return {
    id: absence.id,
    personId: absence.personId,
    fromDate: absence.fromDate,
    toDate: absence.toDate,
    note: absence.note || '',
  };
}


export function preferenceFieldsFromBody(body) {
  const data = {};
  if (body.obligation !== undefined || body.mandatoryBar !== undefined) {
    data.obligation = normalizeObligation(body.obligation, body.mandatoryBar);
  }
  if (body.unavailableWeekdays !== undefined) {
    data.unavailableWeekdays = serializeJsonArray(
      parseUnavailableWeekdays(
        Array.isArray(body.unavailableWeekdays)
          ? JSON.stringify(body.unavailableWeekdays)
          : body.unavailableWeekdays,
      ).map(String),
    );
  }
  if (body.preferredSlots !== undefined) {
    data.preferredSlots = serializeJsonArray(
      parsePreferredSlots(
        Array.isArray(body.preferredSlots)
          ? JSON.stringify(body.preferredSlots)
          : body.preferredSlots,
      ),
    );
  }
  return data;
}

