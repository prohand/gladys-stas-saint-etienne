// -----------------------------------------------------------------------------
// Scene actions (SDK v0.14+, Gladys 5.1+).
//
// Each action is declared in the manifest `scene_actions` field and handled
// here, keyed by that same `key`; src/app.js registers every entry with
// `gladys.onSceneAction(key, ...)`.
//
//   - get_next_departure: the next departure at a stop (optionally of one
//     line, towards one destination), as outputs the following actions read
//     ("the next T1 leaves in {{minutes}} min": a message, a TTS announce...);
//   - refresh_departures: refresh every stop now, before a condition on their
//     "next departure" features.
//
// Scene TRIGGERS go the other way and are fired by the stops themselves (see
// src/devices/stop.js). An action never fires an event: a scene bound to it
// would loop through the integration.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { findStopByExternalId, refreshAllStops } from './devices/index.js';
import { minutesUntil } from './stas/departures.js';
import { formatClock } from './stas/time.js';
import { parseList } from './config.js';

const logger = createLogger({ name: 'scenes' });

export const SCENE_ACTIONS = {
  async get_next_departure(gladys, { fields, service }) {
    logger.info(`Scene action get_next_departure <- ${fields.stop}`);
    const stop = findStopByExternalId(gladys, service, fields.stop);
    if (!stop) {
      // Throwing fails this action only; the message lands in the scene log.
      throw new Error('This stop is no longer followed: check the STAS configuration.');
    }
    const lines = parseList(fields.line);
    const [departure] = (
      await service.departures(stop.key, {
        limit: 1,
        lines: lines.length > 0 ? lines : undefined,
        destination: fields.destination ?? '',
      })
    ).filter((candidate) => !candidate.cancelled);
    if (!departure) {
      return {
        found: false,
        stop: stop.name,
        line: '',
        destination: '',
        time: '',
        minutes: 0,
        delay_minutes: 0,
        realtime: false,
      };
    }
    return {
      found: true,
      stop: stop.name,
      line: departure.line,
      destination: departure.destination,
      time: formatClock(departure.expected),
      minutes: minutesUntil(departure, service.now()),
      delay_minutes: Math.round(departure.delay / 60),
      realtime: departure.realtime,
    };
  },

  async refresh_departures(gladys, { service, context }) {
    logger.info('Scene action refresh_departures');
    await service.getRealtime({ force: true });
    const stops = await refreshAllStops(gladys, service, context);
    return { stops };
  },
};
