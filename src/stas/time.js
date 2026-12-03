// -----------------------------------------------------------------------------
// Saint-Étienne time helpers.
//
// GTFS times are local times (Europe/Paris) counted from the "service day",
// and may exceed 24:00:00 for the trips running past midnight. The container
// clock is UTC: every conversion goes through Intl, which knows the daylight
// saving rules, so no timezone library is needed.
// -----------------------------------------------------------------------------

export const TIME_ZONE = 'Europe/Paris';

const DAY_MS = 24 * 60 * 60 * 1000;

const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function localParts(ms) {
  const parts = {};
  for (const { type, value } of partsFormat.formatToParts(new Date(ms))) {
    parts[type] = Number(value);
  }
  return parts;
}

/** Offset of Saint-Étienne local time from UTC at an instant, in ms. */
export function offsetAt(ms) {
  const p = localParts(ms);
  const localAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return localAsUtc - Math.floor(ms / 1000) * 1000;
}

const pad = (value) => String(value).padStart(2, '0');

/** Local calendar date of an instant, as a GTFS date (`YYYYMMDD`). */
export function localDate(ms) {
  const p = localParts(ms);
  return `${p.year}${pad(p.month)}${pad(p.day)}`;
}

/** Local `HH:MM` of an instant. */
export function formatClock(ms) {
  const p = localParts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

function splitDate(date) {
  return [Number(date.slice(0, 4)), Number(date.slice(4, 6)), Number(date.slice(6, 8))];
}

/** `YYYYMMDD` shifted by a number of days. */
export function addDays(date, days) {
  const [year, month, day] = splitDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return `${shifted.getUTCFullYear()}${pad(shifted.getUTCMonth() + 1)}${pad(shifted.getUTCDate())}`;
}

/** Day of the week of a GTFS date: 0 = Monday … 6 = Sunday (the calendar.txt order). */
export function weekday(date) {
  const [year, month, day] = splitDate(date);
  return (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
}

/**
 * Origin of a GTFS service day: "noon minus 12 h" in local time (the GTFS
 * definition), which stays right on the daylight saving days.
 */
export function serviceDayStart(date) {
  const [year, month, day] = splitDate(date);
  const noonAsUtc = Date.UTC(year, month - 1, day, 12);
  const noon = noonAsUtc - offsetAt(noonAsUtc - 2 * 60 * 60 * 1000);
  return noon - 12 * 60 * 60 * 1000;
}

/** Seconds since the service day origin of a GTFS time (`25:04:00` is allowed). */
export function parseGtfsTime(value) {
  const match = /^\s*(\d{1,3}):(\d{2}):(\d{2})\s*$/.exec(value ?? '');
  if (!match) {
    return null;
  }
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}
