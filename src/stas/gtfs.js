// -----------------------------------------------------------------------------
// STAS theoretical timetable (static GTFS).
//
// Saint-Étienne Métropole publishes the whole network as a GTFS archive (open
// data, Etalab licence, no account): stops, lines, trips, calendars and the
// stop times of every trip. The archive is ~10 MB zipped and ~65 MB of CSV:
// only the stop times of the stops the user follows are kept in memory.
// -----------------------------------------------------------------------------

import { readCsv } from './csv.js';
import { openZip } from './zip.js';
import { parseGtfsTime, weekday } from './time.js';

// GTFS route_type values the STAS uses (11 = trolleybus).
const ROUTE_TYPES = { 0: 'tram', 3: 'bus', 11: 'trolleybus' };

// A stop_times row with pickup_type 1 lets nobody board: the terminus of a
// trip, which is an arrival, never a departure.
const NO_PICKUP = '1';

/** Accent-, case- and punctuation-insensitive form of a name, for matching. */
export function normalizeName(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
}

/** Lower-case, dash-separated form of a name: the stable part of an external id. */
export function slugify(value) {
  return normalizeName(value).toLowerCase().replace(/ /g, '-');
}

/** Normalized line name (`t1` → `T1`), for the line filters. */
export function normalizeLine(value) {
  return normalizeName(value).replace(/ /g, '');
}

/**
 * Read access to the files of a GTFS archive.
 * @param {Buffer} buffer the ZIP archive
 */
export function openGtfs(buffer) {
  const zip = openZip(buffer);
  for (const file of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!zip.has(file)) {
      throw new Error(`Invalid GTFS archive: ${file} is missing`);
    }
  }
  return {
    has: (file) => zip.has(file),
    rows: (file) => readCsv(zip.stream(file)),
  };
}

/** Every boarding point of the network: `[{ id, code, name, lat, lon }]`. */
export async function loadStops(gtfs) {
  const stops = [];
  for await (const row of gtfs.rows('stops.txt')) {
    // location_type 0 (or empty) is a boarding point; stations, entrances and
    // nodes carry no stop times.
    if (row.location_type && row.location_type !== '0') {
      continue;
    }
    stops.push({
      id: row.stop_id,
      code: row.stop_code ?? '',
      name: (row.stop_name ?? '').trim(),
      lat: Number(row.stop_lat),
      lon: Number(row.stop_lon),
    });
  }
  return stops;
}

/**
 * Resolve the stops the user typed in the configuration.
 *
 * An entry is either a stop NAME (accents and case ignored) — every boarding
 * point carrying that name, both directions — or the `stop_id` / `stop_code`
 * of ONE boarding point, to follow a single direction. The STAS GTFS has no
 * parent stations, so the name is what groups the boarding points of a stop.
 *
 * @returns {{ stops: { key: string, name: string, stopIds: string[] }[], unknown: string[] }}
 */
export function resolveStops(allStops, entries) {
  const byName = new Map();
  const byId = new Map();
  for (const stop of allStops) {
    const name = normalizeName(stop.name);
    if (!byName.has(name)) {
      byName.set(name, []);
    }
    byName.get(name).push(stop);
    byId.set(stop.id.toUpperCase(), stop);
    if (stop.code) {
      byId.set(stop.code.toUpperCase(), stop);
    }
  }

  const stops = [];
  const unknown = [];
  const seen = new Set();
  for (const entry of entries) {
    const single = byId.get(entry.trim().toUpperCase());
    let resolved;
    if (single) {
      // The platform's own stop_id: stable, and distinct from the stop-area key.
      resolved = {
        key: `quay-${slugify(single.id)}`,
        name: `${single.name} (${single.id})`,
        stopIds: [single.id],
      };
    } else {
      const group = byName.get(normalizeName(entry));
      if (!group) {
        unknown.push(entry);
        continue;
      }
      resolved = {
        key: slugify(group[0].name),
        name: group[0].name,
        stopIds: group.map((stop) => stop.id),
      };
    }
    if (!seen.has(resolved.key)) {
      seen.add(resolved.key);
      stops.push(resolved);
    }
  }
  return { stops, unknown };
}

/**
 * Stop names matching a search, best matches first (for the "Search a stop"
 * action): `[{ name, ids: string[] }]`.
 */
export function searchStopNames(allStops, query, limit = 10) {
  const needle = normalizeName(query);
  if (!needle) {
    return [];
  }
  const groups = new Map();
  for (const stop of allStops) {
    const name = normalizeName(stop.name);
    if (!name.includes(needle)) {
      continue;
    }
    if (!groups.has(name)) {
      groups.set(name, {
        name: stop.name,
        ids: [],
        rank: name === needle ? 0 : name.startsWith(needle) ? 1 : 2,
      });
    }
    groups.get(name).ids.push(stop.id);
  }
  return [...groups.values()]
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .slice(0, limit)
    .map(({ name, ids }) => ({ name, ids: ids.sort() }));
}

/**
 * Load the timetable of a set of boarding points: their stop times, and the
 * trips, lines and calendars those stop times reference.
 * @param {Set<string>} stopIds
 */
export async function loadTimetable(gtfs, stopIds) {
  const stopTimes = new Map();
  const tripIds = new Set();
  for await (const row of gtfs.rows('stop_times.txt')) {
    if (!stopIds.has(row.stop_id) || row.pickup_type === NO_PICKUP) {
      continue;
    }
    const seconds = parseGtfsTime(row.departure_time) ?? parseGtfsTime(row.arrival_time);
    if (seconds === null) {
      continue;
    }
    if (!stopTimes.has(row.stop_id)) {
      stopTimes.set(row.stop_id, []);
    }
    stopTimes.get(row.stop_id).push({
      tripId: row.trip_id,
      seconds,
      sequence: Number(row.stop_sequence),
    });
    tripIds.add(row.trip_id);
  }

  const trips = new Map();
  const routeIds = new Set();
  const serviceIds = new Set();
  for await (const row of gtfs.rows('trips.txt')) {
    if (!tripIds.has(row.trip_id)) {
      continue;
    }
    trips.set(row.trip_id, {
      routeId: row.route_id,
      serviceId: row.service_id,
      headsign: (row.trip_headsign ?? '').trim(),
    });
    routeIds.add(row.route_id);
    serviceIds.add(row.service_id);
  }

  const routes = new Map();
  for await (const row of gtfs.rows('routes.txt')) {
    if (!routeIds.has(row.route_id)) {
      continue;
    }
    routes.set(row.route_id, {
      name: (row.route_short_name || row.route_long_name || row.route_id).trim(),
      longName: (row.route_long_name ?? '').trim(),
      mode: ROUTE_TYPES[row.route_type] ?? 'bus',
      color: /^[0-9a-f]{6}$/i.test(row.route_color ?? '') ? `#${row.route_color}` : null,
    });
  }

  const calendar = new Map();
  if (gtfs.has('calendar.txt')) {
    for await (const row of gtfs.rows('calendar.txt')) {
      if (!serviceIds.has(row.service_id)) {
        continue;
      }
      calendar.set(row.service_id, {
        days: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map(
          (day) => row[day] === '1',
        ),
        start: row.start_date,
        end: row.end_date,
      });
    }
  }

  const exceptions = new Map();
  if (gtfs.has('calendar_dates.txt')) {
    for await (const row of gtfs.rows('calendar_dates.txt')) {
      if (!serviceIds.has(row.service_id)) {
        continue;
      }
      if (!exceptions.has(row.service_id)) {
        exceptions.set(row.service_id, new Map());
      }
      exceptions.get(row.service_id).set(row.date, row.exception_type === '1');
    }
  }

  for (const list of stopTimes.values()) {
    list.sort((a, b) => a.seconds - b.seconds);
  }
  return { stopTimes, trips, routes, calendar, exceptions };
}

/** Whether a service runs on a GTFS date (`YYYYMMDD`). */
export function isServiceActive(timetable, serviceId, date) {
  const exception = timetable.exceptions.get(serviceId)?.get(date);
  if (exception !== undefined) {
    return exception;
  }
  const entry = timetable.calendar.get(serviceId);
  if (!entry || date < entry.start || date > entry.end) {
    return false;
  }
  return entry.days[weekday(date)];
}

/** Lines serving a set of boarding points, sorted by name. */
export function linesAt(timetable, stopIds) {
  const names = new Set();
  for (const stopId of stopIds) {
    for (const { tripId } of timetable.stopTimes.get(stopId) ?? []) {
      const route = timetable.routes.get(timetable.trips.get(tripId)?.routeId);
      if (route) {
        names.add(route.name);
      }
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
}
