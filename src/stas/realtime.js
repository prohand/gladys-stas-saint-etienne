// -----------------------------------------------------------------------------
// STAS real-time data (GTFS-RT trip updates).
//
// The feed is a Protocol Buffers message. Only the handful of fields the
// departures need are read, with a small wire-format decoder: no protobuf
// library, the SDK stays the only runtime dependency. Field numbers come from
// the GTFS Realtime specification (gtfs-realtime.proto).
// -----------------------------------------------------------------------------

const WIRE_VARINT = 0;
const WIRE_FIXED64 = 1;
const WIRE_LENGTH_DELIMITED = 2;
const WIRE_FIXED32 = 5;

// TripDescriptor.ScheduleRelationship.CANCELED
const TRIP_CANCELED = 3;
// TripUpdate.StopTimeUpdate.ScheduleRelationship.SKIPPED
const STOP_SKIPPED = 1;

/** Iterate over the fields of one protobuf message: `{ field, wire, value }`. */
function* fields(buffer) {
  let offset = 0;
  const readVarint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      if (offset >= buffer.length) {
        throw new Error('Invalid GTFS-RT message: truncated varint');
      }
      const byte = buffer[offset];
      offset += 1;
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) {
        return result;
      }
      shift += 7n;
    }
  };
  while (offset < buffer.length) {
    const key = Number(readVarint());
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === WIRE_VARINT) {
      yield { field, wire, value: readVarint() };
    } else if (wire === WIRE_LENGTH_DELIMITED) {
      const length = Number(readVarint());
      if (offset + length > buffer.length) {
        throw new Error('Invalid GTFS-RT message: truncated field');
      }
      yield { field, wire, value: buffer.subarray(offset, offset + length) };
      offset += length;
    } else if (wire === WIRE_FIXED64) {
      offset += 8;
    } else if (wire === WIRE_FIXED32) {
      offset += 4;
    } else {
      throw new Error(`Invalid GTFS-RT message: unsupported wire type ${wire}`);
    }
  }
}

// int32/int64 are two's complement varints: a negative delay takes 10 bytes.
const toInt = (value) => Number(BigInt.asIntN(64, value));
const toText = (value) => value.toString('utf8');

function decodeStopTimeEvent(buffer) {
  const event = {};
  for (const { field, wire, value } of fields(buffer)) {
    if (wire !== WIRE_VARINT) continue;
    if (field === 1) event.delay = toInt(value);
    if (field === 2) event.time = toInt(value);
  }
  return event;
}

function decodeStopTimeUpdate(buffer) {
  const update = { skipped: false };
  for (const { field, wire, value } of fields(buffer)) {
    if (field === 1 && wire === WIRE_VARINT) update.sequence = Number(value);
    if (field === 4 && wire === WIRE_LENGTH_DELIMITED) update.stopId = toText(value);
    if (field === 2 && wire === WIRE_LENGTH_DELIMITED) update.arrival = decodeStopTimeEvent(value);
    if (field === 3 && wire === WIRE_LENGTH_DELIMITED)
      update.departure = decodeStopTimeEvent(value);
    if (field === 5 && wire === WIRE_VARINT) update.skipped = Number(value) === STOP_SKIPPED;
  }
  return update;
}

function decodeTripDescriptor(buffer) {
  const trip = {};
  for (const { field, wire, value } of fields(buffer)) {
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED) trip.tripId = toText(value);
    if (field === 3 && wire === WIRE_LENGTH_DELIMITED) trip.startDate = toText(value);
    if (field === 4 && wire === WIRE_VARINT) trip.cancelled = Number(value) === TRIP_CANCELED;
  }
  return trip;
}

function decodeTripUpdate(buffer) {
  const tripUpdate = { trip: {}, updates: [] };
  for (const { field, wire, value } of fields(buffer)) {
    if (field === 1 && wire === WIRE_LENGTH_DELIMITED)
      tripUpdate.trip = decodeTripDescriptor(value);
    if (field === 2 && wire === WIRE_LENGTH_DELIMITED)
      tripUpdate.updates.push(decodeStopTimeUpdate(value));
    if (field === 5 && wire === WIRE_VARINT) tripUpdate.delay = toInt(value);
  }
  return tripUpdate;
}

/**
 * Decode a GTFS-RT feed into its trip updates, keyed by trip_id:
 * `Map<tripId, { startDate?, cancelled, delay?, updates: StopTimeUpdate[] }>`.
 * @param {Uint8Array} bytes
 */
export function parseTripUpdates(bytes) {
  const buffer = Buffer.from(bytes);
  const result = new Map();
  for (const { field, wire, value } of fields(buffer)) {
    // FeedMessage.entity
    if (field !== 2 || wire !== WIRE_LENGTH_DELIMITED) continue;
    let deleted = false;
    let tripUpdate;
    for (const entityField of fields(value)) {
      if (entityField.field === 2 && entityField.wire === WIRE_VARINT) {
        deleted = entityField.value !== 0n;
      }
      if (entityField.field === 3 && entityField.wire === WIRE_LENGTH_DELIMITED) {
        tripUpdate = decodeTripUpdate(entityField.value);
      }
    }
    if (deleted || !tripUpdate?.trip.tripId) continue;
    const updates = tripUpdate.updates.sort(
      (a, b) => (a.sequence ?? Infinity) - (b.sequence ?? Infinity),
    );
    result.set(tripUpdate.trip.tripId, {
      startDate: tripUpdate.trip.startDate,
      cancelled: tripUpdate.trip.cancelled === true,
      delay: tripUpdate.delay,
      updates,
    });
  }
  return result;
}

const eventDelay = (event) => event?.delay;
const eventTime = (event) => event?.time;

/**
 * Real-time prediction of one departure, from the trip update of its trip:
 * `{ cancelled: true }`, `{ expected }` (ms) or `null` when the feed says
 * nothing about it. Applies the GTFS-RT propagation rule: without an update
 * for this stop, the delay of the closest previous stop carries over.
 */
export function predictDeparture(tripUpdate, { stopId, sequence, scheduled, serviceDate }) {
  if (!tripUpdate) return null;
  if (tripUpdate.startDate && tripUpdate.startDate !== serviceDate) return null;
  if (tripUpdate.cancelled) return { cancelled: true };

  let previous = null;
  for (const update of tripUpdate.updates) {
    const sameStop =
      (update.sequence !== undefined && update.sequence === sequence) ||
      (update.sequence === undefined && update.stopId === stopId);
    if (sameStop) {
      if (update.skipped) return { cancelled: true };
      const time = eventTime(update.departure) ?? eventTime(update.arrival);
      if (time) return { expected: time * 1000 };
      const delay = eventDelay(update.departure) ?? eventDelay(update.arrival);
      if (delay !== undefined) return { expected: scheduled + delay * 1000 };
      return null;
    }
    if (update.sequence !== undefined && update.sequence < sequence) {
      const delay = eventDelay(update.departure) ?? eventDelay(update.arrival);
      if (delay !== undefined) previous = delay;
    }
  }
  if (previous !== null) return { expected: scheduled + previous * 1000 };
  if (tripUpdate.delay !== undefined) return { expected: scheduled + tripUpdate.delay * 1000 };
  return null;
}
