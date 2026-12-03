// -----------------------------------------------------------------------------
// Device registry.
//
// The integration has one device type, the STOP (src/devices/stop.js), and
// one device per stop the user follows: the devices come from the
// configuration, not from a fixed list. These helpers route Gladys' calls
// (poll, scene action, widget) to the right stop.
// -----------------------------------------------------------------------------

import { createLogger, DEVICE_POLL_FREQUENCIES } from '@gladysassistant/integration-sdk';
import { stopDevice } from './stop.js';

const logger = createLogger({ name: 'devices' });

export const DEVICE_BLUEPRINTS = [stopDevice];

// Every scene trigger key the devices fire: each one must be declared in the
// manifest `scene_triggers` field, or the core answers 404 (see the tests).
export const SCENE_TRIGGER_KEYS = DEVICE_BLUEPRINTS.flatMap((bp) => bp.sceneTriggers ?? []);

/** The discovery payload: one device per followed stop. */
export function buildDiscoveredDevices(gladys, service) {
  return service.stops.map((stop) => stopDevice.buildDevice(gladys, stop));
}

/** The followed stop behind a device external_id, or null. */
export function findStopByExternalId(gladys, service, externalId) {
  return (
    service.stops.find((stop) => stopDevice.deviceExternalId(gladys, stop) === externalId) ?? null
  );
}

/** Refresh one stop (states + scene events); resolves with its departures. */
export function refreshStop(gladys, service, stop, context) {
  return stopDevice.refresh(gladys, service, stop, context);
}

/** Refresh every followed stop; a failing stop does not stop the others. */
export async function refreshAllStops(gladys, service, context) {
  let refreshed = 0;
  for (const stop of service.stops) {
    try {
      await refreshStop(gladys, service, stop, context);
      refreshed += 1;
    } catch (err) {
      logger.error(`Refresh of ${stop.name} failed`, err);
    }
  }
  return refreshed;
}

// Gladys' poll ticks drift by a few milliseconds: a read due within the next
// half-minute runs now, so a 120 s interval does not slip to 180 s.
const POLL_TOLERANCE_MS = DEVICE_POLL_FREQUENCIES.EVERY_MINUTES / 2;

/**
 * Create the `onPoll` dispatcher: refresh the polled stop at the interval the
 * user chose (`poll_frequency` config, in seconds).
 *
 * Gladys polls a device at most once a minute (DEVICE_POLL_FREQUENCIES): the
 * stops declare that minute, and a slower interval of the config is applied
 * here by skipping the polls in between, so the user can change it at any
 * time without re-creating the devices.
 *
 * Resolves `true` when the stop was refreshed, `false` when the poll was
 * skipped. A refresh that throws is retried at the next poll.
 */
export function createPoller() {
  const lastReads = new Map();
  return async function pollDevice(gladys, service, device, context) {
    const stop = findStopByExternalId(gladys, service, device.external_id);
    if (!stop) {
      return false;
    }
    const now = service.now();
    const lastRead = lastReads.get(device.external_id);
    if (
      lastRead !== undefined &&
      now - lastRead < context.config.poll_frequency * 1000 - POLL_TOLERANCE_MS
    ) {
      return false;
    }
    await refreshStop(gladys, service, stop, context);
    lastReads.set(device.external_id, now);
    return true;
  };
}
