// -----------------------------------------------------------------------------
// Integration configuration.
//
// The configuration is filled in by the user in Gladys, from the `config_schema`
// declared in `gladys-assistant-integration.json`. The SDK fetches it for you
// (`gladys.getConfig()`) and notifies you of every change through
// `gladys.onConfigUpdated()`.
//
// This module only provides defaults and normalizes the received object, so the
// rest of the code never has to deal with `undefined`.
// -----------------------------------------------------------------------------

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest.
export const DEFAULT_CONFIG = {
  // Followed stops, comma-separated: stop names, or the id of one boarding
  // point (see resolveStops in src/stas/gtfs.js).
  stops: '',
  // Lines to keep, comma-separated (`T1, M3`); empty = every line.
  lines: '',
  // Departures listed in the `departures` text feature of a stop.
  departures_count: 3,
  // Use the real-time feed (delays, cancellations) on top of the timetable.
  realtime: true,
  // "Departure soon" scene trigger: fired once per departure, this many
  // minutes before it.
  alert_minutes: 5,
  // "Departure delayed" scene trigger: fired once per departure late by at
  // least this many minutes.
  delay_minutes: 5,
  // Seconds between two refreshes of the stop devices. Gladys polls at most
  // once a minute: slower intervals are applied by skipping polls (see
  // createPoller in src/devices/index.js).
  poll_frequency: 60,
};

const MAX_DEPARTURES = 10;

/** Split a comma (or semicolon, or line break) separated list. */
export function parseList(value) {
  return String(value ?? '')
    .split(/[,;\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function toNumber(value, fallback, min, max) {
  const number = Number(value);
  if (value === '' || value === null || value === undefined || !Number.isFinite(number)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(number)));
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const merged = { ...DEFAULT_CONFIG, ...raw };
  return {
    ...merged,
    stops: parseList(merged.stops),
    lines: parseList(merged.lines),
    departures_count: toNumber(
      merged.departures_count,
      DEFAULT_CONFIG.departures_count,
      1,
      MAX_DEPARTURES,
    ),
    // A form may send the boolean as a string.
    realtime: merged.realtime !== false && merged.realtime !== 'false',
    alert_minutes: toNumber(merged.alert_minutes, DEFAULT_CONFIG.alert_minutes, 0, 60),
    delay_minutes: toNumber(merged.delay_minutes, DEFAULT_CONFIG.delay_minutes, 1, 60),
    poll_frequency: toNumber(merged.poll_frequency, DEFAULT_CONFIG.poll_frequency, 60, 600),
  };
}
