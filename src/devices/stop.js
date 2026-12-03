// -----------------------------------------------------------------------------
// Device type: STOP
//
// One device per followed stop, read-only, refreshed by polling:
//   - the minutes before the next two departures (duration features, usable
//     in scene conditions: "if the next tram leaves in less than 5 min");
//   - their line, destination and time as texts;
//   - the list of the next departures, as one text.
// On every refresh the stop also fires the scene triggers: departure soon,
// departure delayed, departure cancelled — once per departure each.
// -----------------------------------------------------------------------------

import {
  createLogger,
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
  DEVICE_POLL_FREQUENCIES,
} from '@gladysassistant/integration-sdk';
import { minutesUntil } from '../stas/departures.js';
import { formatClock } from '../stas/time.js';

const DEVICE_TYPE = 'stop';

const logger = createLogger({ name: DEVICE_TYPE });

// Feature keys: forever, Gladys keys the history on them.
export const FEATURE = {
  NEXT_MINUTES: 'next-minutes',
  NEXT_DEPARTURE: 'next-departure',
  SECOND_MINUTES: 'second-minutes',
  SECOND_DEPARTURE: 'second-departure',
  DEPARTURES: 'departures',
};

// Scene trigger keys, as declared in the manifest `scene_triggers` field.
export const TRIGGERS = {
  DEPARTURE_SOON: 'departure_soon',
  DEPARTURE_DELAYED: 'departure_delayed',
  DEPARTURE_CANCELLED: 'departure_cancelled',
};

// Departures computed per refresh: enough to see every departure due within
// the alert window, even at the busiest stops.
export const DEPARTURES_PER_REFRESH = 10;

// A duration feature needs a range: a whole day covers the first departure of
// the morning seen at night.
const MAX_MINUTES = 24 * 60;

// Shown when there is no departure (end of service, line filter...).
export const NO_DEPARTURE = '—';

// An unchanged text is re-sent this often, so it stays recently dated.
const HEARTBEAT_MS = 30 * 60 * 1000;

/** `T1 → SOLAURE · 18:42` */
export function describeDeparture(departure) {
  return `${departure.line} → ${departure.destination} · ${formatClock(departure.expected)}`;
}

/** `3 min T1 → SOLAURE | 8 min M3 → COTONNE` */
export function summarizeDepartures(departures, now) {
  if (departures.length === 0) {
    return NO_DEPARTURE;
  }
  return departures
    .map(
      (departure) =>
        `${minutesUntil(departure, now)} min ${departure.line} → ${departure.destination}`,
    )
    .join(' | ');
}

const durationFeature = (name, externalId) => ({
  name,
  external_id: externalId,
  category: DEVICE_FEATURE_CATEGORIES.DURATION,
  type: DEVICE_FEATURE_TYPES.DURATION.INTEGER,
  unit: DEVICE_FEATURE_UNITS.MINUTES,
  min: 0,
  max: MAX_MINUTES,
  read_only: true,
  has_feedback: false,
  keep_history: false,
});

const textFeature = (name, externalId) => ({
  name,
  external_id: externalId,
  category: DEVICE_FEATURE_CATEGORIES.TEXT,
  type: DEVICE_FEATURE_TYPES.TEXT.TEXT,
  min: 0,
  max: 0,
  read_only: true,
  has_feedback: false,
  keep_history: false,
});

/**
 * Remembers which departures already fired a trigger, so each one fires once
 * per departure and not on every refresh.
 */
export function createTriggerMemory() {
  const fired = new Map(); // key -> instant after which it can be forgotten
  return {
    firstTime(key, forgetAfter) {
      if (fired.has(key)) {
        return false;
      }
      fired.set(key, forgetAfter);
      return true;
    },
    purge(now) {
      for (const [key, forgetAfter] of fired) {
        if (forgetAfter < now) {
          fired.delete(key);
        }
      }
    },
    get size() {
      return fired.size;
    },
  };
}

export const stopDevice = {
  key: DEVICE_TYPE,

  sceneTriggers: Object.values(TRIGGERS),

  ids(gladys, stop) {
    return gladys.externalIds(DEVICE_TYPE, stop.key);
  },

  deviceExternalId(gladys, stop) {
    return this.ids(gladys, stop).device;
  },

  buildDevice(gladys, stop) {
    const ids = this.ids(gladys, stop);
    return {
      name: `STAS ${stop.name}`,
      external_id: ids.device,
      // Gladys calls onPoll once a minute; the user's interval is applied by
      // skipping polls (createPoller). Explicit should_poll for older cores.
      should_poll: true,
      poll_frequency: DEVICE_POLL_FREQUENCIES.EVERY_MINUTES,
      params: [{ name: 'lines', value: stop.lines.join(', ') }],
      features: [
        durationFeature('Next departure', ids.feature(FEATURE.NEXT_MINUTES)),
        textFeature('Next departure line', ids.feature(FEATURE.NEXT_DEPARTURE)),
        durationFeature('Following departure', ids.feature(FEATURE.SECOND_MINUTES)),
        textFeature('Following departure line', ids.feature(FEATURE.SECOND_DEPARTURE)),
        textFeature('Next departures', ids.feature(FEATURE.DEPARTURES)),
      ],
    };
  },

  /** States of a stop for a list of departures (cancelled ones excluded). */
  buildStates(gladys, stop, departures, { now, count }) {
    const ids = this.ids(gladys, stop);
    const running = departures.filter((departure) => !departure.cancelled);
    const [first, second] = running;
    const states = [
      {
        device_feature_external_id: ids.feature(FEATURE.NEXT_DEPARTURE),
        text: first ? describeDeparture(first) : NO_DEPARTURE,
      },
      {
        device_feature_external_id: ids.feature(FEATURE.SECOND_DEPARTURE),
        text: second ? describeDeparture(second) : NO_DEPARTURE,
      },
      {
        device_feature_external_id: ids.feature(FEATURE.DEPARTURES),
        text: summarizeDepartures(running.slice(0, count), now),
      },
    ];
    // No departure, no duration: the last value stays dated, the texts say "—".
    if (first) {
      states.push({
        device_feature_external_id: ids.feature(FEATURE.NEXT_MINUTES),
        state: Math.min(MAX_MINUTES, minutesUntil(first, now)),
      });
    }
    if (second) {
      states.push({
        device_feature_external_id: ids.feature(FEATURE.SECOND_MINUTES),
        state: Math.min(MAX_MINUTES, minutesUntil(second, now)),
      });
    }
    return states;
  },

  /**
   * The scene events due for a list of departures: one per departure and per
   * trigger, the first time its condition holds.
   */
  dueSceneEvents(gladys, stop, departures, { now, config, memory }) {
    const device = this.deviceExternalId(gladys, stop);
    const events = [];
    for (const departure of departures) {
      const minutes = minutesUntil(departure, now);
      const id = `${stop.key}|${departure.tripId}|${departure.serviceDate}`;
      const forgetAfter = departure.expected + 2 * 60 * 60 * 1000;
      const data = {
        device,
        stop: stop.name,
        line: departure.line,
        destination: departure.destination,
        time: formatClock(departure.expected),
        minutes,
        delay_minutes: Math.round(departure.delay / 60),
        realtime: departure.realtime,
      };
      if (departure.cancelled) {
        if (memory.firstTime(`cancelled|${id}`, forgetAfter)) {
          events.push({
            key: TRIGGERS.DEPARTURE_CANCELLED,
            data: { ...data, time: formatClock(departure.scheduled) },
          });
        }
        continue;
      }
      if (
        config.alert_minutes > 0 &&
        minutes <= config.alert_minutes &&
        memory.firstTime(`soon|${id}`, forgetAfter)
      ) {
        events.push({ key: TRIGGERS.DEPARTURE_SOON, data });
      }
      if (
        departure.realtime &&
        departure.delay >= config.delay_minutes * 60 &&
        memory.firstTime(`delayed|${id}`, forgetAfter)
      ) {
        events.push({ key: TRIGGERS.DEPARTURE_DELAYED, data });
      }
    }
    return events;
  },

  /**
   * Refresh one stop: publish its states, fire its scene events. Resolves
   * with the departures.
   */
  async refresh(gladys, service, stop, { config, memory }) {
    const departures = await service.departures(stop.key, { limit: DEPARTURES_PER_REFRESH });
    const now = service.now();
    await gladys.publishChangedStates(
      this.buildStates(gladys, stop, departures, { now, count: config.departures_count }),
      { heartbeat: HEARTBEAT_MS },
    );
    memory.purge(now);
    for (const event of this.dueSceneEvents(gladys, stop, departures, { now, config, memory })) {
      try {
        await gladys.publishSceneEvent(event.key, event.data);
      } catch (err) {
        // A refused event must not stop the states of the other stops.
        logger.warn(`Scene event ${event.key} refused: ${err.message}`);
      }
    }
    return departures;
  },
};
