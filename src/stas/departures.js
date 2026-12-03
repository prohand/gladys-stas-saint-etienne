// -----------------------------------------------------------------------------
// Next departures at a stop: the theoretical timetable, corrected by the
// real-time trip updates when the STAS feed has some.
// -----------------------------------------------------------------------------

import { isServiceActive, normalizeLine, normalizeName } from './gtfs.js';
import { predictDeparture } from './realtime.js';
import { addDays, localDate, serviceDayStart } from './time.js';

const MINUTE_MS = 60 * 1000;

// A departure stays listed this long after its time: a tram announced "now"
// should not vanish before it leaves.
const GRACE_MS = 30 * 1000;
// How far a late vehicle can still be expected: a theoretical departure up to
// this long ago is kept when the real-time feed may report it late.
const LATE_WINDOW_MS = 60 * MINUTE_MS;
// Look this far ahead: the first departure of the morning, seen at night.
export const DEFAULT_HORIZON_MS = 18 * 60 * MINUTE_MS;

/**
 * List the departures from a set of boarding points, soonest first.
 *
 * @param {object} timetable   loadTimetable() result
 * @param {string[]} stopIds   boarding points of the stop
 * @param {object} options
 * @param {number} options.now                 current instant (ms)
 * @param {Map} [options.tripUpdates]          parseTripUpdates() result
 * @param {string[]} [options.lines]           line filter (names), empty = all
 * @param {string} [options.destination]       destination filter (substring)
 * @param {number} [options.limit]             max departures (cancelled ones excluded)
 * @param {number} [options.horizonMs]
 * @returns {Departure[]} cancelled departures are returned too, flagged, and
 *   do not count in the limit
 *
 * @typedef {object} Departure
 * @property {string} tripId
 * @property {string} stopId
 * @property {string} serviceDate  GTFS date of the trip
 * @property {string} line
 * @property {string} mode         'tram' | 'bus' | 'trolleybus'
 * @property {string|null} color
 * @property {string} destination
 * @property {number} scheduled    theoretical departure (ms)
 * @property {number} expected     predicted departure (ms)
 * @property {boolean} realtime    true when `expected` comes from the feed
 * @property {number} delay        expected - scheduled, in seconds
 * @property {boolean} cancelled
 */
export function nextDepartures(timetable, stopIds, options) {
  const {
    now,
    tripUpdates = new Map(),
    lines = [],
    destination = '',
    limit = 10,
    horizonMs = DEFAULT_HORIZON_MS,
  } = options;
  const lineFilter = new Set(lines.map(normalizeLine));
  const destinationFilter = normalizeName(destination);
  const today = localDate(now);
  // Yesterday's service day for the trips past midnight, tomorrow's for the
  // first departures seen late in the evening.
  const days = [-1, 0, 1].map((shift) => {
    const date = addDays(today, shift);
    return { date, start: serviceDayStart(date) };
  });

  const candidates = [];
  for (const stopId of stopIds) {
    for (const stopTime of timetable.stopTimes.get(stopId) ?? []) {
      const trip = timetable.trips.get(stopTime.tripId);
      const route = timetable.routes.get(trip?.routeId);
      if (!trip || !route) continue;
      if (lineFilter.size > 0 && !lineFilter.has(normalizeLine(route.name))) continue;
      if (destinationFilter && !normalizeName(trip.headsign).includes(destinationFilter)) continue;
      for (const day of days) {
        const scheduled = day.start + stopTime.seconds * 1000;
        if (scheduled < now - LATE_WINDOW_MS || scheduled > now + horizonMs) continue;
        if (!isServiceActive(timetable, trip.serviceId, day.date)) continue;
        candidates.push({ stopTime, trip, route, stopId, serviceDate: day.date, scheduled });
      }
    }
  }

  const departures = [];
  for (const { stopTime, trip, route, stopId, serviceDate, scheduled } of candidates) {
    const prediction = predictDeparture(tripUpdates.get(stopTime.tripId), {
      stopId,
      sequence: stopTime.sequence,
      scheduled,
      serviceDate,
    });
    const expected = prediction?.expected ?? scheduled;
    if (expected < now - GRACE_MS) continue;
    departures.push({
      tripId: stopTime.tripId,
      stopId,
      serviceDate,
      line: route.name,
      mode: route.mode,
      color: route.color,
      destination: trip.headsign || route.longName,
      scheduled,
      expected,
      realtime: prediction?.expected !== undefined,
      delay: Math.round((expected - scheduled) / 1000),
      cancelled: prediction?.cancelled === true,
    });
  }
  departures.sort((a, b) => a.expected - b.expected || a.line.localeCompare(b.line));

  const result = [];
  let kept = 0;
  for (const departure of departures) {
    if (departure.cancelled) {
      result.push(departure);
    } else if (kept < limit) {
      result.push(departure);
      kept += 1;
    }
  }
  // Cancelled departures later than the last one kept carry no information.
  const last = result.findLast((departure) => !departure.cancelled);
  return result.filter(
    (departure) => !departure.cancelled || !last || departure.expected <= last.expected,
  );
}

/** Whole minutes before a departure (0 when it is due). */
export function minutesUntil(departure, now) {
  return Math.max(0, Math.floor((departure.expected - now) / MINUTE_MS));
}
